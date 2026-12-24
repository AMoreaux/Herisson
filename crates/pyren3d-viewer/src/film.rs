//! Desktop cinematic render targets. Previous scene colour + log depth and
//! a one-pixel exposure alternate between two sets, never sampled in place.
use super::FrameUniforms;
use glam::{Mat4, Vec3};
use wgpu::*;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct Camera {
    inverse: [[f32; 4]; 4],
    previous: [[f32; 4]; 4],
    light: [[f32; 4]; 4],
    sun: [f32; 4],
    controls: [f32; 4],
}
struct Stage {
    pipeline: RenderPipeline,
    groups: [BindGroup; 2],
}
impl Stage {
    fn draw(&self, encoder: &mut CommandEncoder, slot: usize, view: &TextureView) {
        let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
            label: Some("cinematic"),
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
        pass.set_bind_group(0, &self.groups[slot], &[]);
        pass.draw(0..3, 0..1);
    }
}
pub(super) struct Film {
    pub scene: TextureView,
    pub colour: TextureView,
    pub casters: TextureView,
    pub restore: Buffer,
    history: [TextureView; 2],
    exposure: [TextureView; 2],
    resolve: Stage,
    meter: Stage,
    present: Stage,
    params: Buffer,
    size: [u32; 2],
    index: usize,
    last: Option<(Mat4, Vec3)>,
    still: u32,
}
impl Film {
    pub fn new(
        device: &Device,
        format: TextureFormat,
        size: [u32; 2],
        depth: &TextureView,
    ) -> Self {
        let target = |[width, height]: [u32; 2], format| {
            device
                .create_texture(&TextureDescriptor {
                    label: Some("cinematic frame"),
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
                .create_view(&Default::default())
        };
        let hdr = TextureFormat::Rgba16Float;
        let scene = target(size, format);
        let history = std::array::from_fn(|_| target(size, hdr));
        let exposure = std::array::from_fn(|_| target([1, 1], hdr));
        let colour = target([1536; 2], format);
        let casters = target([1536; 2], TextureFormat::Depth24Plus);
        let sampler = device.create_sampler(&SamplerDescriptor {
            min_filter: FilterMode::Linear,
            mag_filter: FilterMode::Linear,
            ..Default::default()
        });
        let buffer = |size, usage| {
            device.create_buffer(&BufferDescriptor {
                label: Some("cinematic uniforms"),
                size,
                usage: usage | BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let params = buffer(size_of::<Camera>() as u64, BufferUsages::UNIFORM);
        let restore = buffer(size_of::<FrameUniforms>() as u64, BufferUsages::COPY_SRC);
        let shader = device.create_shader_module(include_wgsl!("film.wgsl"));
        let stage = |name: &'static str, output: TextureFormat, bindings: &[u32]| {
            let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
                label: Some(name),
                layout: None,
                vertex: VertexState {
                    module: &shader,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(FragmentState {
                    module: &shader,
                    entry_point: Some(name),
                    compilation_options: Default::default(),
                    targets: &[Some(output.into())],
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            });
            let groups = std::array::from_fn(|i| {
                let mut entries = Vec::new();
                for &binding in bindings {
                    let resource = match binding {
                        0 => BindingResource::TextureView(&scene),
                        1 => BindingResource::TextureView(depth),
                        2 => BindingResource::TextureView(&history[i]),
                        3 => BindingResource::TextureView(&casters),
                        4 => params.as_entire_binding(),
                        5 => BindingResource::Sampler(&sampler),
                        _ => BindingResource::TextureView(&exposure[i]),
                    };
                    entries.push(BindGroupEntry { binding, resource });
                }
                device.create_bind_group(&BindGroupDescriptor {
                    label: Some(name),
                    layout: &pipeline.get_bind_group_layout(0),
                    entries: &entries,
                })
            });
            Stage { pipeline, groups }
        };
        let resolve = stage("resolve", hdr, &[0, 1, 2, 4, 5]);
        let meter = stage("meter", hdr, &[0, 4, 6]);
        let present = stage("present", format, &[1, 2, 3, 4, 6]);
        Self {
            scene,
            colour,
            casters,
            restore,
            history,
            exposure,
            resolve,
            meter,
            present,
            params,
            size,
            index: 0,
            last: None,
            still: 0,
        }
    }
    pub fn prepare(
        &mut self,
        queue: &Queue,
        vp: Mat4,
        eye: Vec3,
        sun: Vec3,
        strength: f32,
        resting: bool,
    ) -> (Mat4, Mat4) {
        let origin = Mat4::from_translation(eye);
        let (old, previous_eye) = self.last.unwrap_or((vp, eye));
        let stable = old.abs_diff_eq(vp, 0.0001) && eye.distance(previous_eye) < 0.001;
        self.still = if stable && resting {
            (self.still + 1).min(60)
        } else {
            0
        };
        let valid = self.last.is_some() && previous_eye.distance(eye) < 3.;
        let jitter = |i: usize| {
            let (x, y) = [
                (0., -0.167),
                (-0.25, 0.167),
                (0.25, -0.389),
                (-0.375, -0.056),
                (0.125, 0.278),
                (-0.125, -0.278),
                (0.375, 0.056),
                (-0.438, 0.389),
            ][i % 8];
            Mat4::from_translation(Vec3::new(
                2. * x / self.size[0] as f32,
                2. * y / self.size[1] as f32,
                0.,
            ))
        };
        let shift = jitter(self.index);
        let light = Mat4::orthographic_lh(-32., 32., -32., 32., 0.1, 150.)
            * Mat4::look_to_lh(
                eye + sun * 75.,
                -sun,
                if sun.y.abs() > 0.98 { Vec3::Z } else { Vec3::Y },
            );
        let camera = Camera {
            inverse: (shift * vp * origin).inverse().to_cols_array_2d(),
            previous: (jitter(self.index.wrapping_sub(1)) * old * origin).to_cols_array_2d(),
            light: (light * origin).to_cols_array_2d(),
            sun: sun.extend(strength).to_array(),
            controls: [f32::from(valid), self.still as f32 / 60., 0., 0.],
        };
        queue.write_buffer(&self.params, 0, bytemuck::bytes_of(&camera));
        self.last = Some((vp, eye));
        self.index = (self.index + 1) % 8;
        (shift, light)
    }
    pub fn draw(&self, encoder: &mut CommandEncoder, output: &TextureView) {
        let i = self.index % 2;
        self.resolve.draw(encoder, 1 - i, &self.history[i]);
        self.meter.draw(encoder, 1 - i, &self.exposure[i]);
        self.present.draw(encoder, i, output);
    }
}
