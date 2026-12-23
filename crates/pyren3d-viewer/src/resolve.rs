//! Single-pass spatial antialiasing and sharpening, after all 3D overlays.
use wgpu::*;

pub(super) struct Resolve {
    pipeline: RenderPipeline,
    target: Option<(TextureView, BindGroup)>,
}

impl Resolve {
    pub fn new(device: &Device, format: TextureFormat) -> Self {
        let shader = device.create_shader_module(include_wgsl!("resolve.wgsl"));
        let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
            label: Some("edge filter"),
            layout: None,
            vertex: VertexState {
                module: &shader,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(FragmentState {
                module: &shader,
                entry_point: Some("fs"),
                compilation_options: Default::default(),
                targets: &[Some(format.into())],
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        Self {
            pipeline,
            target: None,
        }
    }

    pub fn resize(
        &mut self,
        device: &Device,
        format: TextureFormat,
        width: u32,
        height: u32,
        enabled: bool,
    ) {
        self.target = None;
        if !enabled {
            return;
        }
        let view = device
            .create_texture(&TextureDescriptor {
                label: Some("scene colour"),
                size: Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: TextureDimension::D2,
                format,
                usage: TextureUsages::RENDER_ATTACHMENT | TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let group = device.create_bind_group(&BindGroupDescriptor {
            label: Some("scene colour"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[BindGroupEntry {
                binding: 0,
                resource: BindingResource::TextureView(&view),
            }],
        });
        self.target = Some((view, group));
    }

    pub fn view(&self) -> Option<&TextureView> {
        self.target.as_ref().map(|(view, _)| view)
    }

    pub fn draw(&self, encoder: &mut CommandEncoder, view: &TextureView, diorama: bool) {
        let Some((_, group)) = &self.target else {
            return;
        };
        let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("edge filter"),
            color_attachments: &[Some(RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: Operations {
                    load: LoadOp::Clear(Color::BLACK),
                    store: StoreOp::Store,
                },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, group, &[]);
        // Pass the filter selection through the fullscreen triangle's instance
        // index without an extra uniform buffer or pipeline.
        let mode = u32::from(diorama);
        pass.draw(0..3, mode..mode + 1);
    }
}
