//! Graphics device, terrain pipeline, and one draw of the selected tiles, then
//! the OSM trails (US-19, `trails_gpu`) and the imported tracks as
//! screen-space ribbons.

#[path = "film.rs"]
mod film;
#[path = "materials.rs"]
mod materials;
#[path = "resolve.rs"]
mod resolve;

use std::borrow::Cow;
use std::cell::Cell;

use glam::Mat4;
use pyren3d_terrain::{
    classify_renderer, light_for, GpuClass, Lighting, RibbonVertex, SunPreset, TerrainMesh, TileId,
    TrailSegment,
};
use wgpu::util::DeviceExt;

use crate::diorama::TileIndices;
use crate::illustration::GroundPath;
use crate::ortho_gpu::{self, OrthoFrame, OrthoGpu};
use crate::others_gpu::{Impostor, ImpostorGpu};
use crate::precip_gpu::PrecipGpu;
use crate::race_gate_gpu::GateGpu;
use crate::runner_gpu::{RunnerGpu, RunnerUniform, RunnerVertex};
use crate::shadow::{ShadowMap, ShadowQuality};
use crate::trails_gpu::TrailsGpu;
use crate::vegetation_gpu::{DrawCall, VegInstance, VegetationGpu};

const SHADER: &str = concat!(
    include_str!("shader.wgsl"),
    "\n",
    include_str!("celestial.wgsl"),
    include_str!("buildings.wgsl")
);

/// The terrain shader with the understory constants of US-21 in front.
fn terrain_source() -> String {
    use pyren3d_terrain::vegetation::photo::PNOA_THRESHOLDS as T;
    use pyren3d_terrain::vegetation::spec::{UNDERSTORY_DARKEN, UNDERSTORY_SATURATION};
    format!(
        "const UNDERSTORY_DARKEN: f32 = {UNDERSTORY_DARKEN:.4};\n\
         const UNDERSTORY_SATURATION: f32 = {UNDERSTORY_SATURATION:.4};\n\
         const CANOPY_MIN_EXCESS_GREEN: f32 = {:.4};\n\
         const CANOPY_MAX_LUMA: f32 = {:.4};\n\
         const CANOPY_MIN_LUMA: f32 = {:.4};\n\
         {SHADER}",
        T.veg_min_excess_green, T.canopy_max_luma, T.shadow_max_luma,
    )
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct FrameUniforms {
    view_proj: [[f32; 4]; 4],
    inv_view_proj: [[f32; 4]; 4],
    camera_pos: [f32; 4],
    sun_dir: [f32; 4],
    /// x time in seconds (the selected track's halo pulses), y and z
    /// drawing-buffer size in pixels, w device pixel ratio.
    params: [f32; 4],
    /// x east, z north, radius metres, 1 when a summit is selected.
    selected: [f32; 4],
    /// x orthophoto share, y procedural detail on, z wide shadow filter,
    /// w wet ground H (US-35).
    pad1: [f32; 4],
    /// Sky gradient and haze colours of the time of day (US-18).
    zenith: [f32; 4],
    horizon: [f32; 4],
    fog: [f32; 4],
    /// Sun disc colour, w its visibility.
    disc: [f32; 4],
    sun_light: [f32; 4],
    /// RGB sky light, w indicates the cinematic foliage atlas is available.
    ambient: [f32; 4],
    bounce: [f32; 4],
    photo_gain: [f32; 4],
    /// x shadow map in use, y texel size (m), z 1 / map size, w depth per metre.
    shadow: [f32; 4],
    light_view_proj: [[f32; 4]; 4],
    /// Understory under the 3D trees (US-21): x strength (tree opacity),
    /// y tree range (m), z its fade width, w terrain detail (0..2) + 4 for school cover.
    veg: [f32; 4],
    /// Weather (US-30): x added to 1 in the fog density, y particle kind
    /// (0 none, 1 rain, 2 snow), z particle count, w particle fade.
    weather: [f32; 4],
    atmosphere: [f32; 4],
    cover: [f32; 4],
    /// x, y wind toward east and north (m/s), z fall speed (m/s), w the
    /// visibility's extinction σ (Koschmieder, m⁻¹, US-35).
    wind: [f32; 4],
    lake: [f32; 4],
    swimmer: [f32; 4],
    rivers: [f32; 4],
    currents: [f32; 4],
    refuge_shadows: [[f32; 4]; 12],
    station_shadows: [[f32; 4]; 6],
    valley: [f32; 4],
    summit_deck: [f32; 4],
    cloud_sheet: [f32; 4],
    sky_rotation: [[f32; 4]; 4],
    moon: [f32; 4],
    moon_light: [f32; 4],
    night: crate::celestial::NightLight,
    camp: [f32; 4],
    lantern: [f32; 4],
    strike: [f32; 4],
    meteor: [[f32; 4]; 2],
    lake_grid: [f32; 4],
    snowpack: [[f32; 4]; 4],
    seasons: [[f32; 4]; 4],
    depth_delta: [f32; 4],
    passage: [f32; 4],
    film: [f32; 4],
    ridge: [[f32; 4]; 5],
    contact: [f32; 4],
    print_region: [f32; 4],
    headlamps: crate::adventure_headlamps::Beams,
    thermal_clouds: [[f32; 4]; 3],
    wing_shadow: [[f32; 4]; 4],
    runner_light: [[f32; 4]; 4],
    runner_casters: crate::runner_gpu::ShadowCasters,
}

const MASK_SIZE: u32 = 512;
const MASK_CELL: f64 = 0.5;
const MASK_SPAN: f64 = MASK_SIZE as f64 * MASK_CELL;

/// Values shared with frame.lake.w in the terrain and trail shaders.
#[derive(Clone, Copy, PartialEq, Eq)]
enum MaskLayer {
    Water = 1,
    Route = 2,
    Network = 3,
    Unmarked = 4,
}

pub struct GpuMesh {
    pub vertex: wgpu::Buffer,
    pub index: wgpu::Buffer,
    pub index_format: wgpu::IndexFormat,
    pub index_count: u32,
    diorama_end: u32,
    /// Indices of the surface only, without the skirts (shadow casters).
    pub surface_count: u32,
    /// Bounds of the vertices, local metres.
    pub lo: [f32; 3],
    pub hi: [f32; 3],
    /// Unique per upload: a rebuilt mesh invalidates the shadow map.
    pub serial: u64,
}

impl GpuMesh {
    /// Use the same bounds for the photo cache and the draw pass, including
    /// skirts and the high-resolution mesh around the player.
    pub fn visible(&self, matrix: &[[f32; 4]; 4]) -> bool {
        self.index_count != 0 && pyren3d_terrain::box_in_frustum(matrix, self.lo, self.hi)
    }
}

#[path = "exploration.rs"]
mod exploration;

pub struct Gpu {
    explored: Option<exploration::Exploration>,
    device: wgpu::Device,
    pub(crate) queue: wgpu::Queue,
    surface: wgpu::Surface<'static>,
    surface_retries: u8,
    pub presented_frame: bool,
    config: wgpu::SurfaceConfiguration,
    view_format: wgpu::TextureFormat,
    depth: wgpu::TextureView,
    post: Option<film::Film>,
    pub contemplation: bool,
    materials: materials::Library,
    resolve: resolve::Resolve,
    uniform: wgpu::Buffer,
    footprints: wgpu::Buffer,
    pub print_region: [f32; 4],
    pub headlamps: crate::adventure_headlamps::Beams,
    pub thermal_clouds: [[f32; 4]; 3],
    bind_layout: wgpu::BindGroupLayout,
    bind_group: wgpu::BindGroup,
    sky: wgpu::RenderPipeline,
    stars: wgpu::RenderPipeline,
    catalog: wgpu::Buffer,
    pub sky_rotation: Mat4,
    pub moon: crate::celestial::Moon,
    pub adventure_lighting: bool,
    pub meteor: [[f32; 4]; 2],
    pub camp: [f32; 4],
    pub lantern: [f32; 4],
    pub strike: [f32; 4],
    pub film: [f32; 4],
    pub moon_shadow: [f32; 3],
    terrain: wgpu::RenderPipeline,
    realistic_terrain: wgpu::RenderPipeline,
    track: wgpu::RenderPipeline,
    ribbons: Option<wgpu::Buffer>,
    ribbon_count: u32,
    /// Seconds, wrapped; drives the pulse of the selected track.
    pub time_s: f32,
    /// PNOA orthophotos draped on the terrain (US-17).
    pub ortho: OrthoGpu,
    /// Sun, sky and light of the time of day (US-18).
    pub lighting: Lighting,
    /// Sun shadow map (US-18).
    pub shadow: ShadowMap,
    pub gpu_class: GpuClass,
    pub renderer: String,
    mesh_serial: Cell<u64>,
    /// OpenStreetMap trails (US-19).
    pub trails: TrailsGpu,
    /// Trees, blocks, scree and névés (US-21).
    pub vegetation: VegetationGpu,
    /// `veg` of the frame uniforms, set by the vegetation layer.
    pub understory: [f32; 4],
    /// The Trail runner (US-22), and the meshes of other players (US-24).
    pub runner: RunnerGpu,
    wing_shadow: [[f32; 4]; 4],
    pub buildings: crate::buildings::gpu::Buildings,
    pub fauna: crate::fauna_gpu::FaunaGpu,
    race_gate: Option<GateGpu>,
    /// Other players far away: impostors (US-24).
    pub others: ImpostorGpu,
    /// Rain or snow around the camera (US-30).
    pub precip: PrecipGpu,
    pub flow: crate::waterways_gpu::FlowGpu,
    /// `weather` and `wind` of the frame uniforms (US-30), neutral zeros.
    pub weather: [f32; 4],
    pub valley: [f32; 4],
    pub cloud_sheet: [f32; 4],
    pub atmosphere: [f32; 4],
    pub wind: [f32; 4],
    /// US-35: wet ground H (0 … 1), `pad1.w`.
    pub wet: f32,
    /// Blend between the illustrated ground view and the atlas.
    pub atlas: f32,
    pub overview: bool,
    pub landscape_lakes: bool,
    pub ultra_terrain: bool,
    pub dawn_lamp: bool,
    map_lakes: Option<wgpu::Texture>,
    land_cover: Option<wgpu::Texture>,
    pub cover: [f32; 4],
    lake_mask: wgpu::Texture,
    lake_relief: Option<wgpu::Texture>,
    horizons: Option<wgpu::Texture>,
    contact_map: wgpu::Texture,
    contact: [f32; 4],
    lake_grid: [f32; 4],
    pub snowpack: [[f32; 4]; 4],
    pub seasons: [[f32; 4]; 4],
    lake_origin: Option<[f64; 2]>,
    lake_visible: bool,
    mask_layer: MaskLayer,
    swimmer: [f32; 4],
}

async fn device_for(adapter: &wgpu::Adapter) -> Result<(wgpu::Device, wgpu::Queue), String> {
    adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("pyren3d"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::default().using_resolution(adapter.limits()),
            experimental_features: wgpu::ExperimentalFeatures::disabled(),
            memory_hints: wgpu::MemoryHints::MemoryUsage,
            trace: wgpu::Trace::Off,
        })
        .await
        .map_err(|err| err.to_string())
}

