//! One static vertex buffer per site. Only the terrain height and cutaway
//! change after upload. The distant draw stops before doors and windows.
use super::{Model, Vertex};
use glam::{Mat4, Vec3};
use wgpu::util::DeviceExt;

pub struct Buildings {
    pipeline: wgpu::RenderPipeline,
    pub sites: Vec<Option<Site>>,
    pub shadows: [[f32; 4]; 12],
}

pub struct Site {
    pub model: Model,
    vertices: wgpu::Buffer,
    placement: wgpu::Buffer,
    last: [f32; 4],
    shell: u32,
    full: u32,
    count: u32,
}

impl Site {
    pub fn new(device: &wgpu::Device, mut model: Model) -> Self {
        let mut v = std::mem::take(&mut model.shell);
        let shell = v.len() as u32;
        v.append(&mut std::mem::take(&mut model.detail));
        let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("refuge mesh"),
            contents: bytemuck::cast_slice(&v),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let placement = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("refuge placement"),
            size: 16,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            model,
            vertices,
            placement,
            last: [0.; 4],
            shell,
            full: v.len() as u32,
            count: 0,
        }
    }
}

impl Buildings {
    pub fn new(
        device: &wgpu::Device,
        layout: &wgpu::PipelineLayout,
        format: wgpu::TextureFormat,
        shader: &wgpu::ShaderModule,
    ) -> Self {
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("refuges"),
            layout: Some(layout),
            vertex: wgpu::VertexState {
                module: shader,
                entry_point: Some("vs_building"),
                compilation_options: Default::default(),
                buffers: &[
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<Vertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &wgpu::vertex_attr_array![0=>Float32x3,1=>Float32x3,2=>Float32x2,3=>Unorm8x4],
                    }),
                    Some(wgpu::VertexBufferLayout {
                        array_stride: 16,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &wgpu::vertex_attr_array![4=>Float32x4],
                    }),
                ],
            },
            fragment: Some(wgpu::FragmentState {
                module: shader,
                entry_point: Some("fs_building"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {format,blend:None,write_mask:wgpu::ColorWrites::ALL})],
            }),
            primitive: wgpu::PrimitiveState::default(),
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
        });
        Self {
            pipeline,
            sites: Vec::new(),
            shadows: [[0.; 4]; 12],
        }
    }

    pub fn prepare(
        &mut self,
        queue: &wgpu::Queue,
        view: Mat4,
        eye: Vec3,
        runner: Option<Vec3>,
        anchors: &[Vec3],
    ) {
        self.shadows.fill([0.; 4]);
        let matrix = view.to_cols_array_2d();
        let mut nearest = 300.;
        for (site, &anchor) in self.sites.iter_mut().zip(anchors) {
            let Some(site) = site else { continue };
            let m = &site.model;
            let base = anchor - Vec3::Y * (m.top + pyren3d_terrain::MARKER_LIFT_M);
            let d = eye.distance(base);
            site.count = 0;
            if d > 3200. {
                continue;
            }
            let alpha = m.opacity(eye - base, runner.map(|p| p - base));
            if alpha == 0. {
                continue;
            }
            // The terrain shadow map spans kilometres. Project nearby
            // footprints separately, even at the lowest relief setting.
            if d < nearest && alpha == 1. {
                nearest = d;
                self.shadows.fill([0.; 4]);
                for (pair, w) in self.shadows.chunks_exact_mut(2).zip(&m.wings) {
                    let p = base + w.center;
                    pair[0] = [p.x, p.z, w.x, w.z];
                    pair[1] = [
                        w.axis.x,
                        w.axis.y,
                        p.y + w.eave + w.rise * 0.52,
                        ((300. - d) / 75.).min(1.),
                    ];
                }
            }
            if !pyren3d_terrain::box_in_frustum(
                &matrix,
                (base - Vec3::splat(m.span.max(12.))).to_array(),
                (base + Vec3::splat(m.span.max(m.top))).to_array(),
            ) {
                continue;
            }
            let placement = [base.x, base.y, base.z, alpha];
            if site.last != placement {
                queue.write_buffer(&site.placement, 0, bytemuck::cast_slice(&placement));
                site.last = placement;
            }
            site.count = if d < 380. { site.full } else { site.shell };
        }
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        for site in self.sites.iter().flatten().filter(|s| s.count > 0) {
            pass.set_pipeline(&self.pipeline);
            pass.set_vertex_buffer(0, site.vertices.slice(..));
            pass.set_vertex_buffer(1, site.placement.slice(..));
            pass.draw(0..site.count, 0..1);
        }
    }
}
