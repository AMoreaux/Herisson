//! Instanced articulated fauna. One shared mesh per quality level.
use crate::{bivouac, blender};
use pyren3d_terrain::fauna::anatomy::Part;
use std::borrow::Cow;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Zeroable, bytemuck::Pod)]
struct Vertex {
    position: [f32; 3],
    normal: [f32; 3],
    color: [u8; 4],
}
use wgpu::util::DeviceExt;
const FAUNA_WGSL: &str = include_str!("fauna.wgsl");
const LIMIT: usize = 8192;

pub struct FaunaGpu {
    pipeline: wgpu::RenderPipeline,
    steam: wgpu::RenderPipeline,
    mesh: [Mesh; 5],
    props: [Vec<Part>; 3],
    instances: wgpu::Buffer,
    counts: [u32; 6],
}
struct Mesh {
    vertex: wgpu::Buffer,
    index: wgpu::Buffer,
    count: u32,
}

impl Mesh {
    fn new(device: &wgpu::Device, n: u16, m: u16) -> Self {
        let mut coords = Vec::new();
        let mut indices = Vec::new();
        for j in 0..=m {
            let (r, z) = (std::f32::consts::PI * j as f32 / m as f32).sin_cos();
            for i in 0..n {
                let (x, y) = (std::f32::consts::TAU * i as f32 / n as f32).sin_cos();
                coords.push(Vertex {
                    position: [r * x, r * y, z],
                    normal: [0.; 3],
                    color: [0; 4],
                });
                if j < m {
                    let a = j * n + i;
                    let b = j * n + (i + 1) % n;
                    indices.extend_from_slice(&[a, b, a + n, b, b + n, a + n]);
                }
            }
        }
        Self::upload(device, &coords, &indices)
    }

    fn from_part(device: &wgpu::Device, data: &[u8]) -> Self {
        let mut vertices = Vec::new();
        for ([a, b, c], [r, g, b8, role]) in blender::triangles(data) {
            let normal = (b - a).cross(c - a).normalize().to_array();
            vertices.extend([a, b, c].map(|p| Vertex {
                position: p.to_array(),
                normal,
                color: [r, g, b8, if role == 1 { 255 } else { 0 }],
            }));
        }
        let indices: Vec<_> = (0..u16::try_from(vertices.len()).unwrap()).collect();
        Self::upload(device, &vertices, &indices)
    }

    fn upload(device: &wgpu::Device, coords: &[Vertex], indices: &[u16]) -> Self {
        let create = |contents, usage| {
            device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("fauna mesh"),
                contents,
                usage,
            })
        };
        Self {
            vertex: create(bytemuck::cast_slice(coords), wgpu::BufferUsages::VERTEX),
            index: create(bytemuck::cast_slice(indices), wgpu::BufferUsages::INDEX),
            count: indices.len() as u32,
        }
    }
}
impl FaunaGpu {
    pub fn new(
        device: &wgpu::Device,
        frame_layout: &wgpu::BindGroupLayout,
        format: wgpu::TextureFormat,
        terrain_wgsl: &str,
    ) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("fauna"),
            source: wgpu::ShaderSource::Wgsl(Cow::Owned(format!("{terrain_wgsl}\n{FAUNA_WGSL}"))),
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("fauna"),
            bind_group_layouts: &[Some(frame_layout)],
            immediate_size: 0,
        });
        let attributes =
            wgpu::vertex_attr_array![0=>Float32x4,1=>Float32x4,2=>Float32x4,3=>Float32x4];
        let buffers = [
            Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Part>() as u64,
                step_mode: wgpu::VertexStepMode::Instance,
                attributes: &attributes,
            }),
            Some(wgpu::VertexBufferLayout {
                array_stride: std::mem::size_of::<Vertex>() as u64,
                step_mode: wgpu::VertexStepMode::Vertex,
                attributes: &wgpu::vertex_attr_array![4=>Float32x3,5=>Float32x3,6=>Unorm8x4],
            }),
        ];
        let pipeline = |transparent: bool| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(if transparent { "camp steam" } else { "fauna" }),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs_fauna"),
                    compilation_options: Default::default(),
                    buffers: &buffers,
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_fauna"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: transparent.then_some(wgpu::BlendState::ALPHA_BLENDING),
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
                    depth_write_enabled: Some(!transparent),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: wgpu::StencilState::default(),
                    bias: wgpu::DepthBiasState::default(),
                }),
                multisample: wgpu::MultisampleState::default(),
                multiview_mask: None,
                cache: None,
            })
        };
        let instances = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("animal parts"),
            size: (LIMIT * std::mem::size_of::<Part>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            pipeline: pipeline(false),
            steam: pipeline(true),
            mesh: [
                Mesh::new(device, 12, 9),
                Mesh::new(device, 6, 4),
                Mesh::from_part(device, blender::LANTERN),
                Mesh::from_part(device, blender::BURNER),
                Mesh::from_part(device, blender::PAN),
            ],
            props: Default::default(),
            instances,
            counts: [0; 6],
        }
    }

    pub fn set(&mut self, queue: &wgpu::Queue, parts: &mut [Vec<Part>; 3]) {
        for group in &mut self.props {
            group.clear();
        }
        parts[0].retain(|part| {
            let i = match part.origin[3] {
                bivouac::LANTERN => 0,
                bivouac::BURNER => 1,
                bivouac::PAN => 2,
                _ => return true,
            };
            self.props[i].push(*part);
            false
        });
        // Draw steam last, after all opaque instances.
        let batches = parts[..2].iter().chain(&self.props).chain(&parts[2..]);
        let mut start = 0;
        for (count, batch) in self.counts.iter_mut().zip(batches) {
            let n = batch.len().min(LIMIT - start);
            if n > 0 {
                queue.write_buffer(
                    &self.instances,
                    (start * std::mem::size_of::<Part>()) as u64,
                    bytemuck::cast_slice(&batch[..n]),
                );
            }
            *count = n as u32;
            start += n;
        }
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        let mut start = 0;
        // Steam uses the detailed mesh after all opaque batches. Each
        // puff has the same tint, so the order within this batch is immaterial.
        for (batch, n) in self.counts.into_iter().enumerate() {
            if n == 0 {
                continue;
            }
            let steam = batch == self.mesh.len();
            let mesh = &self.mesh[if steam { 0 } else { batch }];
            pass.set_pipeline(if steam { &self.steam } else { &self.pipeline });
            pass.set_vertex_buffer(0, self.instances.slice(start..));
            pass.set_vertex_buffer(1, mesh.vertex.slice(..));
            pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint16);
            pass.draw_indexed(0..mesh.count, 0, 0..n);
            start += n as u64 * std::mem::size_of::<Part>() as u64;
        }
    }
}