async fn open_surface(
    canvas: &web_sys::HtmlCanvasElement,
) -> Result<
    (
        wgpu::Surface<'static>,
        wgpu::Adapter,
        wgpu::Device,
        wgpu::Queue,
    ),
    String,
> {
    let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
    descriptor.backends = wgpu::Backends::BROWSER_WEBGPU;
    let instance = wgpu::Instance::new(descriptor);
    let surface = instance
        .create_surface(wgpu::SurfaceTarget::Canvas(canvas.clone()))
        .map_err(|err| err.to_string())?;
    let adapter = instance
        .request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
            apply_limit_buckets: false,
        })
        .await
        .map_err(|err| err.to_string())?;
    let (device, queue) = device_for(&adapter).await?;
    Ok((surface, adapter, device, queue))
}

pub async fn init(canvas: web_sys::HtmlCanvasElement) -> Result<Gpu, String> {
    if canvas.has_attribute("data-force-map")
        || crate::relief::parameter("rendu").as_deref() == Some("2d")
    {
        return Err("Carte 2D demandée".into());
    }
    const HELP: &str = "Le rendu 3D nécessite WebGPU. Ouvrez le site en HTTPS dans un navigateur compatible à jour avec l’accélération matérielle activée.";
    if !wgpu::util::is_browser_webgpu_supported().await {
        return Err(HELP.into());
    }
    let (surface, adapter, device, queue) = open_surface(&canvas)
        .await
        .map_err(|err| format!("{HELP} ({err})"))?;
    // A browser can destroy the device on the first presentation, even
    // after a successful requestDevice. Never upload to that device again.
    device.set_device_lost_callback(|reason, message| {
        crate::app::device_failed(&format!("{reason:?} {message}"));
    });
    device.on_uncaptured_error(std::sync::Arc::new(|err: wgpu::Error| {
        crate::app::device_failed(&err.to_string());
    }));
    let _ = canvas.set_attribute("data-backend", "webgpu");
    let caps = surface.get_capabilities(&adapter);
    let surface_format = caps
        .formats
        .first()
        .copied()
        .ok_or_else(|| "Surface has no texture format".to_string())?;
    let view_format = surface_format.add_srgb_suffix();
    let (width, height) = canvas_size_fallback();
    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format: surface_format,
        color_space: wgpu::SurfaceColorSpace::Auto,
        view_formats: vec![view_format],
        alpha_mode: wgpu::CompositeAlphaMode::Auto,
        width,
        height,
        desired_maximum_frame_latency: 2,
        present_mode: wgpu::PresentMode::AutoVsync,
    };
    surface.configure(&device, &config);
    let depth = depth_view(&device, width, height);

    let terrain_wgsl = terrain_source();
    let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some("terrain"),
        source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(&terrain_wgsl)),
    });
    let bind_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("frame"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
            depth_map(1),
            depth_map(15),
            wgpu::BindGroupLayoutEntry {
                binding: 2,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                count: None,
            },
            sampled_map(3),
            sampled_map(4),
            sampled_map(5),
            // Stars and beacon vertices also look up the elevation of
            // cloud banks. Their pipelines only bind the frame group.
            wgpu::BindGroupLayoutEntry {
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ..sampled_map(7)
            },
            sampled_map(8),
            sampled_map(11),
            wgpu::BindGroupLayoutEntry {
                binding: 12,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            sampled_map(10),
            wgpu::BindGroupLayoutEntry {
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: wgpu::TextureViewDimension::D2Array,
                    multisampled: false,
                },
                ..sampled_map(13)
            },
            wgpu::BindGroupLayoutEntry {
                binding: 14,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 9,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ..sampled_map(6)
            },
        ],
    });
    let uniform = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("frame-uniforms"),
        size: std::mem::size_of::<FrameUniforms>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    // Software renderers get no shadow map (US-18), integrated GPUs a smaller one.
    let info = adapter.get_info();
    // Browsers often redact the description but expose a coarse vendor
    // and architecture on the device. Older implementations omit adapterInfo.
    let renderer = if info.name.is_empty() {
        device
            .as_webgpu()
            .and_then(|gpu| {
                let metadata = js_sys::Reflect::get(gpu.as_ref(), &"adapterInfo".into()).ok()?;
                let read = |key: &str| {
                    js_sys::Reflect::get(&metadata, &key.into())
                        .ok()
                        .and_then(|v| v.as_string())
                        .unwrap_or_default()
                };
                Some(format!("{}/{}", read("vendor"), read("architecture")))
            })
            .unwrap_or_default()
    } else {
        info.name
    };
    let gpu_class = match info.device_type {
        wgpu::DeviceType::Cpu => GpuClass::Software,
        wgpu::DeviceType::IntegratedGpu => GpuClass::Integrated,
        // Apple phones and Macs can report the same Metal family.
        _ if renderer.starts_with("apple/metal-")
            && web_sys::window().is_some_and(|w| w.navigator().max_touch_points() == 0) =>
        {
            GpuClass::Discrete
        }
        _ => classify_renderer(&renderer),
    };
    let shadow = ShadowMap::new(&device, ShadowQuality::for_class(gpu_class));
    let lake_mask = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("lake-mask"),
        size: wgpu::Extent3d {
            width: MASK_SIZE,
            height: MASK_SIZE,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rg8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let contact_map = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("rock-contact"),
        size: wgpu::Extent3d {
            width: crate::illustration::CONTACT_SIDE as u32,
            height: crate::illustration::CONTACT_SIDE as u32,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rg8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let flow =
        crate::waterways_gpu::FlowGpu::new(&device, &bind_layout, view_format, &terrain_wgsl);
    let footprints = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("snow footprints"),
        size: crate::footprints::BUFFER_BYTES as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let materials = materials::Library::new(&device, false);
    let runner = RunnerGpu::new(&device, &bind_layout, &uniform, view_format, &terrain_wgsl);
    let bind_group = frame_bind_group(
        &device,
        &bind_layout,
        &materials,
        [&uniform, &footprints],
        (&shadow, &runner.shadow_map),
        [
            &lake_mask,
            &lake_mask,
            &lake_mask,
            &lake_mask,
            &lake_mask,
            &contact_map,
        ],
        &flow,
    );
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("frame"),
        bind_group_layouts: &[Some(&bind_layout)],
        immediate_size: 0,
    });
    // The terrain also binds its orthophoto grid (group 1).
    let ortho_layout = ortho_gpu::bind_group_layout(&device);
    let terrain_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some("terrain"),
        bind_group_layouts: &[Some(&bind_layout), Some(&ortho_layout)],
        immediate_size: 0,
    });
    let vertex_layout = wgpu::VertexBufferLayout {
        array_stride: std::mem::size_of::<pyren3d_terrain::TerrainVertex>() as u64,
        step_mode: wgpu::VertexStepMode::Vertex,
        attributes: &[
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x3,
                offset: 0,
                shader_location: 0,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x3,
                offset: 12,
                shader_location: 1,
            },
        ],
    };
    let mut sky_pass = wgpu::RenderPipelineDescriptor {
        label: Some("sky"),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader,
            entry_point: Some("vs_sky"),
            compilation_options: Default::default(),
            buffers: &[],
        },
        fragment: Some(wgpu::FragmentState {
            module: &shader,
            entry_point: Some("fs_sky"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: view_format,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        primitive: wgpu::PrimitiveState::default(),
        depth_stencil: Some(wgpu::DepthStencilState {
            format: wgpu::TextureFormat::Depth24Plus,
            depth_write_enabled: Some(false),
            depth_compare: Some(wgpu::CompareFunction::Always),
            stencil: wgpu::StencilState::default(),
            bias: wgpu::DepthBiasState::default(),
        }),
        multisample: wgpu::MultisampleState::default(),
        multiview_mask: None,
        cache: None,
    };
    let sky = device.create_render_pipeline(&sky_pass);
    let catalog = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some("HYG J2000"),
        contents: crate::celestial::STARS,
        usage: wgpu::BufferUsages::VERTEX,
    });
    let star_layout = [Some(wgpu::VertexBufferLayout {
        array_stride: 16,
        step_mode: wgpu::VertexStepMode::Instance,
        attributes: &wgpu::vertex_attr_array![0 => Float32x4],
    })];
    sky_pass.label = Some("stars");
    sky_pass.vertex.entry_point = Some("vs_star");
    sky_pass.vertex.buffers = &star_layout;
    let star_targets = [Some(wgpu::ColorTargetState {
        format: view_format,
        blend: Some(wgpu::BlendState {
            color: wgpu::BlendComponent {
                src_factor: wgpu::BlendFactor::One,
                dst_factor: wgpu::BlendFactor::One,
                operation: wgpu::BlendOperation::Add,
            },
            alpha: wgpu::BlendComponent::OVER,
        }),
        write_mask: wgpu::ColorWrites::COLOR,
    })];
    let fragment = sky_pass.fragment.as_mut().unwrap();
    fragment.entry_point = Some("fs_star");
    fragment.targets = &star_targets;
    let stars = device.create_render_pipeline(&sky_pass);
    // Separate fragment entry points keep each compiled Metal program small.
    let terrain_pipeline = |entry| {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(entry),
            layout: Some(&terrain_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_terrain"),
                compilation_options: Default::default(),
                buffers: &[Some(vertex_layout.clone())],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: view_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth24Plus,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        })
    };
    let terrain = terrain_pipeline("fs_terrain");
    let realistic_terrain = terrain_pipeline("fs_realistic");
    let ribbon_layout = wgpu::VertexBufferLayout {
        array_stride: std::mem::size_of::<RibbonVertex>() as u64,
        step_mode: wgpu::VertexStepMode::Vertex,
        attributes: &[
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x3,
                offset: 0,
                shader_location: 0,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x3,
                offset: 12,
                shader_location: 1,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32,
                offset: 24,
                shader_location: 2,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32,
                offset: 28,
                shader_location: 3,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x4,
                offset: 32,
                shader_location: 4,
            },
        ],
    };
    // Tracks: alpha-blended, depth-tested against the terrain, no depth
    // write so the layers of one track (halo, edge, line) stack in order.
    let track = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("track"),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &shader,
            entry_point: Some("vs_track"),
            compilation_options: Default::default(),
            buffers: &[Some(ribbon_layout)],
        },
        fragment: Some(wgpu::FragmentState {
            module: &shader,
            entry_point: Some("fs_track"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: view_format,
                blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleList,
            cull_mode: None,
            ..Default::default()
        },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: wgpu::TextureFormat::Depth24Plus,
            depth_write_enabled: Some(false),
            depth_compare: Some(wgpu::CompareFunction::LessEqual),
            stencil: wgpu::StencilState::default(),
            bias: wgpu::DepthBiasState::default(),
        }),
        multisample: wgpu::MultisampleState::default(),
        multiview_mask: None,
        cache: None,
    });

    let ortho = OrthoGpu::new(&device, ortho_layout, gpu_class);
    let trails = TrailsGpu::new(&device, &pipeline_layout, view_format, &terrain_wgsl);
    let vegetation = VegetationGpu::new(&device, &bind_layout, view_format, &terrain_wgsl);
    let buildings =
        crate::buildings::gpu::Buildings::new(&device, &pipeline_layout, view_format, &shader);
    let fauna = crate::fauna_gpu::FaunaGpu::new(&device, &bind_layout, view_format, &terrain_wgsl);
    let others = ImpostorGpu::new(&device, &bind_layout, view_format, &terrain_wgsl);
    let precip = PrecipGpu::new(&device, &bind_layout, view_format, &terrain_wgsl);
    let (azimuth, elevation) = SunPreset::ApresMidi.sun();
    let lighting = light_for(azimuth, elevation, SunPreset::ApresMidi.palette());
    Ok(Gpu {
        post: None,
        contemplation: false,
        materials,
        resolve: resolve::Resolve::new(&device, view_format),
        explored: None,
        device,
        queue,
        surface,
        surface_retries: 0,
        presented_frame: false,
        config,
        view_format,
        depth,
        uniform,
        footprints,
        print_region: [0.; 4],
        headlamps: Default::default(),
        thermal_clouds: Default::default(),
        bind_layout,
        bind_group,
        sky,
        stars,
        catalog,
        sky_rotation: Mat4::IDENTITY,
        moon: Default::default(),
        adventure_lighting: false,
        moon_shadow: [0.; 3],
        camp: [0.; 4],
        lantern: [0.; 4],
        strike: [0.; 4],
        film: [0.; 4],
        meteor: [[0.; 4]; 2],
        terrain,
        realistic_terrain,
        track,
        ribbons: None,
        ribbon_count: 0,
        time_s: 0.0,
        ortho,
        lighting,
        shadow,
        gpu_class,
        renderer,
        mesh_serial: Cell::new(0),
        trails,
        vegetation,
        understory: [0.0; 4],
        runner,
        wing_shadow: Default::default(),
        buildings,
        fauna,
        race_gate: None,
        others,
        precip,
        flow,
        weather: [0.0; 4],
        valley: [0.; 4],
        cloud_sheet: [0.; 4],
        atmosphere: crate::illustration::atmosphere(
            None,
            &pyren3d_terrain::weather::RenderParams::NEUTRAL,
            0.,
        ),
        wet: 0.0,
        atlas: 0.0,
        overview: false,
        landscape_lakes: false,
        ultra_terrain: false,
        dawn_lamp: false,
        map_lakes: None,
        land_cover: None,
        lake_relief: None,
        horizons: None,
        contact_map,
        contact: [0.; 4],
        lake_grid: [0.; 4],
        snowpack: [[0.; 4]; 4],
        seasons: [[0.; 4]; 4],
        cover: [0.; 4],
        wind: [0.0; 4],
        lake_mask,
        lake_origin: None,
        lake_visible: false,
        mask_layer: MaskLayer::Water,
        swimmer: [0.; 4],
    })
}

