//! A coarse water map, a camera-local current map and one instanced draw
//! of the nearby falls. No additional terrain geometry or network tiles.
use pyren3d_terrain::waterways::{ATLAS, SIDE, SPAN};

const MAX_DROPS: usize = 32;

pub struct FlowGpu {
    pub atlas: wgpu::Texture,
    pub local: wgpu::Texture,
    pub region: [f32; 4],
    pub detail: [f32; 4],
    pipeline: wgpu::RenderPipeline,
    instances: wgpu::Buffer,
    count: u32,
}

impl FlowGpu {
    pub fn new(
        device: &wgpu::Device,
        frame: &wgpu::BindGroupLayout,
        format: wgpu::TextureFormat,
        terrain: &str,
    ) -> Self {
        let map = |name, size: usize, format| {
            device.create_texture(&wgpu::TextureDescriptor {
                label: Some(name),
                size: wgpu::Extent3d {
                    width: size as u32,
                    height: size as u32,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            })
        };
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("waterfalls"),
            source: wgpu::ShaderSource::Wgsl(
                format!("{terrain}\n{}", include_str!("waterfalls.wgsl")).into(),
            ),
        });
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("waterfalls"),
            bind_group_layouts: &[Some(frame)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("waterfalls"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_fall"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: 32,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![0=>Float32x4,1=>Float32x4],
                })],
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_fall"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState {
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth24Plus,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let instances = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("fall-lips"),
            size: (32 * MAX_DROPS) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            atlas: map("river-atlas", ATLAS, wgpu::TextureFormat::R8Unorm),
            local: map("currents", SIDE, wgpu::TextureFormat::Rgba8Unorm),
            region: [0.; 4],
            detail: [0.; 4],
            pipeline,
            instances,
            count: 0,
        }
    }

    pub fn set_atlas(&mut self, queue: &wgpu::Queue, origin: glam::Vec2, span: f32, pixels: &[u8]) {
        self.region = [origin.x, origin.y, span.recip(), 1.];
        write_map(queue, &self.atlas, pixels);
    }
    pub fn set_local(&mut self, queue: &wgpu::Queue, origin: glam::Vec2, pixels: &[[u8; 4]]) {
        self.detail = [origin.x, origin.y, SPAN.recip(), 1.];
        write_map(queue, &self.local, bytemuck::cast_slice(pixels));
    }
    pub fn set_drops(&mut self, queue: &wgpu::Queue, drops: &[[f32; 8]]) {
        let n = drops.len().min(MAX_DROPS);
        self.count = n as u32;
        if n > 0 {
            queue.write_buffer(&self.instances, 0, bytemuck::cast_slice(&drops[..n]));
        }
    }
    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        if self.count == 0 {
            return;
        }
        pass.set_pipeline(&self.pipeline);
        pass.set_vertex_buffer(0, self.instances.slice(..));
        // Twelve strips along the arc, eight plumes of spray.
        pass.draw(0..6 * 20, 0..self.count);
    }
}

fn write_map(queue: &wgpu::Queue, map: &wgpu::Texture, bytes: &[u8]) {
    queue.write_texture(
        map.as_image_copy(),
        bytes,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(bytes.len() as u32 / map.height()),
            rows_per_image: None,
        },
        map.size(),
    );
}
