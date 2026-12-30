//! GPU side of the OSM trails (US-19): three pipelines over one instance
//! buffer of [`TrailSegment`]s (dark casing, coloured line, and the halo of
//! the open trail). Separate from the GPX ribbon pipeline, which is left as
//! it is; same frame uniforms, same depth test, no depth write.

use crate::illustration::TrailView;
use crate::trail_window::{TrailWindow, FADE_END_M};
use std::borrow::Cow;

use pyren3d_terrain::{
    hex_to_linear_rgba, TrailSegment, TRAIL_CASING_COLOR, TRAIL_CASING_EXTRA_PX, TRAIL_HALO_PX,
};

const TRAILS_WGSL: &str = include_str!("trails.wgsl");
/// Opacity of the casing.
const CASING_ALPHA: f32 = 0.85;

pub struct TrailsGpu {
    casing: wgpu::RenderPipeline,
    line: wgpu::RenderPipeline,
    halo: wgpu::RenderPipeline,
    window: TrailWindow,
    all: Option<(wgpu::Buffer, u32)>,
    selected: Option<(wgpu::Buffer, u32)>,
    /// « Découvrir » (US-27): the routes passing the filters, and the one in
    /// focus (wider, with a halo), in the accent. Drawn even when the
    /// « Sentiers » layer is hidden (L).
    discover: Option<(wgpu::Buffer, u32)>,
    discover_focus: Option<(wgpu::Buffer, u32)>,
    /// US-37: the destination's route (preview, active, travelled, off
    /// trail dashed), in the accent, whatever the « Sentiers » layer.
    destination: Option<(wgpu::Buffer, u32)>,
    /// « Sentiers » on or off.
    pub visible: bool,
    pub view: TrailView,
}

