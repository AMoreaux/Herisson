//! One static vertex buffer per site. Only the terrain height and cutaway
//! change after upload. The distant draw stops before doors and windows.
use super::{aid::Layout, night::CAPACITY, Model, Vertex};
use glam::{Mat4, Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::crossings::{Crossing, Crossings, Kind};
use wgpu::util::DeviceExt;

pub struct Buildings {
    pipeline: wgpu::RenderPipeline,
    glow: wgpu::RenderPipeline,
    lights: wgpu::Buffer,
    light_count: u32,
    pub sites: Vec<Option<Site>>,
    crossings: Vec<Span>,
    pub station: Option<(Layout, Site)>,
    parking: Option<([f32; 3], Site, super::parking::Pavement)>,
    cave: Option<(usize, bool, Site)>,
    pub passage: [f32; 4],
    print: Option<(wgpu::Buffer, u32)>,
    pub shadows: [[f32; 4]; 12],
}

struct Span {
    way: Crossing,
    deck: Vec<Vec3>,
    site: Site,
}

pub struct Site {
    pub model: Model,
    panes: Vec<(Vec3, Vec3)>,
    vertices: wgpu::Buffer,
    placement: wgpu::Buffer,
    last: [f32; 4],
    terrace: u32,
    shell: u32,
    full: u32,
    count: u32,
}

impl Site {
    pub fn new(device: &wgpu::Device, mut model: Model) -> Self {
        let panes = super::night::window_lights(&mut model.detail);
        let mut v = std::mem::take(&mut model.terrace);
        let terrace = v.len() as u32;
        v.append(&mut std::mem::take(&mut model.shell));
        let shell = v.len() as u32;
        v.append(&mut std::mem::take(&mut model.detail));
        let vertices = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("building mesh"),
            contents: bytemuck::cast_slice(&v),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let placement = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("building placement"),
            size: 16,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            model,
            panes,
            vertices,
            placement,
            last: [0.; 4],
            terrace,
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
        let lights = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("night lights"),
            size: ((CAPACITY + super::fireflies::LIMIT + 1 + crate::parenthese::tales::FIELD) * 16)
                as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let glow = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("night lights"),
            layout: Some(layout),
            vertex: wgpu::VertexState {
                module: shader,
                entry_point: Some("vs_glow"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: 16,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &wgpu::vertex_attr_array![0=>Float32x4],
                })],
            },
            fragment: Some(wgpu::FragmentState {
                module: shader,
                entry_point: Some("fs_glow"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: wgpu::TextureFormat::Depth24Plus,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        Self {
            glow,
            lights,
            light_count: 0,
            pipeline,
            sites: Vec::new(),
            crossings: Vec::new(),
            station: None,
            parking: None,
            cave: None,
            passage: [0.; 4],
            print: None,
            shadows: [[0.; 4]; 12],
        }
    }

    // follows the terrain as the local tiles are refined.
    pub fn set_cave(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        shot: Option<(crate::parenthese::passage::Passage, Vec3, Vec3)>,
    ) {
        let Some((cave, base, feet)) = shot else {
            self.cave = None;
            self.passage = [0.; 4];
            return;
        };
        let entering = cave.seconds < 0.;
        if !self
            .cave
            .as_ref()
            .is_some_and(|(g, e, _)| *g == cave.gate && *e == entering)
        {
            self.cave = Some((
                cave.gate,
                entering,
                Site::new(device, super::cave::model(cave)),
            ));
        }
        let site = &mut self.cave.as_mut().unwrap().2;
        let opacity = crate::parenthese::ease(cave.seconds, -7.2, -6.1) as f32;
        let placement = base.extend(opacity).to_array();
        if site.last != placement {
            queue.write_buffer(&site.placement, 0, bytemuck::cast_slice(&placement));
            site.last = placement;
        }
        site.count = site.full;
        self.passage = feet.extend(cave.depth() as f32).to_array();
    }

    pub fn deck_height(&self, p: Vec2) -> Option<f32> {
        self.crossings
            .iter()
            .filter_map(|s| s.way.height(&s.deck, p))
            .reduce(f32::max)
    }

    /// The small set around the camera owns both the GPU buffers and the
    /// profile used by the rigs. Streamed relief can change under the deck.
    pub fn set_crossings(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        eye: Vec3,
        crossings: &Crossings,
        ground: impl Fn(Vec2) -> Option<f32>,
    ) {
        let near = |way: &Crossing| {
            let range = if way.kind == Kind::Dam { 2000. } else { 750. };
            way.center.distance_squared(eye.xz()) <= (range + way.radius).powi(2)
        };
        self.crossings.retain(|span| near(&span.way));
        for way in crossings.items.iter().filter(|w| near(w)) {
            let Some(deck) = way.deck(|p| {
                let h = ground(p)?;
                // A separate footbridge can straddle the dam's spillway.
                if way.kind == Kind::Bridge {
                    return Some(
                        self.crossings
                            .iter()
                            .filter(|s| s.way.kind == Kind::Dam)
                            .filter_map(|s| s.way.height(&s.deck, p))
                            .fold(h, f32::max),
                    );
                }
                Some(h)
            }) else {
                continue;
            };
            let close = way.center.distance(eye.xz()) < 160. + way.radius;
            let make = || {
                let site = Site::new(device, super::crossings::model(way, &deck));
                queue.write_buffer(
                    &site.placement,
                    0,
                    bytemuck::cast_slice(&[0_f32, 0., 0., 1.]),
                );
                site
            };
            let span = if let Some(span) = self.crossings.iter_mut().find(|s| s.way.id == way.id) {
                if span.deck != deck {
                    span.site = make();
                    span.deck = deck;
                }
                span
            } else {
                self.crossings.push(Span {
                    way: way.clone(),
                    site: make(),
                    deck,
                });
                self.crossings.last_mut().unwrap()
            };
            span.site.count = if close {
                span.site.full
            } else {
                span.site.shell
            };
        }
    }

    // Keep the closest aid stop and its print. Gestures use the vertex
    // shader, so only a new stop or a new DEM changes these two meshes.
    pub fn set_parking(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        eye: Vec3,
        ground: impl Fn(glam::Vec2) -> Option<f32>,
    ) {
        use super::parking;
        let origin = parking::origin();
        let delta = glam::vec2(eye.x, eye.z) - origin;
        if delta.length_squared() > 550. * 550. {
            self.parking = None;
            return;
        }
        // The entire lot lies in the same terrain tile. Rebuild only when
        // its displayed resolution changes, without caching a missing DEM.
        let sample = |x, z| ground(origin + glam::vec2(x, z));
        let (Some(a), Some(b), Some(c)) =
            (sample(-86., 27.), sample(-125., 60.), sample(-12., -6.))
        else {
            self.parking = None;
            return;
        };
        let key = [a, b, c];
        if self.parking.as_ref().is_none_or(|(old, _, _)| *old != key) {
            let model = parking::model(|p| ground(origin + p).unwrap_or(a) - a);
            let pavement = parking::Pavement::new(&model, a);
            let site = Site::new(device, model);
            queue.write_buffer(
                &site.placement,
                0,
                bytemuck::cast_slice(&[origin.x, a, origin.y, 1.]),
            );
            self.parking = Some((key, site, pavement));
        }
        if let Some((_, site, _)) = &mut self.parking {
            site.count = if delta.length_squared() < 260. * 260. {
                site.full
            } else {
                site.shell
            };
        }
    }

    pub fn set_station(&mut self, device: &wgpu::Device, layout: Option<Layout>) {
        if self.station.as_ref().map(|(old, _)| old) == layout.as_ref() {
            return;
        }
        self.print = layout.as_ref().map(|a| {
            let cloth = a.print();
            let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("aid station fabric"),
                contents: bytemuck::cast_slice(&cloth),
                usage: wgpu::BufferUsages::VERTEX,
            });
            (buffer, cloth.len() as u32)
        });
        self.station = layout.map(|a| {
            let site = Site::new(device, a.model());
            (a, site)
        });
    }

    // Hide the print with the tent during a camera cutaway or a distant shot.
    pub fn station_print(&self) -> Option<&(wgpu::Buffer, u32)> {
        let (_, site) = self.station.as_ref()?;
        self.print
            .as_ref()
            .filter(|_| site.count == site.full && site.last[3] == 1.)
    }

    pub fn station_shadows(&self) -> [[f32; 4]; 6] {
        self.station
            .as_ref()
            .filter(|(_, s)| s.count > 0 && s.last[3] == 1.)
            .map_or([[0.; 4]; 6], |(a, s)| a.shadows(s.count == s.full))
    }

    pub fn prepare(
        &mut self,
        queue: &wgpu::Queue,
        view: Mat4,
        eye: Vec3,
        runner: Option<Vec3>,
        anchors: &[Vec3],
    ) {
        self.light_count = 0;
        self.shadows.fill([0.; 4]);
        let matrix = view.to_cols_array_2d();
        if let Some((a, site)) = &mut self.station {
            let d = a.center.distance(eye);
            let alpha = site
                .model
                .opacity(eye - a.center, runner.map(|p| p - a.center));
            if site.last[3] != alpha {
                site.last = a.center.extend(alpha).to_array();
                queue.write_buffer(&site.placement, 0, bytemuck::cast_slice(&site.last));
            }
            site.count = if alpha == 0. {
                0
            } else if d < 165. {
                site.full
            } else if d < 310. {
                site.shell
            } else {
                0
            };
        }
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
            let walker = runner.map(|p| p - base);
            let alpha = m.opacity(eye - base, walker);
            let count = if alpha == 0. {
                if !m.on_terrace(walker) {
                    continue;
                }
                site.terrace
            } else if d < 380. {
                site.full
            } else {
                site.shell
            };
            if count == 0 {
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
            let placement = [base.x, base.y, base.z, if alpha == 0. { 1. } else { alpha }];
            if site.last != placement {
                queue.write_buffer(&site.placement, 0, bytemuck::cast_slice(&placement));
                site.last = placement;
            }
            site.count = count;
        }
    }

    pub fn night_lights(&mut self, queue: &wgpu::Queue, eye: Vec3, points: &mut Vec<[f32; 4]>) {
        let insects = points.iter().filter(|p| p[3] > 2.).count();
        for site in self.sites.iter().flatten().filter(|s| s.count > 0) {
            let base = Vec3::from_slice(&site.last);
            let d = eye.distance(base);
            if d < 180. {
                continue;
            }
            let fade = ((d - 180.) / 200.).min(1.) * ((3200. - d) / 1100.).min(1.);
            let mut first = None;
            for &(pane, normal) in &site.panes {
                let pos = base + pane + normal * 0.15;
                if normal.dot(eye - pos) < 0.12 * d || points.len() >= CAPACITY + insects {
                    continue;
                }
                if let Some(other) = first {
                    if pos.distance(other) < 0.006 * d {
                        continue;
                    }
                }
                // Negative intensity selects amber, positive selects cool white.
                points.push(pos.extend(-fade * site.last[3]).to_array());
                if first.is_some() {
                    break;
                }
                first = Some(pos);
            }
        }
        self.light_count = points.len() as u32;
        if !points.is_empty() {
            queue.write_buffer(&self.lights, 0, bytemuck::cast_slice(points));
        }
    }

    pub fn draw_lights(&self, pass: &mut wgpu::RenderPass<'_>) {
        if self.light_count > 0 {
            pass.set_pipeline(&self.glow);
            pass.set_vertex_buffer(0, self.lights.slice(..));
            pass.draw(0..6, 0..self.light_count);
        }
    }

    pub fn pavement(&self) -> Option<&super::parking::Pavement> {
        self.parking.as_ref().map(|(_, _, surface)| surface)
    }

    pub fn draw<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        let station = self.station.iter().map(|(_, site)| site);
        for site in self
            .sites
            .iter()
            .flatten()
            .chain(station)
            .chain(self.crossings.iter().map(|s| &s.site))
            .chain(self.parking.iter().map(|(_, site, _)| site))
            .chain(self.cave.iter().map(|(_, _, s)| s))
            .filter(|s| s.count > 0)
        {
            pass.set_pipeline(&self.pipeline);
            pass.set_vertex_buffer(0, site.vertices.slice(..));
            pass.set_vertex_buffer(1, site.placement.slice(..));
            pass.draw(0..site.count, 0..1);
        }
    }
}
