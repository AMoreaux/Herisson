//! The Trail runner on the GPU (US-22): a skinned mesh drawn in the main
//! pass (LOD0) and a depth atlas seen from the sun (LOD1).
//! Joint matrices live in one uniform buffer (4 KiB for 64 joints).
//!
//! US-24: the same meshes also draw up to [`OTHER_SLOTS`] other players
//! (each with its own uniform: pose, outfit colour, fade), LOD0 with its
//! LOD1 shadow under 25 m, LOD1 alone beyond.

use std::borrow::Cow;

use crate::outfit::wing_station;

use pyren3d_terrain::trail_mode::glb::GlbMesh;
use wgpu::util::DeviceExt;

const RUNNER_WGSL: &str = include_str!("runner.wgsl");
/// Joint slots in the uniform (the asset has 25).
pub const MAX_JOINTS: usize = crate::outfit::JOINTS;
/// Full meshes of other players (US-24: 2 at most).
pub const OTHER_SLOTS: usize = 2;
const SHADOW_SIDE: u32 = 256;
/// World origin and opacity for each horizontal tile, local runner first.
pub type ShadowCasters = [[f32; 4]; 1 + OTHER_SLOTS];

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct RunnerVertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub joints: [u8; 4],
    pub weights: [f32; 4],
    /// Linear colour. Alpha stores the jersey mask or a negative material tag.
    pub color: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct RunnerUniform {
    pub model: [f32; 16],
    pub tee: [f32; 4],
    pub params: [f32; 4],
    pub snow: [f32; 4],
    pub garment: [[f32; 4]; 3],
    pub patina: [f32; 4],
    pub wing: [[f32; 4]; 44],
    // Rise fraction, then 13 columns of 8 ground heights under the sail.
    pub launch: [[f32; 4]; 27],
    pub joints: [[f32; 16]; MAX_JOINTS],
}

impl RunnerUniform {
    pub const NO_LAUNCH: [[f32; 4]; 27] = [[0.; 4]; 27];
    // Pressure is non-negative even before inflation. The reserve and
    // multiplayer replicas only use the joint transform.
    pub const NO_WING: [[f32; 4]; 44] = [[-1., 0., 0., 0.]; 44];

    fn shadow_origin(&self) -> [f32; 4] {
        [
            self.model[12],
            self.model[13],
            self.model[14],
            self.params[1],
        ]
    }

    /// Centre and axes of the moving wing, for a soft shadow on the
    /// actual slope. Use the middle ribs to follow heave and pitch.
    pub fn wing_shadow(&self) -> [[f32; 4]; 4] {
        use glam::{Mat4, Vec3};
        let [pressure, height, _, pitch] = self.wing[21];
        let rise = self.launch[0][0];
        if pressure < 0. || rise < 0.15 {
            return Default::default();
        }
        let wing = Mat4::from_cols_array(&self.model)
            * Mat4::from_cols_array(&self.joints[crate::outfit::LEFT]);
        let centre = wing.transform_point3(Vec3::new(0., 8.7 + height, -0.05));
        let axes = wing * Mat4::from_rotation_x(-pitch);
        let x = axes.x_axis.truncate();
        let y = axes.y_axis.truncate();
        let z = axes.z_axis.truncate();
        [
            x.normalize().extend(1. / (5.25 * x.length())).to_array(),
            y.normalize().extend(1. / y.length()).to_array(),
            z.normalize().extend(1. / z.length()).to_array(),
            centre.extend(pressure * rise * self.params[0]).to_array(),
        ]
    }
}

struct MeshBuffers {
    vertex: wgpu::Buffer,
    index: wgpu::Buffer,
    /// Only the last indices, if any, are translucent suspension ribbons.
    opaque: u32,
    count: u32,
}

/// One other player drawn with the runner meshes (US-24).
pub struct OtherSlot {
    look: crate::outfit::Outfit,
    dressed: Option<MeshBuffers>,
    uniform: wgpu::Buffer,
    bind: wgpu::BindGroup,
    pub visible: bool,
    /// LOD0 (with the LOD1 shadow when `shadow_on`), else LOD1.
    pub lod0: bool,
    pub shadow_on: bool,
}

