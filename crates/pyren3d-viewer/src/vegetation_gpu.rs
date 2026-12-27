//! GPU side of « Végétation et rochers » (US-21): the procedural meshes,
//! one instanced pipeline, one instance vertex buffer holding every draw
//! list back to back, and a small uniform per draw (dynamic offset).
//!
//! Instance data lives in a vertex buffer (no storage buffers), the
//! per-draw parameters in a 256-byte-aligned uniform buffer, each list is
//! bound with a byte offset into the instance buffer (no base instance). One
//! draw call per model × LOD: at most 40, including close-range props.

use std::borrow::Cow;

use pyren3d_terrain::trail_mode::spec as trail;
use pyren3d_terrain::vegetation::mesh::{
    block_mesh, cinematic_beech, clast_mesh, impostor_mesh, neve_mesh, snag_mesh, tree_mesh,
    TreeLod, VegMesh, VegVertex,
};
use pyren3d_terrain::vegetation::place::{Species, VARIANTS};
use pyren3d_terrain::vegetation::spec::{
    FADE_MIN_M, FADE_SHARE, HYSTERESIS, NEAR_FADE_M, NEVE_VOLUME_M,
};
use wgpu::util::DeviceExt;

const VEGETATION_WGSL: &str = include_str!("vegetation.wgsl");
/// Uniform slot stride (256-byte alignment).
const SLOT: u64 = 256;
pub const MAX_DRAWS: usize = 40;

/// Mesh ids.
pub const MESH_TREE_FULL: usize = 0; // + species × 3 + variant
pub const MESH_TREE_SIMPLE: usize = 12;
pub const MESH_SNAG_FULL: usize = 24;
pub const MESH_SNAG_SIMPLE: usize = 25;
pub const MESH_BLOCK: usize = 26; // + variant
pub const MESH_CLAST: usize = 29;
pub const MESH_NEVE: usize = 30;
pub const MESH_IMPOSTOR: usize = 31;
pub const MESH_TUFT: usize = 32;
pub const MESH_OUTCROP: usize = 33;
pub const MESH_TALUS: usize = MESH_OUTCROP + 3;
pub const MESH_CLIFF: usize = MESH_TALUS + 1;
pub const MESH_FLOWER: usize = MESH_CLIFF + 1;
pub const MESH_SHRUB: usize = MESH_FLOWER + 1;
pub const MESH_BLADES: usize = MESH_SHRUB + 1;
pub const MESH_PINE: usize = MESH_BLADES + 1;
pub const MESH_DISTANT_PINE: usize = MESH_PINE + 2;
pub const MESH_GRANITE: usize = MESH_DISTANT_PINE + 2;
pub const MESH_MEADOW: usize = MESH_GRANITE + 3;
pub const MESH_NATURE: usize = MESH_MEADOW + 1;
pub const MESH_UNDERSTORY: usize = MESH_NATURE + 5;
pub const MESH_MOUNTAIN_PINE: usize = MESH_UNDERSTORY + 1;
pub const MESH_BEECH: usize = MESH_MOUNTAIN_PINE + 2;
pub const MESH_DISTANT_BEECH: usize = MESH_BEECH + VARIANTS as usize;
const MESH_COUNT: usize = MESH_DISTANT_BEECH + VARIANTS as usize;

/// What the shader does with a draw (`info.x`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DrawKind {
    Tree = 0,
    Snag = 1,
    Block = 2,
    Clast = 3,
    Neve = 4,
    Impostor = 5,
    Tuft = 6,
}

/// One element, 48 bytes.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub struct VegInstance {
    /// World position of the foot (X east, Y up, Z north).
    pub pos: [f32; 3],
    /// Size, yaw, shape, LOD state.
    pub a: [f32; 4],
    /// Ground gradient east and north, random 0..1, model id.
    /// Upright trees use x for crown diameter in metres, y for two packed habit coefficients.
    pub b: [f32; 4],
    /// sRGB tint.
    pub tint: [u8; 4],
}

/// Per-draw parameters, read through a dynamic offset.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, bytemuck::Pod, bytemuck::Zeroable)]
pub struct DrawUniform {
    /// Kind, band, threshold count, sway on.
    pub info: [f32; 4],
    pub thresholds: [f32; 4],
    /// Height visibility, shadow range, flatten distance, small-block range.
    /// Tree draws replace the latter two values with the mesh crown profile.
    pub params: [f32; 4],
    pub pad: [f32; 4],
}

