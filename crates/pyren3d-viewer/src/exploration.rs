use super::*;
use pyren3d_terrain::aventure_atlas::{Atlas, Book, CELL_M};

pub(super) struct Exploration {
    pipeline: wgpu::RenderPipeline,
    surface: wgpu::RenderPipeline,
    surface_group: wgpu::BindGroup,
    group: wgpu::BindGroup,
    matrix: wgpu::Buffer,
    map: wgpu::Texture,
    previous: Vec<u8>,
    pixels: Vec<u8>,
    grid: [f32; 4],
}

impl Gpu {
    pub(crate) fn exploration(&mut self, data: Option<(&Atlas, &Book, [f64; 2])>) {
        let Some((atlas, book, position)) = data else {
            self.explored = None;
            return;
        };
        let size = wgpu::Extent3d {
            width: atlas.cells_wide,
            height: atlas.cells_high,
            depth_or_array_layers: 1,
        };
        if self.explored.as_ref().is_none_or(|m| m.map.size() != size) {
            let device = &self.device;
            let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("exploration"),
                source: wgpu::ShaderSource::Wgsl(include_str!("exploration.wgsl").into()),
            });
            let make = |surface: bool| {
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some("exploration"),
                    layout: None,
                    vertex: wgpu::VertexState {
                        module: &shader,
                        entry_point: Some("vertex"),
                        compilation_options: Default::default(),
                        buffers: &[Some(wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<pyren3d_terrain::TerrainVertex>()
                                as u64,
                            step_mode: wgpu::VertexStepMode::Vertex,
                            attributes: &wgpu::vertex_attr_array![0 => Float32x3],
                        })],
                    },
                    fragment: (!surface).then_some(wgpu::FragmentState {
                        module: &shader,
                        entry_point: Some("fragment"),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format: self.view_format,
                            blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: Default::default(),
                    depth_stencil: Some(wgpu::DepthStencilState {
                        format: wgpu::TextureFormat::Depth24Plus,
                        depth_write_enabled: Some(surface),
                        depth_compare: Some(if surface {
                            wgpu::CompareFunction::Less
                        } else {
                            wgpu::CompareFunction::Equal
                        }),
                        stencil: Default::default(),
                        bias: Default::default(),
                    }),
                    multisample: Default::default(),
                    multiview_mask: None,
                    cache: None,
                })
            };
            let pipeline = make(false);
            let surface = make(true);
            let matrix = device.create_buffer(&wgpu::BufferDescriptor {
                label: None,
                size: 80,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            let map = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("visited cells"),
                size,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            let surface_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &surface.get_bind_group_layout(0),
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: matrix.as_entire_binding(),
                }],
            });
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &pipeline.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: matrix.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(
                            &map.create_view(&Default::default()),
                        ),
                    },
                ],
            });
            self.explored = Some(Exploration {
                pipeline,
                surface,
                surface_group,
                group,
                matrix,
                map,
                previous: vec![],
                pixels: vec![0; (size.width * size.height) as usize],
                grid: [0.; 4],
            });
        }
        let m = self.explored.as_mut().unwrap();
        let [x, y] = atlas.origin();
        m.grid = [x as f32, y as f32, CELL_M as f32, 0.];
        m.pixels.fill(0);
        for id in book
            .history
            .iter()
            .chain([&book.current])
            .flat_map(|t| t.cells.iter().copied())
            .chain([atlas.cell(position)])
        {
            if let Some(pixel) = m.pixels.get_mut(id as usize) {
                *pixel = 255;
            }
        }
        if m.previous != m.pixels {
            self.queue.write_texture(
                m.map.as_image_copy(),
                &m.pixels,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(size.width),
                    rows_per_image: None,
                },
                size,
            );
            m.previous.clone_from(&m.pixels);
        }
    }
}
impl Exploration {
    pub(super) fn draw(
        &self,
        gpu: &Gpu,
        encoder: &mut wgpu::CommandEncoder,
        view: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        projection: Mat4,
        meshes: &[(TileId, &GpuMesh)],
    ) {
        let matrix = projection.to_cols_array_2d();
        gpu.queue
            .write_buffer(&self.matrix, 0, bytemuck::cast_slice(&matrix));
        gpu.queue
            .write_buffer(&self.matrix, 64, bytemuck::cast_slice(&self.grid));
        // WebGL cannot textureLoad depth. Rebuild only terrain depth, then cover
        // unseen pixels of the nearest slope, including objects drawn over it.
        let colors = [Some(wgpu::RenderPassColorAttachment {
            view,
            depth_slice: None,
            resolve_target: None,
            ops: wgpu::Operations {
                load: wgpu::LoadOp::Load,
                store: wgpu::StoreOp::Store,
            },
        })];
        for surface in [true, false] {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("exploration"),
                color_attachments: if surface { &[] } else { &colors },
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: depth,
                    depth_ops: Some(wgpu::Operations {
                        load: if surface {
                            wgpu::LoadOp::Clear(1.)
                        } else {
                            wgpu::LoadOp::Load
                        },
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            let (pipeline, group) = if surface {
                (&self.surface, &self.surface_group)
            } else {
                (&self.pipeline, &self.group)
            };
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, group, &[]);
            for (_, mesh) in meshes {
                if mesh.index_count == 0
                    || !pyren3d_terrain::box_in_frustum(&matrix, mesh.lo, mesh.hi)
                {
                    continue;
                }
                pass.set_vertex_buffer(0, mesh.vertex.slice(..));
                pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..mesh.index_count, 0, 0..1);
            }
            // Only the active GPS line may cross unexplored terrain.
            if !surface && gpu.trails.view.lines() {
                pass.set_bind_group(0, &gpu.bind_group, &[]);
                gpu.trails.draw_route(&mut pass);
            }
        }
    }
}