pub struct RunnerGpu {
    pipeline: wgpu::RenderPipeline,
    shadow: wgpu::RenderPipeline,
    pub shadow_map: wgpu::TextureView,
    shadow_frame: wgpu::BindGroup,
    casters: ShadowCasters,
    suspension: wgpu::RenderPipeline,
    empty: wgpu::BindGroup,
    uniform: wgpu::Buffer,
    bind: wgpu::BindGroup,
    local: Option<MeshBuffers>,
    lod0: Option<MeshBuffers>,
    lod1: Option<MeshBuffers>,
    /// Draw this frame.
    pub visible: bool,
    /// Draw the shadow this frame.
    pub shadow_on: bool,
    /// Other players (US-24).
    pub others: Vec<OtherSlot>,
}

// Project a cascade junction from its riser towards the matching rib.
// A fork follows a fraction of that rib's displacement. Anchors use 100%.
fn line_station([x, y, z]: [f32; 3]) -> [f32; 2] {
    if y <= 1.801 {
        return [0., 0.];
    }
    let foot = 0.31 * x.signum();
    let mut k = 1.;
    for _ in 0..6 {
        let span = foot + (x - foot) / k;
        let u = (span.clamp(-5.25, 5.25) * (1.13_f32.sin() / 5.25)).asin() / 1.13;
        let a = u * u;
        k = 0.5 * (k + (y - 1.8) / (6.87 - 1.74 * a - 0.71 * a.powi(3)));
    }
    if k > 0.9 {
        return [wing_station([x, y, z]), 1.];
    }
    let tip = [
        foot + (x - foot) / k,
        1.8 + (y - 1.8) / k,
        0.15 + (z - 0.15) / k,
    ];
    [wing_station(tip), k]
}

pub fn vertices(mesh: &GlbMesh) -> Vec<RunnerVertex> {
    let mut vertices: Vec<_> = (0..mesh.positions.len())
        .map(|i| RunnerVertex {
            position: mesh.positions[i],
            normal: mesh.normals[i],
            joints: mesh.joints[i],
            weights: mesh.weights[i],
            color: mesh.colors[i],
        })
        .collect();
    // The rigid sail uses spare skin weights for its span station and
    // the XY offset to the opposite skin. Ribbons carry endpoint stations.
    if vertices.last().is_some_and(|v| v.color[3] == -6.) {
        let split = vertices.partition_point(|v| v.color[3] > -5.);
        let (body, lines) = vertices.split_at_mut(split);
        if body.last().is_some_and(|v| v.color[3] == -3.) {
            let start = body.partition_point(|v| v.color[3] != -3.);
            let sail = &mut body[start..];
            let sections = crate::outfit::wing_sections(&mesh.positions[start..split]);
            for (v, section) in sail.iter_mut().zip(sections) {
                v.weights[1..].copy_from_slice(&section);
            }
            for line in lines.chunks_exact_mut(4) {
                let [a, ka] = line_station(line[0].position);
                let [b, kb] = line_station(line[2].position);
                for v in line {
                    v.weights = [a, ka, b, kb];
                }
            }
        }
    }
    vertices
}