/// One draw: a mesh over a slice of the instance buffer.
#[derive(Clone, Copy, Debug)]
pub struct DrawCall {
    pub casters: u32,
    pub mesh: usize,
    pub first: u32,
    pub count: u32,
    pub uniform: DrawUniform,
}

struct MeshBuffers {
    vertex: wgpu::Buffer,
    index: wgpu::Buffer,
    count: u32,
    triangles: usize,
    crown: [f32; 2],
}

pub struct VegetationGpu {
    pipeline: wgpu::RenderPipeline,
    empty: wgpu::BindGroup,
    uniforms: wgpu::Buffer,
    draw_bind: wgpu::BindGroup,
    meshes: Option<Vec<MeshBuffers>>,
    instances: Option<wgpu::Buffer>,
    capacity: usize,
    draws: Vec<DrawCall>,
    /// Draw anything this frame.
    pub active: bool,
    /// Torso position and fade mode. Stories and 3D adventure views use
    /// mode 2 to clear nearby crowns and shade individual boughs.
    pub runner_fade: [f32; 4],
}

pub fn all_meshes() -> Vec<VegMesh> {
    let mut out = Vec::with_capacity(MESH_COUNT);
    for lod in [TreeLod::Full, TreeLod::Simplified] {
        for species in Species::ALL {
            for variant in 0..VARIANTS {
                out.push(tree_mesh(species, variant, lod));
            }
        }
    }
    out.push(snag_mesh(TreeLod::Full));
    out.push(snag_mesh(TreeLod::Simplified));
    for v in 0..3 {
        out.push(block_mesh(v));
    }
    out.push(clast_mesh());
    out.push(neve_mesh());
    out.push(impostor_mesh());
    out.push(crate::illustration::tuft_mesh());
    out.extend((0..VARIANTS).map(crate::illustration::outcrop_mesh));
    out.push(crate::illustration::talus_mesh());
    out.push(crate::illustration::cliff_mesh());
    out.push(crate::illustration::flower_mesh());
    out.push(crate::illustration::shrub_mesh());
    let mut grass = crate::illustration::tuft_mesh();
    // Thin, upright grass in the photo style. Keep each root on its original slope.
    for blade in grass.vertices.chunks_exact_mut(3) {
        for axis in [0, 2] {
            let root = (blade[0].position[axis] + blade[1].position[axis]) * 0.5;
            for vertex in &mut blade[..2] {
                vertex.position[axis] = root + (vertex.position[axis] - root) * 0.20;
            }
            blade[2].position[axis] = root + (blade[2].position[axis] - root) * 0.52;
        }
    }
    out.push(grass);
    for distant in [false, true] {
        out.extend([3, 9].map(|seed| crate::cinema::pine(seed, distant)));
    }
    out.extend((0..3).map(crate::cinema::granite));
    out.push(crate::cinema::meadow());
    out.extend(crate::nature::models());
    out.push(crate::nature::marker());
    out.push(crate::nature::understory());
    debug_assert_eq!(out.len(), MESH_MOUNTAIN_PINE);
    out
}

fn attribute(format: wgpu::VertexFormat, offset: u64, location: u32) -> wgpu::VertexAttribute {
    wgpu::VertexAttribute {
        format,
        offset,
        shader_location: location,
    }
}

