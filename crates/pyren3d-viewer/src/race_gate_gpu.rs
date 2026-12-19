//! Shared fabric print for both arches and aid stations. Rebuild the mesh and the crowd
//! instances only when the gate or its supporting terrain changes.
use crate::race_gate::{ArchVertex, Gate, Part};
use pyren3d_terrain::{downsample_rgba, mip_count};
use wasm_bindgen::prelude::wasm_bindgen;
use wgpu::util::DeviceExt;

#[wasm_bindgen(raw_module = "/race-shot.js")]
extern "C" {
    #[wasm_bindgen(js_name = gatePrint)]
    fn gate_print() -> Option<js_sys::Uint8Array>;
}

pub struct GateGpu {
    arch: wgpu::RenderPipeline,
    crowd: wgpu::RenderPipeline,
    print: Option<wgpu::BindGroup>,
    scene: Option<Scene>,
}

struct Scene {
    gate: Gate,
    vertices: wgpu::Buffer,
    vertex_count: u32,
    instances: wgpu::Buffer,
    instance_count: u32,
}

impl GateGpu {
    pub fn new(
        device: &wgpu::Device,
        frame_layout: &wgpu::BindGroupLayout,
        format: wgpu::TextureFormat,
        mut terrain: String,
    ) -> Self {
        terrain.push_str(include_str!("race_gate.wgsl"));
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("race gate"),
            source: wgpu::ShaderSource::Wgsl(terrain.into()),
        });
        let print_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("race gate print"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("race gate"),
            bind_group_layouts: &[Some(frame_layout), Some(&print_layout)],
            immediate_size: 0,
        });
        let pipeline = |entry: &str, buffer: wgpu::VertexBufferLayout<'_>| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(entry),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    buffers: &[Some(buffer)],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_gate"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: Default::default(),
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth24Plus,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            })
        };
        let arch = pipeline(
            "vs_arch",
            wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<ArchVertex>() as u64,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &wgpu::vertex_attr_array![
                    0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 3 => Float32x3
                ],
            },
        );
        let crowd = pipeline(
            "vs_gate",
            wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Part>() as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &wgpu::vertex_attr_array![
                    0 => Float32x3, 1 => Float32x3, 2 => Float32x3, 3 => Float32x3,
                    4 => Unorm8x4, 5 => Float32x3, 6 => Float32x3, 7 => Float32
                ],
            },
        );
        Self {
            arch,
            crowd,
            print: None,
            scene: None,
        }
    }

    pub fn load_print(&mut self, device: &wgpu::Device, queue: &wgpu::Queue) {
        // The print may still be loading even if the geometry hasn't changed.
        if self.print.is_none() {
            if let Some(pixels) = gate_print() {
                self.print =
                    upload_print(device, queue, &self.arch.get_bind_group_layout(1), pixels);
            }
        }
    }

    pub fn set(&mut self, device: &wgpu::Device, gate: Option<Gate>) {
        if self.scene.as_ref().map(|s| &s.gate) == gate.as_ref() {
            return;
        }
        self.scene = gate.map(|gate| {
            let buffer = |label, contents| {
                device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                    label: Some(label),
                    contents,
                    usage: wgpu::BufferUsages::VERTEX,
                })
            };
            let arch = gate.arch();
            let parts = gate.parts();
            Scene {
                gate,
                vertices: buffer("race arch", bytemuck::cast_slice(&arch)),
                vertex_count: arch.len() as u32,
                instances: buffer("race crowd", bytemuck::cast_slice(&parts)),
                instance_count: parts.len() as u32,
            }
        });
    }

    pub fn draw<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        station: Option<&'a (wgpu::Buffer, u32)>,
    ) {
        let Some(print) = &self.print else { return };
        if self.scene.is_none() && station.is_none() {
            return;
        }
        pass.set_pipeline(&self.arch);
        pass.set_bind_group(1, print, &[]);
        if let Some((cloth, count)) = station {
            pass.set_vertex_buffer(0, cloth.slice(..));
            pass.draw(0..*count, 0..1);
        }
        if let Some(scene) = &self.scene {
            pass.set_vertex_buffer(0, scene.vertices.slice(..));
            pass.draw(0..scene.vertex_count, 0..1);
            pass.set_pipeline(&self.crowd);
            pass.set_vertex_buffer(0, scene.instances.slice(..));
            pass.draw(0..8 * 12, 0..scene.instance_count);
        }
    }
}

fn upload_print(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    layout: &wgpu::BindGroupLayout,
    pixels: js_sys::Uint8Array,
) -> Option<wgpu::BindGroup> {
    let mut size = wgpu::Extent3d {
        width: 2048,
        height: 512,
        depth_or_array_layers: 1,
    };
    if pixels.length() != size.width * size.height * 4 {
        return None;
    }
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("race gate print"),
        size,
        mip_level_count: mip_count(size.width),
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let mut level = pixels.to_vec();
    for mip_level in 0..texture.mip_level_count() {
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                mip_level,
                ..texture.as_image_copy()
            },
            &level,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(size.width * 4),
                rows_per_image: None,
            },
            size,
        );
        if size.width == 1 {
            break;
        }
        let (next, w, h) = downsample_rgba(&level, size.width as usize, size.height as usize);
        level = next;
        size.width = w as u32;
        size.height = h as u32;
    }
    let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
        label: Some("race gate print"),
        mag_filter: wgpu::FilterMode::Linear,
        min_filter: wgpu::FilterMode::Linear,
        mipmap_filter: wgpu::MipmapFilterMode::Linear,
        ..Default::default()
    });
    let view = texture.create_view(&Default::default());
    Some(device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("race gate print"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(&sampler),
            },
        ],
    }))
}