fn depth_map(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Depth,
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        ..sampled_map(binding)
    }
}

fn sampled_map(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn frame_bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    materials: &materials::Library,
    [uniform, footprints]: [&wgpu::Buffer; 2],
    (shadow, runner_shadow): (&ShadowMap, &wgpu::TextureView),
    [lake_mask, land_cover, lake_relief, map_lakes, horizons, contacts]: [&wgpu::Texture; 6],
    flow: &crate::waterways_gpu::FlowGpu,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("frame"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 9,
                resource: footprints.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(shadow.view()),
            },
            wgpu::BindGroupEntry {
                binding: 15,
                resource: wgpu::BindingResource::TextureView(runner_shadow),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(&shadow.sampler),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::TextureView(
                    &lake_mask.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 5,
                resource: wgpu::BindingResource::TextureView(
                    &flow.atlas.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 6,
                resource: wgpu::BindingResource::TextureView(
                    &flow.local.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 10,
                resource: wgpu::BindingResource::TextureView(
                    &contacts.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 13,
                resource: wgpu::BindingResource::TextureView(
                    &materials.texture.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 14,
                resource: wgpu::BindingResource::Sampler(&materials.sampler),
            },
            wgpu::BindGroupEntry {
                binding: 12,
                resource: wgpu::BindingResource::Sampler(&device.create_sampler(
                    &wgpu::SamplerDescriptor {
                        label: Some("horizon-filter"),
                        mag_filter: wgpu::FilterMode::Linear,
                        min_filter: wgpu::FilterMode::Linear,
                        ..Default::default()
                    },
                )),
            },
            wgpu::BindGroupEntry {
                binding: 11,
                resource: wgpu::BindingResource::TextureView(
                    &horizons.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 8,
                resource: wgpu::BindingResource::TextureView(
                    &map_lakes.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 7,
                resource: wgpu::BindingResource::TextureView(
                    &lake_relief.create_view(&Default::default()),
                ),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: wgpu::BindingResource::TextureView(
                    &land_cover.create_view(&Default::default()),
                ),
            },
        ],
    })
}

fn canvas_size_fallback() -> (u32, u32) {
    (1280, 720)
}

fn depth_view(device: &wgpu::Device, width: u32, height: u32) -> wgpu::TextureView {
    device
        .create_texture(&wgpu::TextureDescriptor {
            label: Some("depth"),
            size: wgpu::Extent3d {
                width: width.max(1),
                height: height.max(1),
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth24Plus,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        })
        .create_view(&wgpu::TextureViewDescriptor::default())
}

impl Gpu {
    pub fn invalidate_ground_mask(&mut self) {
        self.lake_origin = None;
    }

    /// Cache a world-aligned 256 m square around the runner. Only refresh
    /// after 32 m of travel, well outside the visible wake.
    pub fn ground_mask(
        &mut self,
        path: Option<GroundPath<'_>>,
        areas: Option<&pyren3d_terrain::OsmAreas>,
        runner: [f64; 2],
        heading: f64,
        swimming: bool,
        speed: f64,
    ) {
        let layer = match path {
            None => MaskLayer::Water,
            Some(GroundPath::Route(_)) => MaskLayer::Route,
            Some(GroundPath::Unmarked) => MaskLayer::Unmarked,
            Some(GroundPath::Network(_)) => MaskLayer::Network,
        };
        if self.mask_layer != layer {
            self.mask_layer = layer;
            self.lake_origin = None;
        }
        if areas.is_none() && path.is_none() {
            self.lake_origin = None;
            return;
        }
        let [x, z] = runner;
        self.swimmer = [
            x as f32,
            z as f32,
            heading.to_radians() as f32,
            if self.dawn_lamp {
                -2.
            } else if swimming {
                speed as f32
            } else {
                -1.
            },
        ];
        let half = MASK_SPAN * 0.5;
        if self
            .lake_origin
            .is_some_and(|[a, b]| (x - a - half).abs() < 32. && (z - b - half).abs() < 32.)
        {
            return;
        }
        let origin = [x.round() - half, z.round() - half];
        self.lake_origin = Some(origin);
        self.lake_visible = areas.is_some_and(|areas| {
            !areas
                .polygons_near(
                    pyren3d_terrain::AreaKind::Water,
                    origin,
                    [origin[0] + MASK_SPAN, origin[1] + MASK_SPAN],
                    0.,
                )
                .is_empty()
        });
        if !self.lake_visible && path.is_none() {
            return;
        }
        let size = MASK_SIZE as usize;
        let mut mask = vec![0; size * size * 2];
        if let Some(areas) = areas.filter(|_| self.lake_visible) {
            for (p, water) in mask
                .chunks_exact_mut(2)
                .zip(areas.lake_mask(origin, MASK_CELL, size))
            {
                p[0] = water;
            }
        }
        if let Some(path) = path {
            path.paint(&mut mask, origin, MASK_CELL, size);
        }
        self.queue.write_texture(
            self.lake_mask.as_image_copy(),
            &mask,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(MASK_SIZE * 2),
                rows_per_image: Some(MASK_SIZE),
            },
            self.lake_mask.size(),
        );
    }

    pub fn set_contacts(&mut self, center: [f32; 2], range: f32, pixels: &[u8], cinema: bool) {
        let side = crate::illustration::CONTACT_SIDE as u32;
        let resolution = if cinema { 8. } else { 2. };
        self.contact = [center[0], center[1], resolution / side as f32, range];
        if range > 0. {
            self.queue.write_texture(
                self.contact_map.as_image_copy(),
                pixels,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(side * 2),
                    rows_per_image: Some(side),
                },
                self.contact_map.size(),
            );
        }
    }

    pub fn resize(&mut self, width: u32, height: u32, filter: bool) {
        let resized = (width, height) != (self.config.width, self.config.height);
        if resized {
            self.config.width = width;
            self.config.height = height;
            self.surface.configure(&self.device, &self.config);
            self.post = None;
            self.depth = depth_view(&self.device, width, height);
        }
        if resized || self.resolve.view().is_some() != filter {
            self.resolve
                .resize(&self.device, self.view_format, width, height, filter);
        }
    }

    pub fn upload_mesh(&self, mesh: &TerrainMesh) -> GpuMesh {
        let vertex = self
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("tile-vertices"),
                contents: bytemuck::cast_slice(&mesh.vertices),
                usage: wgpu::BufferUsages::VERTEX,
            });
        let indices = crate::diorama::tile_indices(mesh);
        let (index_format, count, contents) = match &indices {
            TileIndices::Compact(v) => {
                (wgpu::IndexFormat::Uint16, v.len(), bytemuck::cast_slice(v))
            }
            TileIndices::Wide(v) => (wgpu::IndexFormat::Uint32, v.len(), bytemuck::cast_slice(v)),
        };
        let index = self
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("tile-indices"),
                contents,
                usage: wgpu::BufferUsages::INDEX,
            });
        let mut lo = [f32::INFINITY; 3];
        let mut hi = [f32::NEG_INFINITY; 3];
        for v in &mesh.vertices {
            for axis in 0..3 {
                lo[axis] = lo[axis].min(v.position[axis]);
                hi[axis] = hi[axis].max(v.position[axis]);
            }
        }
        let serial = self.mesh_serial.get() + 1;
        self.mesh_serial.set(serial);
        GpuMesh {
            vertex,
            index,
            index_count: mesh.indices.len() as u32,
            index_format,
            diorama_end: count as u32,
            surface_count: mesh.surface_count,
            lo,
            hi,
            serial,
        }
    }

    /// Shadow map size (and with it the procedural detail): the GPU class
    /// default, or lower after the frame-time guard (US-18).
    pub fn set_shadow_quality(&mut self, quality: ShadowQuality) {
        if quality == self.shadow.quality {
            return;
        }
        self.shadow.set_quality(&self.device, quality);
        self.rebind_frame();
    }

    pub fn set_lake_relief(
        &mut self,
        layout: &pyren3d_terrain::QuadtreeLayout,
        heights: &std::collections::HashMap<pyren3d_terrain::TileId, Vec<u16>>,
        level: u32,
    ) {
        let (side, pixels) = crate::lake_relief::atlas(heights, level, layout.samples() as usize);
        self.lake_relief = Some(self.device.create_texture_with_data(
            &self.queue,
            &wgpu::TextureDescriptor {
                label: Some("lake-relief"),
                size: wgpu::Extent3d {
                    width: side,
                    height: side,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rg8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&pixels),
        ));
        let (width, field) =
            crate::lake_relief::horizons(&pixels, side as usize, layout.root_size_m as f32);
        self.horizons = Some(self.device.create_texture_with_data(
            &self.queue,
            &wgpu::TextureDescriptor {
                label: Some("terrain-horizons"),
                size: wgpu::Extent3d {
                    width,
                    height: 2 * width,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&field),
        ));
        self.lake_grid = [
            layout.origin_x as f32,
            layout.origin_y as f32,
            layout.root_size_m.recip() as f32,
            1. / side as f32,
        ];
        self.rebind_frame();
    }

    /// The OSM extract and projection stay fixed for the viewer's lifetime.
    /// Upload once on demand, independent of the terrain LOD and camera.
    pub fn ensure_land_cover(
        &mut self,
        layout: &pyren3d_terrain::QuadtreeLayout,
        areas: &pyren3d_terrain::OsmAreas,
    ) {
        if self.land_cover.is_some() {
            return;
        }
        const SIDE: usize = 1024;
        let origin = [layout.origin_x, layout.origin_y];
        let grid = areas.rasterize(origin, layout.root_size_m / SIDE as f64, SIDE, SIDE);
        let pixels: Vec<_> = grid
            .bits
            .into_iter()
            .map(crate::illustration::land_cover)
            .collect();
        self.land_cover = Some(self.device.create_texture_with_data(
            &self.queue,
            &wgpu::TextureDescriptor {
                label: Some("illustrated-land-cover"),
                size: wgpu::Extent3d {
                    width: SIDE as u32,
                    height: SIDE as u32,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            bytemuck::cast_slice(&pixels),
        ));
        self.cover[..3].copy_from_slice(&[
            origin[0] as f32,
            origin[1] as f32,
            layout.root_size_m.recip() as f32,
        ]);
        self.rebind_frame();
    }

    // One byte per cell, shared across pans and zoom levels. The close
    // mask follows the runner and cannot represent distant lakes.
    pub fn ensure_map_lakes(
        &mut self,
        layout: &pyren3d_terrain::QuadtreeLayout,
        areas: &pyren3d_terrain::OsmAreas,
    ) {
        if self.map_lakes.is_some() {
            return;
        }
        let side = self.device.limits().max_texture_dimension_2d.min(2048);
        let mask = areas.lake_mask(
            [layout.origin_x, layout.origin_y],
            layout.root_size_m / f64::from(side),
            side as usize,
        );
        let mask = crate::lake_relief::shoreline_mips(mask, side as usize);
        self.map_lakes = Some(self.device.create_texture_with_data(
            &self.queue,
            &wgpu::TextureDescriptor {
                label: Some("map-lakes"),
                size: wgpu::Extent3d {
                    width: side,
                    height: side,
                    depth_or_array_layers: 1,
                },
                mip_level_count: crate::lake_relief::LAKE_LEVELS,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &mask,
        ));
        self.rebind_frame();
    }

    pub fn write_footprints(&self, grid: &crate::footprints::Grid) {
        if !grid.marks.is_empty() {
            self.queue
                .write_buffer(&self.footprints, 0, bytemuck::cast_slice(&grid.cells));
            self.queue.write_buffer(
                &self.footprints,
                crate::footprints::GRID_BYTES as u64,
                bytemuck::cast_slice(&grid.marks),
            );
            self.queue.write_buffer(
                &self.footprints,
                crate::footprints::POLE_OFFSET as u64,
                bytemuck::cast_slice(&grid.poles),
            );
        }
    }

    fn rebind_frame(&mut self) {
        self.bind_group = frame_bind_group(
            &self.device,
            &self.bind_layout,
            &self.materials,
            [&self.uniform, &self.footprints],
            (&self.shadow, &self.runner.shadow_map),
            [
                &self.lake_mask,
                self.land_cover.as_ref().unwrap_or(&self.lake_mask),
                self.lake_relief.as_ref().unwrap_or(&self.lake_mask),
                self.map_lakes.as_ref().unwrap_or(&self.lake_mask),
                self.horizons.as_ref().unwrap_or(&self.lake_mask),
                &self.contact_map,
            ],
            &self.flow,
        );
    }

    /// Drawing-buffer height, pixels.
    pub fn height_px(&self) -> u32 {
        self.config.height
    }

    /// Orthophoto fetches, uploads and per-tile grids, once per frame.
    pub fn update_ortho(&mut self, frame: OrthoFrame<'_>) {
        self.ortho.update(&self.device, &self.queue, frame);
    }

    /// Replaces the track ribbons drawn after the terrain.
    pub fn set_ribbons(&mut self, vertices: &[RibbonVertex]) {
        self.ribbon_count = vertices.len() as u32;
        self.ribbons = (!vertices.is_empty()).then(|| {
            self.device
                .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some("track-ribbons"),
                    contents: bytemuck::cast_slice(vertices),
                    usage: wgpu::BufferUsages::VERTEX,
                })
        });
    }

    /// Replaces every trail segment (US-19).
    pub fn set_trails(&mut self, segments: &[TrailSegment]) {
        self.trails.set_all(&self.device, &self.queue, segments);
    }

    /// Rewrites the trail segments from instance `first` on (US-23).
    pub fn update_trails(&self, first: usize, segments: &[TrailSegment]) {
        self.trails.write_all(&self.queue, first, segments);
    }

    /// Replaces the vegetation instance lists (US-21).
    pub fn set_vegetation_instances(&mut self, instances: &[VegInstance]) {
        self.vegetation
            .set_instances(&self.device, &self.queue, instances);
    }

    /// This frame's vegetation draws.
    pub fn set_vegetation_draws(&mut self, draws: Vec<DrawCall>) {
        self.vegetation.set_draws(&self.device, &self.queue, draws);
    }

    pub fn set_cave(
        &mut self,
        shot: Option<(crate::parenthese::passage::Passage, glam::Vec3, glam::Vec3)>,
    ) {
        self.buildings.set_cave(&self.device, &self.queue, shot);
    }

    pub fn set_crossings(
        &mut self,
        eye: glam::Vec3,
        crossings: &pyren3d_terrain::crossings::Crossings,
        ground: impl Fn(glam::Vec2) -> Option<f32>,
    ) {
        self.buildings
            .set_crossings(&self.device, &self.queue, eye, crossings, ground);
    }

    pub fn set_parking(&mut self, eye: glam::Vec3, ground: impl Fn(glam::Vec2) -> Option<f32>) {
        self.buildings
            .set_parking(&self.device, &self.queue, eye, ground);
    }

    pub fn set_station(&mut self, station: Option<crate::buildings::aid::Layout>) {
        if station.is_some() {
            self.load_race_print();
        }
        self.buildings.set_station(&self.device, station);
    }

    pub fn install_buildings(&mut self, refuges: &[pyren3d_terrain::Refuge]) {
        self.buildings.sites = refuges
            .iter()
            .map(|r| {
                crate::buildings::model(&r.id)
                    .map(|m| crate::buildings::gpu::Site::new(&self.device, m))
            })
            .collect();
    }

    pub fn set_fauna(&mut self, parts: &mut [Vec<pyren3d_terrain::fauna::anatomy::Part>; 3]) {
        self.fauna.set(&self.queue, parts);
    }

    fn load_race_print(&mut self) {
        let renderer = self.race_gate.get_or_insert_with(|| {
            GateGpu::new(
                &self.device,
                &self.bind_layout,
                self.view_format,
                terrain_source(),
            )
        });
        renderer.load_print(&self.device, &self.queue);
    }

    pub fn set_race_gate(&mut self, gate: Option<crate::race_gate::Gate>) {
        if gate.is_some() {
            self.load_race_print();
        }
        if let Some(renderer) = &mut self.race_gate {
            renderer.set(&self.device, gate);
        }
    }

    /// Uploads the runner's LOD0 and LOD1 (US-22).
    pub fn upload_runner(
        &mut self,
        lod0: (&[RunnerVertex], &[u32]),
        lod1: (&[RunnerVertex], &[u32]),
    ) {
        self.runner.upload(&self.device, lod0, lod1);
    }

    pub fn dress_runner(&mut self, mesh: &pyren3d_terrain::trail_mode::glb::GlbMesh) {
        self.runner.dress(&self.device, mesh);
    }

    pub fn dress_other_runner(
        &mut self,
        slot: usize,
        wardrobe: &mut crate::outfit::Wardrobe,
        look: Option<crate::outfit::Outfit>,
        joints: &mut [[f32; 16]; crate::runner_gpu::MAX_JOINTS],
    ) {
        self.runner
            .dress_other(&self.device, slot, wardrobe, look, joints);
    }

    /// This frame's runner pose, tint and shadow origin.
    pub fn write_runner(&mut self, uniform: &RunnerUniform) {
        self.wing_shadow = uniform.wing_shadow();
        self.runner.write(&self.queue, uniform);
    }

    /// Apply the first-person mask to the upload only. A recorded take
    /// must keep the entire head for the next external angle and its shadow.
    pub fn write_walker(&mut self, uniform: &RunnerUniform, mounted: bool) {
        if mounted {
            let mut view = *uniform;
            view.tee[3] = f32::from(view.tee[3] as u8 | 64);
            self.write_runner(&view);
        } else {
            self.write_runner(uniform);
        }
    }

    /// Another player's pose in mesh slot `slot` (US-24).
    pub fn write_other_runner(&mut self, slot: usize, uniform: &RunnerUniform) {
        self.runner.write_other(&self.queue, slot, uniform);
    }

    /// This frame's impostors of other players (US-24).
    pub fn set_impostors(&mut self, impostors: &[Impostor]) {
        self.others.set(&self.queue, impostors);
    }

    /// Replaces the open trail's segments, drawn on top.
    pub fn set_selected_trail(&mut self, segments: &[TrailSegment]) {
        self.trails
            .set_selected(&self.device, &self.queue, segments);
    }

    /// US-37: the destination's route ribbon.
    pub fn set_destination_route(&mut self, segments: &[TrailSegment]) {
        self.trails
            .set_destination(&self.device, &self.queue, segments);
    }

    pub fn write_destination_route(&self, first: usize, segments: &[TrailSegment]) {
        self.trails.write_destination(&self.queue, first, segments);
    }

    /// The discovery's routes and the one in focus (US-27).
    pub fn set_discover_routes(&mut self, all: &[TrailSegment], focus: &[TrailSegment]) {
        self.trails.set_discover(&self.device, &self.queue, all);
        self.trails
            .set_discover_focus(&self.device, &self.queue, focus);
    }

    pub fn render(
        &mut self,
        view_proj: Mat4,
        inv_view_proj: Mat4,
        camera: glam::Vec3,
        meshes: &[(TileId, &GpuMesh)],
        selected: [f32; 4],
        device_pixel_ratio: f32,
    ) -> bool {
        let frame = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(frame) => frame,
            wgpu::CurrentSurfaceTexture::Suboptimal(frame) => frame,
            wgpu::CurrentSurfaceTexture::Occluded | wgpu::CurrentSurfaceTexture::Timeout => {
                return false
            }
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                self.surface_retries += 1;
                if self.surface_retries > 3 {
                    crate::app::device_failed("Surface WebGPU indisponible après trois tentatives");
                    return false;
                }
                self.surface.configure(&self.device, &self.config);
                return false;
            }
            wgpu::CurrentSurfaceTexture::Validation => {
                crate::app::device_failed("Surface WebGPU invalide");
                return false;
            }
        };
        self.surface_retries = 0;
        let surface_view = frame.texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(self.view_format),
            ..Default::default()
        });
        let cinema = crate::relief::cinematic() && !self.overview;
        if self.materials.enabled() != crate::relief::cinematic() {
            self.materials = materials::Library::new(&self.device, !self.materials.enabled());
            self.rebind_frame();
        }
        let material_level = if cinema {
            self.materials.update(&self.queue)
        } else {
            0.
        };
        if cinema {
            if self.post.is_none() {
                self.post = Some(film::Film::new(
                    &self.device,
                    self.view_format,
                    [self.config.width, self.config.height],
                    &self.depth,
                ));
            }
        } else {
            self.post = None;
        }
        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });
        // Keep the relief legible at night without advancing the simulation clock.
        let light = if self.explored.is_some() {
            let (azimuth, elevation) = SunPreset::ApresMidi.sun();
            light_for(azimuth, elevation, SunPreset::ApresMidi.palette())
        } else {
            self.lighting
        };
        let intensity = if light.casts_shadows {
            ((light.direction[1] - 0.025) * 4.).clamp(0., 1.)
                * (1. - self.atmosphere[0].clamp(0., 1.) * 0.86)
        } else {
            0.
        };
        let local_light = self.post.as_mut().map_or(Mat4::IDENTITY, |f| {
            f.prepare(
                &self.queue,
                view_proj,
                camera,
                light.direction.into(),
                intensity,
                self.contemplation,
            )
        });
        let view = self
            .post
            .as_ref()
            .map(|f| &f.scene)
            .or_else(|| self.resolve.view())
            .unwrap_or(&surface_view);
        let illustrated = crate::ortho::illustrated();
        let moonlit = light.elevation_deg < -2.
            && self.moon_shadow[1] > 0.
            && self.moon.light[3] > 0.2
            && self.atmosphere[0] < 0.98;
        self.shadow.update(
            &self.queue,
            &mut encoder,
            if moonlit {
                self.moon_shadow
            } else {
                light.direction
            },
            (light.casts_shadows || moonlit) && (!illustrated || self.atlas < 1.0),
            meshes,
        );
        let sun = [
            light.direction[0],
            light.direction[1],
            light.direction[2],
            if illustrated { 1.0 + self.atlas } else { 0.0 },
        ];
        let rgb = |c: [f32; 3], w: f32| [c[0], c[1], c[2], w];
        let quality = self.shadow.quality;
        let (shadow, light_view_proj) = match self.shadow.fit {
            Some(fit) if self.shadow.ready() => (
                [
                    1.0,
                    fit.texel_m,
                    1.0 / quality.size() as f32,
                    fit.depth_per_m,
                ],
                fit.view_proj.to_cols_array_2d(),
            ),
            _ => ([0.0; 4], Mat4::IDENTITY.to_cols_array_2d()),
        };
        // Apply the current sky to a fresh copy after weather updates. Neither
        // the cached solar light nor the simulation's visibility is changed.
        let night = self.moon.night_light(
            light.direction[1],
            self.atmosphere[0],
            self.adventure_lighting,
        );
        let surface = |c: [f32; 3]| c.map(|v| v * night.surface);
        let sky = |c: [f32; 3]| c.map(|v| v * night.sky);
        let mut ridge = crate::ridge_palette::palette(&light, self.atmosphere[0]);
        for color in &mut ridge[..3] {
            for channel in &mut color[..3] {
                *channel *= night.sky;
            }
        }
        let uniforms = FrameUniforms {
            view_proj: view_proj.to_cols_array_2d(),
            inv_view_proj: inv_view_proj.to_cols_array_2d(),
            camera_pos: [
                camera.x,
                camera.y,
                camera.z,
                if self.map_lakes.is_none() {
                    0.
                } else if self.landscape_lakes {
                    -1.
                } else {
                    f32::from(self.overview)
                },
            ],
            sun_dir: sun,
            params: [
                self.time_s,
                self.config.width as f32,
                self.config.height as f32,
                device_pixel_ratio,
            ],
            selected,
            pad1: [
                self.ortho.factor(),
                if quality == ShadowQuality::Off {
                    0.0
                } else {
                    1.0
                },
                if quality == ShadowQuality::Full {
                    1.0
                } else {
                    0.0
                },
                self.wet,
            ],
            zenith: rgb(
                sky(light.palette.zenith),
                f32::from(crate::relief::diorama()),
            ),
            horizon: rgb(sky(light.palette.horizon), 0.0),
            fog: rgb(sky(light.palette.fog), 0.0),
            disc: rgb(light.palette.disc, light.disc_strength),
            sun_light: rgb(light.sun_light, 0.0),
            ambient: rgb(
                surface(light.ambient),
                f32::from(cinema && self.materials.canopy_ready),
            ),
            bounce: rgb(surface(light.bounce), 0.0),
            photo_gain: rgb(surface(light.photo_gain), material_level),
            shadow,
            light_view_proj,
            veg: {
                let mut surface = self.understory;
                surface[3] = if crate::relief::detailed_landscape() {
                    2.
                } else {
                    f32::from(self.ultra_terrain)
                };
                if crate::relief::school_cover() {
                    surface[3] += 4.;
                }
                surface
            },
            weather: self.weather,
            valley: self.valley,
            summit_deck: crate::illustration::summit_deck(
                self.atmosphere[0],
                light.elevation_deg,
                quality == ShadowQuality::Full && device_pixel_ratio <= 1.5,
            ),
            cloud_sheet: self.cloud_sheet,
            sky_rotation: self.sky_rotation.to_cols_array_2d(),
            moon: self.moon.disc,
            moon_light: self.moon.light,
            night,
            camp: self.camp,
            lantern: self.lantern,
            strike: self.strike,
            film: self.film,
            contact: if self.vegetation.active {
                self.contact
            } else {
                [0.; 4]
            },
            ridge,
            print_region: self.print_region,
            headlamps: self.headlamps,
            thermal_clouds: self.thermal_clouds,
            // Cinema already draws the animated bodies in its local sun map.
            runner_casters: if cinema || intensity <= 0. {
                Default::default()
            } else {
                self.runner.shadow_casters()
            },
            runner_light: crate::shadow_fit::runner_light(light.direction.into())
                .to_cols_array_2d(),
            wing_shadow: if self.runner.visible && intensity > 0. {
                self.wing_shadow
            } else {
                Default::default()
            },
            meteor: self.meteor,
            lake_grid: self.lake_grid,
            snowpack: self.snowpack,
            seasons: self.seasons,
            depth_delta: crate::project::depth_delta(view_proj).to_array(),
            passage: self.buildings.passage,
            // Daylight for navigation, retaining the current snow line.
            atmosphere: if self.explored.is_some() {
                [0., 1., self.atmosphere[2], 0.]
            } else {
                self.atmosphere
            },
            cover: self.cover,
            wind: self.wind,
            lake: self
                .lake_origin
                .filter(|_| self.lake_visible || self.mask_layer != MaskLayer::Water)
                .map_or([0.; 4], |o| {
                    [
                        o[0] as f32,
                        o[1] as f32,
                        1. / MASK_SPAN as f32,
                        self.mask_layer as u8 as f32,
                    ]
                }),
            swimmer: self.swimmer,
            rivers: self.flow.region,
            currents: self.flow.detail,
            refuge_shadows: self.buildings.shadows,
            station_shadows: self.buildings.station_shadows(),
        };
        let network = (uniforms.lake[3] == MaskLayer::Network as u8 as f32)
            .then(|| glam::Vec2::new(uniforms.swimmer[0], uniforms.swimmer[1]));
        // Supplement the terrain sun map with a camera-local object cascade.
        // Reuse the animated vertices and leaf cutouts. Restore the main
        // uniforms in command order before the eye pass.
        if let Some(film) = self.post.as_ref().filter(|_| intensity > 0.) {
            let mut local = uniforms;
            local.view_proj = local_light.to_cols_array_2d();
            local.depth_delta = crate::project::depth_delta(local_light).to_array();
            local.photo_gain[3] = -1.;
            self.queue
                .write_buffer(&self.uniform, 0, bytemuck::bytes_of(&local));
            self.queue
                .write_buffer(&film.restore, 0, bytemuck::bytes_of(&uniforms));
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("near sun"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &film.colour,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Discard,
                        },
                    })],
                    depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                        view: &film.casters,
                        depth_ops: Some(wgpu::Operations {
                            load: wgpu::LoadOp::Clear(1.),
                            store: wgpu::StoreOp::Store,
                        }),
                        stencil_ops: None,
                    }),
                    ..Default::default()
                });
                pass.set_bind_group(0, &self.bind_group, &[]);
                self.buildings.draw(&mut pass);
                self.vegetation.draw_casters(&mut pass);
                self.runner.draw(&mut pass);
                self.fauna.draw(&mut pass);
            }
            encoder.copy_buffer_to_buffer(
                &film.restore,
                0,
                &self.uniform,
                0,
                size_of::<FrameUniforms>() as u64,
            );
        } else {
            self.queue
                .write_buffer(&self.uniform, 0, bytemuck::bytes_of(&uniforms));
            self.runner
                .draw_shadows(&mut encoder, &uniforms.runner_casters);
        }
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("terrain"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.227,
                            g: 0.353,
                            b: 0.549,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &self.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_bind_group(0, &self.bind_group, &[]);
            pass.set_pipeline(&self.sky);
            pass.draw(0..3, 0..1);
            if sun[1] < -0.035 && self.atmosphere[0] < 0.99 {
                pass.set_pipeline(&self.stars);
                pass.set_vertex_buffer(0, self.catalog.slice(..));
                pass.draw(0..6, 0..(crate::celestial::STARS.len() / 16) as u32);
            }
            pass.set_pipeline(if illustrated {
                &self.terrain
            } else {
                &self.realistic_terrain
            });
            // Keep the full set for the shadow pass above. Mesh bounds
            // include skirts so tile borders stay covered at grazing angles.
            let matrix = view_proj.to_cols_array_2d();
            for (id, mesh) in meshes {
                if !mesh.visible(&matrix) {
                    continue;
                }
                pass.set_bind_group(1, self.ortho.bind_group(*id), &[]);
                pass.set_vertex_buffer(0, mesh.vertex.slice(..));
                // Keep the entire walkable neighbourhood and the atlas on the
                // surveyed surface. Shadows always use the full resolution.
                let range = if uniforms.zenith[3] > 0.
                    && self.atlas < 0.5
                    && sun[1] > 0.
                    && mesh.diorama_end > mesh.index_count
                    && (camera.x - camera.x.clamp(mesh.lo[0], mesh.hi[0]))
                        .hypot(camera.z - camera.z.clamp(mesh.lo[2], mesh.hi[2]))
                        > 350.
                {
                    mesh.surface_count..mesh.diorama_end
                } else {
                    0..mesh.index_count
                };
                pass.set_index_buffer(mesh.index.slice(..), mesh.index_format);
                pass.draw_indexed(range, 0, 0..1);
            }
            if illustrated {
                self.trails
                    .draw(&mut pass, self.explored.is_some(), network);
            }
            self.buildings.draw(&mut pass);
            self.vegetation.draw(&mut pass);
            if let Some(gate) = &self.race_gate {
                gate.draw(&mut pass, self.buildings.station_print());
            }
            self.runner.draw(&mut pass);
            self.runner.draw_suspensions(&mut pass);
            // The transparent breath must test against the walker's depth.
            self.fauna.draw(&mut pass);
            self.others.draw(&mut pass);
            if !illustrated {
                self.trails
                    .draw(&mut pass, self.explored.is_some(), network);
            }
            if let Some(ribbons) = self.ribbons.as_ref().filter(|_| self.trails.view.lines()) {
                pass.set_pipeline(&self.track);
                pass.set_vertex_buffer(0, ribbons.slice(..));
                pass.draw(0..self.ribbon_count, 0..1);
            }
            // Transparent, last: rain or snow (US-30).
            self.flow.draw(&mut pass);
            self.buildings.draw_lights(&mut pass);
            if self.buildings.passage[3] < 0.32 {
                self.precip.draw(&mut pass);
            }
        }
        if let Some(mask) = &self.explored {
            mask.draw(self, &mut encoder, view, &self.depth, view_proj, meshes);
        }
        if let Some(post) = &self.post {
            post.draw(&mut encoder, &surface_view);
        } else {
            self.resolve
                .draw(&mut encoder, &surface_view, crate::relief::diorama());
        }
        self.queue.submit(std::iter::once(encoder.finish()));
        self.queue.present(frame);
        self.presented_frame = true;
        true
    }
}