impl RunnerGpu {
    pub fn new(
        device: &wgpu::Device,
        frame_layout: &wgpu::BindGroupLayout,
        frame_uniform: &wgpu::Buffer,
        format: wgpu::TextureFormat,
        terrain_wgsl: &str,
    ) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("runner"),
            source: wgpu::ShaderSource::Wgsl(Cow::Owned(format!("{terrain_wgsl}\n{RUNNER_WGSL}"))),
        });
        let empty_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("runner-empty"),
            entries: &[],
        });
        let empty = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("runner-empty"),
            layout: &empty_layout,
            entries: &[],
        });
        let uniform_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("runner"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("runner-uniform"),
            size: std::mem::size_of::<RunnerUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("runner"),
            layout: &uniform_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            }],
        });
        let others = (0..OTHER_SLOTS)
            .map(|_| {
                let uniform = device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("other-runner-uniform"),
                    size: std::mem::size_of::<RunnerUniform>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("other-runner"),
                    layout: &uniform_layout,
                    entries: &[wgpu::BindGroupEntry {
                        binding: 0,
                        resource: uniform.as_entire_binding(),
                    }],
                });
                OtherSlot {
                    look: crate::outfit::Outfit::default(),
                    dressed: None,
                    uniform,
                    bind,
                    visible: false,
                    lod0: false,
                    shadow_on: false,
                }
            })
            .collect();
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("runner"),
            bind_group_layouts: &[
                Some(frame_layout),
                Some(&empty_layout),
                Some(&uniform_layout),
            ],
            immediate_size: 0,
        });
        // The regular frame group samples the depth atlas. Bind only its
        // uniform while writing the atlas, sharing the single-buffer layout.
        let shadow_frame = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("runner-shadow-frame"),
            layout: &uniform_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: frame_uniform.as_entire_binding(),
            }],
        });
        let shadow_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("runner-shadow"),
            bind_group_layouts: &[
                Some(&uniform_layout),
                Some(&empty_layout),
                Some(&uniform_layout),
            ],
            immediate_size: 0,
        });
        let attributes = [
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
                format: wgpu::VertexFormat::Uint8x4,
                offset: 24,
                shader_location: 2,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x4,
                offset: 28,
                shader_location: 3,
            },
            wgpu::VertexAttribute {
                format: wgpu::VertexFormat::Float32x4,
                offset: 44,
                shader_location: 4,
            },
        ];
        let buffers = [Some(wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<RunnerVertex>() as u64,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &attributes,
        })];
        let make = |label: &str, vs: &str, fs: Option<&str>, blend: bool, write_depth: bool| {
            let targets = [Some(wgpu::ColorTargetState {
                format,
                blend: blend.then_some(wgpu::BlendState::ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })];
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(if fs.is_some() {
                    &layout
                } else {
                    &shadow_layout
                }),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some(vs),
                    compilation_options: Default::default(),
                    buffers: &buffers,
                },
                fragment: fs.map(|entry| wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &targets,
                }),
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth24Plus,
                    depth_write_enabled: Some(write_depth),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: wgpu::StencilState::default(),
                    bias: wgpu::DepthBiasState::default(),
                }),
                multisample: wgpu::MultisampleState::default(),
                multiview_mask: None,
                cache: None,
            })
        };
        let pipeline = make("runner", "vs_runner", Some("fs_runner"), false, true);
        let shadow = make("runner-shadow", "vs_runner_shadow", None, false, true);
        let suspension = make(
            "runner-suspension",
            "vs_suspension",
            Some("fs_suspension"),
            true,
            false,
        );
        Self {
            pipeline,
            shadow,
            shadow_frame,
            shadow_map: crate::shadow::depth_texture(
                device,
                SHADOW_SIDE * (1 + OTHER_SLOTS as u32),
                SHADOW_SIDE,
            ),
            casters: Default::default(),
            suspension,
            empty,
            uniform,
            bind,
            local: None,
            lod0: None,
            lod1: None,
            visible: false,
            shadow_on: false,
            others,
        }
    }

    pub fn loaded(&self) -> bool {
        self.lod0.is_some()
    }

    /// Uploads the two meshes once the asset is parsed.
    pub fn upload(
        &mut self,
        device: &wgpu::Device,
        lod0: (&[RunnerVertex], &[u32]),
        lod1: (&[RunnerVertex], &[u32]),
    ) {
        self.local = None;
        self.lod0 = Some(Self::buffers(device, lod0));
        self.lod1 = Some(Self::buffers(device, lod1));
    }

    pub fn dress(&mut self, device: &wgpu::Device, mesh: &GlbMesh) {
        self.local = Some(Self::buffers(device, (&vertices(mesh), &mesh.indices)));
    }

    pub fn dress_other(
        &mut self,
        device: &wgpu::Device,
        slot: usize,
        wardrobe: &mut crate::outfit::Wardrobe,
        look: Option<crate::outfit::Outfit>,
        joints: &mut [[f32; 16]; MAX_JOINTS],
    ) {
        let other = &mut self.others[slot];
        if let Some(look) = look {
            if let Some(mesh) = wardrobe.for_slot(&mut other.look, look, joints) {
                other.dressed = Some(Self::buffers(device, (&vertices(&mesh), &mesh.indices)));
            }
        } else {
            other.dressed = None;
            other.look = crate::outfit::Outfit::default();
        }
    }

    fn buffers(device: &wgpu::Device, (v, i): (&[RunnerVertex], &[u32])) -> MeshBuffers {
        // The wing builder appends quads [left, right, left, left, right, right].
        // Locate the split once on a wardrobe change, keeping the same buffers.
        let segments = i
            .rchunks_exact(6)
            .take_while(|quad| v[quad[0] as usize].color[3] == -5.)
            .count();
        MeshBuffers {
            vertex: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("runner-vertices"),
                contents: bytemuck::cast_slice(v),
                usage: wgpu::BufferUsages::VERTEX,
            }),
            index: device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("runner-indices"),
                contents: bytemuck::cast_slice(i),
                usage: wgpu::BufferUsages::INDEX,
            }),
            opaque: (i.len() - segments * 6) as u32,
            count: i.len() as u32,
        }
    }

    pub fn write(&mut self, queue: &wgpu::Queue, uniform: &RunnerUniform) {
        self.casters[0] = uniform.shadow_origin();
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(uniform));
    }

    /// This frame's pose of another player in slot `slot` (US-24).
    pub fn write_other(&mut self, queue: &wgpu::Queue, slot: usize, uniform: &RunnerUniform) {
        if let Some(other) = self.others.get(slot) {
            self.casters[slot + 1] = uniform.shadow_origin();
            queue.write_buffer(&other.uniform, 0, bytemuck::bytes_of(uniform));
        }
    }

    /// Use the same active slots for drawing and sampling. A hidden or
    /// distant runner may still have the previous pose in its uniform.
    pub fn shadow_casters(&self) -> ShadowCasters {
        let mut casters = self.casters;
        if !self.visible || !self.shadow_on {
            casters[0][3] = 0.;
        }
        for (caster, other) in casters[1..].iter_mut().zip(&self.others) {
            if !other.visible || !other.lod0 || !other.shadow_on {
                caster[3] = 0.;
            }
        }
        casters
    }

    pub fn draw_shadows(&self, encoder: &mut wgpu::CommandEncoder, casters: &ShadowCasters) {
        let Some(mesh) = &self.lod1 else { return };
        if !casters.iter().any(|c| c[3] > 0.) {
            return;
        }
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("runner sun"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.shadow_map,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            ..Default::default()
        });
        pass.set_pipeline(&self.shadow);
        pass.set_bind_group(0, &self.shadow_frame, &[]);
        pass.set_bind_group(1, &self.empty, &[]);
        pass.set_vertex_buffer(0, mesh.vertex.slice(..));
        pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint32);
        let side = SHADOW_SIDE as f32;
        let binds = std::iter::once(&self.bind).chain(self.others.iter().map(|o| &o.bind));
        for (i, (caster, bind)) in casters.iter().zip(binds).enumerate() {
            if caster[3] > 0. {
                pass.set_viewport(i as f32 * side, 0., side, side, 0., 1.);
                pass.set_bind_group(2, bind, &[]);
                pass.draw_indexed(0..mesh.opaque, 0, 0..1);
            }
        }
    }

    fn draw_mesh<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        bind: &'a wgpu::BindGroup,
        mesh: &'a MeshBuffers,
    ) {
        pass.set_bind_group(2, bind, &[]);
        pass.set_pipeline(&self.pipeline);
        pass.set_vertex_buffer(0, mesh.vertex.slice(..));
        pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint32);
        pass.draw_indexed(0..mesh.opaque, 0, 0..1);
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        let (Some(lod0), Some(lod1)) = (&self.lod0, &self.lod1) else {
            return;
        };
        if !self.visible && !self.others.iter().any(|o| o.visible) {
            return;
        }
        pass.set_bind_group(1, &self.empty, &[]);
        if self.visible {
            self.draw_mesh(pass, &self.bind, self.local.as_ref().unwrap_or(lod0));
        }
        for other in self.others.iter().filter(|o| o.visible) {
            let mesh = other
                .dressed
                .as_ref()
                .unwrap_or(if other.lod0 { lod0 } else { lod1 });
            self.draw_mesh(pass, &other.bind, mesh);
        }
    }

    /// Only in the eye pass, after all opaque runners have written depth.
    pub fn draw_suspensions<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        let mut draw = |bind: &'a wgpu::BindGroup, mesh: &'a Option<MeshBuffers>| {
            if let Some(mesh) = mesh.as_ref().filter(|m| m.opaque < m.count) {
                pass.set_pipeline(&self.suspension);
                pass.set_bind_group(2, bind, &[]);
                pass.set_vertex_buffer(0, mesh.vertex.slice(..));
                pass.set_index_buffer(mesh.index.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(mesh.opaque..mesh.count, 0, 0..1);
            }
        };
        if self.visible {
            draw(&self.bind, &self.local);
        }
        for other in self.others.iter().filter(|o| o.visible) {
            draw(&other.bind, &other.dressed);
        }
    }
}