impl TrailsGpu {
    /// `terrain_wgsl` is shader.wgsl: the trail entry points use its frame
    /// uniforms and fog.
    pub fn new(
        device: &wgpu::Device,
        layout: &wgpu::PipelineLayout,
        format: wgpu::TextureFormat,
        terrain_wgsl: &str,
    ) -> Self {
        let casing = hex_to_linear_rgba(TRAIL_CASING_COLOR, CASING_ALPHA);
        let source = format!(
            "{terrain_wgsl}\n\
             const TRAIL_CASING: vec4<f32> = vec4<f32>({:.6}, {:.6}, {:.6}, {:.6});\n\
             const TRAIL_CASING_EXTRA_PX: f32 = {:.3};\n\
             const TRAIL_HALO_PX: f32 = {:.3};\n\
             const TRAIL_FADE_END_M: f32 = {FADE_END_M:.1};\n\
             {TRAILS_WGSL}",
            casing[0], casing[1], casing[2], casing[3], TRAIL_CASING_EXTRA_PX, TRAIL_HALO_PX,
        );
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("trails"),
            source: wgpu::ShaderSource::Wgsl(Cow::Owned(source)),
        });
        let pipeline = |entry: &str| {
            let attributes = [
                attribute(wgpu::VertexFormat::Float32x3, 0, 0),
                attribute(wgpu::VertexFormat::Float32x3, 12, 1),
                attribute(wgpu::VertexFormat::Float32x3, 24, 2),
                attribute(wgpu::VertexFormat::Float32x3, 36, 3),
                attribute(wgpu::VertexFormat::Float32x2, 48, 4),
                attribute(wgpu::VertexFormat::Float32x4, 56, 5),
                attribute(wgpu::VertexFormat::Float32x4, 72, 6),
            ];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(entry),
                layout: Some(layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    buffers: &[Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<TrailSegment>() as u64,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &attributes,
                    })],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_trail"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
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
            })
        };
        Self {
            casing: pipeline("vs_trail_casing"),
            line: pipeline("vs_trail_line"),
            halo: pipeline("vs_trail_halo"),
            window: TrailWindow::default(),
            all: None,
            selected: None,
            discover: None,
            discover_focus: None,
            destination: None,
            visible: true,
            view: TrailView::Map,
        }
    }

    /// Every trail, built when the extract is draped (and again should a
    /// re-drape change a way's segment count).
    pub fn set_all(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        segments: &[TrailSegment],
    ) {
        self.window.index(segments);
        upload(&mut self.all, device, queue, "trail-segments", segments);
    }

    /// Rewrites the segments from instance `first` on, in place: a re-draped
    /// way keeps its segment count, so only its bytes change (US-23).
    pub fn write_all(&self, queue: &wgpu::Queue, first: usize, segments: &[TrailSegment]) {
        write_segments(&self.all, queue, first, segments);
    }

    pub fn write_destination(&self, queue: &wgpu::Queue, first: usize, segments: &[TrailSegment]) {
        write_segments(&self.destination, queue, first, segments);
    }

    /// The open trail, drawn again on top (wider, with a halo).
    pub fn set_selected(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        segments: &[TrailSegment],
    ) {
        upload(
            &mut self.selected,
            device,
            queue,
            "trail-selected",
            segments,
        );
    }

    /// The discovery's routes (US-27); empty clears them.
    pub fn set_discover(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        segments: &[TrailSegment],
    ) {
        upload(
            &mut self.discover,
            device,
            queue,
            "discover-routes",
            segments,
        );
    }

    /// The route in focus in the discovery (US-27); empty clears it.
    pub fn set_discover_focus(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        segments: &[TrailSegment],
    ) {
        upload(
            &mut self.discover_focus,
            device,
            queue,
            "discover-focus",
            segments,
        );
    }

    /// US-37: the destination's route; empty clears it.
    pub fn set_destination(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        segments: &[TrailSegment],
    ) {
        upload(
            &mut self.destination,
            device,
            queue,
            "destination-route",
            segments,
        );
    }

    fn draw_map(&mut self, pass: &mut wgpu::RenderPass<'_>, network: Option<glam::Vec2>) {
        if self.visible {
            if let Some((buffer, count)) = &self.all {
                pass.set_vertex_buffer(0, buffer.slice(..));
                // Only fs_trail's network branch fades to zero at 900 m.
                // Keep both passes in their original order, including joins.
                let full = 0..*count;
                let ranges = match (self.view, network) {
                    (TrailView::Exploration, Some(walker)) => self.window.visible(walker),
                    _ => std::slice::from_ref(&full),
                };
                for pipeline in [&self.casing, &self.line] {
                    pass.set_pipeline(pipeline);
                    for range in ranges {
                        pass.draw(0..6, range.clone());
                    }
                }
            }
        }
        if self.view == TrailView::Exploration {
            return;
        }
        if self.visible {
            if let Some((buffer, count)) = &self.selected {
                pass.set_vertex_buffer(0, buffer.slice(..));
                for pipeline in [&self.halo, &self.casing, &self.line] {
                    pass.set_pipeline(pipeline);
                    pass.draw(0..6, 0..*count);
                }
            }
        }
        // US-27: whatever the « Sentiers » layer.
        if let Some((buffer, count)) = &self.discover {
            pass.set_vertex_buffer(0, buffer.slice(..));
            for pipeline in [&self.casing, &self.line] {
                pass.set_pipeline(pipeline);
                pass.draw(0..6, 0..*count);
            }
        }
        if let Some((buffer, count)) = &self.discover_focus {
            pass.set_vertex_buffer(0, buffer.slice(..));
            for pipeline in [&self.halo, &self.casing, &self.line] {
                pass.set_pipeline(pipeline);
                pass.draw(0..6, 0..*count);
            }
        }
    }

    /// After the terrain, before the GPX ribbons (frame bind group set).
    pub fn draw(
        &mut self,
        pass: &mut wgpu::RenderPass<'_>,
        defer_route: bool,
        network: Option<glam::Vec2>,
    ) {
        if self.view.lines() {
            self.draw_map(pass, network);
        }
        if !defer_route && self.view.route() {
            self.draw_route(pass);
        }
    }

    pub fn draw_route(&self, pass: &mut wgpu::RenderPass<'_>) {
        // US-37: casing #0B1018 and the accent line (2 draw calls).
        if let Some((buffer, count)) = &self.destination {
            pass.set_vertex_buffer(0, buffer.slice(..));
            for pipeline in [&self.casing, &self.line] {
                pass.set_pipeline(pipeline);
                pass.draw(0..6, 0..*count);
            }
        }
    }
}

fn attribute(format: wgpu::VertexFormat, offset: u64, location: u32) -> wgpu::VertexAttribute {
    wgpu::VertexAttribute {
        format,
        offset,
        shader_location: location,
    }
}

fn write_segments(
    target: &Option<(wgpu::Buffer, u32)>,
    queue: &wgpu::Queue,
    first: usize,
    segments: &[TrailSegment],
) {
    if let Some((buffer, count)) = target {
        if first + segments.len() <= *count as usize && !segments.is_empty() {
            let offset = (first * std::mem::size_of::<TrailSegment>()) as u64;
            queue.write_buffer(buffer, offset, bytemuck::cast_slice(segments));
        }
    }
}

fn upload(
    target: &mut Option<(wgpu::Buffer, u32)>,
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    segments: &[TrailSegment],
) {
    if segments.is_empty() {
        *target = None;
        return;
    }
    // A re-drape can replace the guide each frame as tiles arrive. Reuse its
    // storage and update the live count even when the new path is shorter.
    let bytes = bytemuck::cast_slice(segments);
    let size = bytes.len() as u64;
    let buffer = target
        .take()
        .map(|(buffer, _)| buffer)
        .filter(|buffer| buffer.size() >= size)
        .unwrap_or_else(|| {
            device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        });
    queue.write_buffer(&buffer, 0, bytes);
    *target = Some((buffer, segments.len() as u32));
}