impl VegetationGpu {
    /// `terrain_wgsl` is the terrain shader source (frame uniforms, fog,
    /// shadows), `frame_layout` its group 0.
    pub fn new(
        device: &wgpu::Device,
        frame_layout: &wgpu::BindGroupLayout,
        format: wgpu::TextureFormat,
        terrain_wgsl: &str,
    ) -> Self {
        let source = format!(
            "{terrain_wgsl}\n\
             const VEG_FADE_SHARE: f32 = {FADE_SHARE:.4};\n\
             const VEG_FADE_MIN: f32 = {FADE_MIN_M:.4};\n\
             const VEG_HYSTERESIS: f32 = {HYSTERESIS:.4};\n\
             const VEG_NEAR_FROM: f32 = {:.4};\n\
             const VEG_NEAR_TO: f32 = {:.4};\n\
             const VEG_NEVE_VOLUME: f32 = {NEVE_VOLUME_M:.4};\n\
             const VEG_TORSO_INNER: f32 = {:.4};\n\
             const VEG_TORSO_OUTER: f32 = {:.4};\n\
             const VEG_CYLINDER_INNER: f32 = {:.4};\n\
             const VEG_CYLINDER_OUTER: f32 = {:.4};\n\
             {VEGETATION_WGSL}",
            NEAR_FADE_M.0,
            NEAR_FADE_M.1,
            trail::VEG_TORSO_INNER_M,
            trail::VEG_TORSO_OUTER_M,
            trail::VEG_CYLINDER_INNER_M,
            trail::VEG_CYLINDER_OUTER_M,
        );
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("vegetation"),
            source: wgpu::ShaderSource::Wgsl(Cow::Owned(source)),
        });
        let empty_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("vegetation-empty"),
            entries: &[],
        });
        let empty = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("vegetation-empty"),
            layout: &empty_layout,
            entries: &[],
        });
        let draw_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("vegetation-draw"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: true,
                    min_binding_size: wgpu::BufferSize::new(
                        std::mem::size_of::<DrawUniform>() as u64
                    ),
                },
                count: None,
            }],
        });
        let uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("vegetation-draws"),
            size: SLOT * MAX_DRAWS as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let draw_bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("vegetation-draws"),
            layout: &draw_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::Buffer(wgpu::BufferBinding {
                    buffer: &uniforms,
                    offset: 0,
                    size: wgpu::BufferSize::new(std::mem::size_of::<DrawUniform>() as u64),
                }),
            }],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("vegetation"),
            bind_group_layouts: &[Some(frame_layout), Some(&empty_layout), Some(&draw_layout)],
            immediate_size: 0,
        });
        let vertex_attributes = [
            attribute(wgpu::VertexFormat::Float32x3, 0, 0),
            attribute(wgpu::VertexFormat::Float32x3, 12, 1),
            attribute(wgpu::VertexFormat::Float32, 24, 2),
        ];
        let instance_attributes = [
            attribute(wgpu::VertexFormat::Float32x3, 0, 3),
            attribute(wgpu::VertexFormat::Float32x4, 12, 4),
            attribute(wgpu::VertexFormat::Float32x4, 28, 5),
            attribute(wgpu::VertexFormat::Unorm8x4, 44, 6),
        ];
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("vegetation"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_veg"),
                compilation_options: Default::default(),
                buffers: &[
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<VegVertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &vertex_attributes,
                    }),
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<VegInstance>() as u64,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &instance_attributes,
                    }),
                ],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_veg"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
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
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });
        Self {
            pipeline,
            empty,
            uniforms,
            draw_bind,
            meshes: None,
            instances: None,
            capacity: 0,
            draws: Vec::new(),
            active: false,
            runner_fade: [0.0; 4],
        }
    }

    fn ensure_meshes(&mut self, device: &wgpu::Device) {
        let upload = |(id, m): (usize, VegMesh)| MeshBuffers {
            crown: if id < MESH_SNAG_FULL
                || (MESH_PINE..MESH_GRANITE).contains(&id)
                || id >= MESH_MOUNTAIN_PINE
            {
                crate::crown::profile(&m, id >= MESH_BEECH)
            } else {
                [0.; 2]
            },
            vertex: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("veg-mesh-vertices"),
                contents: bytemuck::cast_slice(&m.vertices),
                usage: wgpu::BufferUsages::VERTEX,
            }),
            index: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("veg-mesh-indices"),
                contents: bytemuck::cast_slice(&pad_indices(&m.indices)),
                usage: wgpu::BufferUsages::INDEX,
            }),
            count: m.indices.len() as u32,
            triangles: m.triangles(),
        };
        let meshes = self
            .meshes
            .get_or_insert_with(|| all_meshes().into_iter().enumerate().map(upload).collect());
        if meshes.len() == MESH_MOUNTAIN_PINE
            && (crate::relief::cinematic() || crate::relief::school_detail())
        {
            meshes.extend(
                [3, 9].map(|seed| upload((MESH_MOUNTAIN_PINE, crate::cinema::mountain_pine(seed)))),
            );
            for lod in [TreeLod::Full, TreeLod::Simplified] {
                for variant in 0..VARIANTS {
                    meshes.push(upload((meshes.len(), cinematic_beech(variant, lod))));
                }
            }
            debug_assert_eq!(meshes.len(), MESH_COUNT);
        }
    }

    /// Replaces the instance lists (after a re-binning).
    pub fn set_instances(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        data: &[VegInstance],
    ) {
        self.ensure_meshes(device);
        if data.is_empty() {
            return;
        }
        if data.len() > self.capacity || self.instances.is_none() {
            let capacity = (data.len() * 3 / 2).max(4_096);
            self.instances = Some(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("veg-instances"),
                size: (capacity * std::mem::size_of::<VegInstance>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
            self.capacity = capacity;
        }
        if let Some(buffer) = &self.instances {
            queue.write_buffer(buffer, 0, bytemuck::cast_slice(data));
        }
    }

    /// This frame's draws and their uniforms.
    pub fn set_draws(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, draws: Vec<DrawCall>) {
        if self.meshes.is_some() && (crate::relief::cinematic() || crate::relief::school_detail()) {
            self.ensure_meshes(device);
        }
        let draws: Vec<DrawCall> = draws.into_iter().take(MAX_DRAWS).collect();
        let mut bytes = vec![0u8; draws.len() * SLOT as usize];
        for (i, d) in draws.iter().enumerate() {
            let start = i * SLOT as usize;
            let mut uniform = d.uniform;
            if let Some(mesh) = self.meshes.as_ref().and_then(|meshes| meshes.get(d.mesh)) {
                if mesh.crown[1] > 0. {
                    uniform.params[2..].copy_from_slice(&mesh.crown);
                }
            }
            uniform.pad = self.runner_fade;
            let u = bytemuck::bytes_of(&uniform);
            bytes[start..start + u.len()].copy_from_slice(u);
        }
        if !bytes.is_empty() {
            queue.write_buffer(&self.uniforms, 0, &bytes);
        }
        self.draws = draws;
    }

    /// Draw calls and triangles of the last frame's lists.
    pub fn stats(&self) -> (usize, usize) {
        let Some(meshes) = &self.meshes else {
            return (0, 0);
        };
        let draws = self.draws.iter().filter(|d| d.count > 0);
        let triangles = draws
            .clone()
            .map(|d| meshes[d.mesh].triangles * d.count as usize)
            .sum();
        (draws.count(), triangles)
    }

    /// GPU bytes held (meshes are small; the instance buffer dominates).
    pub fn bytes(&self) -> usize {
        self.capacity * std::mem::size_of::<VegInstance>()
            + if self.meshes.is_some() { 200_000 } else { 0 }
    }

    /// Frees the buffers (20 s after the switch went off).
    pub fn release(&mut self) {
        self.meshes = None;
        self.instances = None;
        self.capacity = 0;
        self.draws.clear();
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_layer(pass, false);
    }
    pub fn draw_casters<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_layer(pass, true);
    }
    fn draw_layer<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, shadow: bool) {
        if !self.active {
            return;
        }
        let (Some(meshes), Some(instances)) = (&self.meshes, &self.instances) else {
            return;
        };
        let stride = std::mem::size_of::<VegInstance>() as u64;
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(1, &self.empty, &[]);
        for (i, d) in self.draws.iter().enumerate() {
            let count = if shadow { d.casters } else { d.count };
            if count == 0 {
                continue;
            }
            let mesh = &meshes[d.mesh];
            pass.set_bind_group(2, &self.draw_bind, &[(i as u64 * SLOT) as u32]);
            pass.set_vertex_buffer(0, mesh.vertex.slice(..));
            let start = u64::from(d.first) * stride;
            let end = start + u64::from(d.count) * stride;
            pass.set_vertex_buffer(1, instances.slice(start..end));
            pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint16);
            pass.draw_indexed(0..mesh.count, 0, 0..count);
        }
    }
}

/// `write_buffer` needs 4-byte multiples: pad an odd u16 count.
fn pad_indices(indices: &[u16]) -> Vec<u16> {
    let mut out = indices.to_vec();
    if out.len() % 2 == 1 {
        out.push(0);
    }
    out
}
