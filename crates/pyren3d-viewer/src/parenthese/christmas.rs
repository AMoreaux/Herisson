//! A single world-space trajectory drives the camera, team and deliveries.
use super::{ease, Journey, Story, Tale};
use glam::{Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::{parse_refuges, LocalProjection};

#[derive(Clone, Copy)]
pub struct Stop {
    pub time: f64,
    pub site: Vec2,
    pub normal: Vec2,
    pub camp: bool,
}
impl Stop {
    pub fn landing(self) -> Vec2 {
        self.site + self.normal * if self.camp { 4.5 } else { 6. }
    }
}
pub struct Route {
    pub keys: Vec<[f64; 6]>,
    pub stops: [Stop; 4],
}
pub struct Flight {
    pub base: Vec3,
    pub forward: Vec3,
    pub stop: Stop,
    pub local: f32,
    pub airborne: f32,
}

impl Journey {
    pub(super) fn christmas_route(projection: LocalProjection) -> Option<Self> {
        let huts = parse_refuges(include_str!("../../assets/refuges.geojson")).ok()?;
        let hut = |time, id: &str| {
            let r = huts.iter().find(|r| r.id == id)?;
            let (x, z) = projection.to_local(r.lon, r.lat);
            let model = crate::buildings::model(id)?;
            Some(Stop {
                time,
                site: Vec2::new(x as f32, z as f32) + model.doorstep?,
                normal: model.entrance?.1.xz(),
                camp: false,
            })
        };
        let sites = crate::bivouac::sites(&projection);
        let camp = |time, i: usize| Stop {
            time,
            site: sites[i],
            normal: Vec2::Y,
            camp: true,
        };
        let stops = [
            hut(42., "way/220270171")?,
            camp(94., 0),
            hut(162., "way/1190012180")?,
            camp(216., 3),
        ];
        let dem = LocalProjection::local_equirectangular(0.615, 42.66);
        let sky = |time, x, z, alt, bearing| {
            let (lon, lat) = dem.to_wgs84(x, z);
            let (x, z) = projection.to_local(lon, lat);
            [time, x, z, alt, bearing, 0.]
        };
        let mut keys = vec![
            sky(0., 3140., -3880., 3980., -24.),
            sky(14., 2890., -1210., 3240., 4.),
        ];
        for (i, stop) in stops.iter().enumerate() {
            let p = stop.landing();
            let f = stop.normal.perp();
            let a = f.x.atan2(f.y).to_degrees() as f64;
            // Flat tangents at each end of the stationary delivery.
            for (dt, along, lift) in [
                (-16., -28., 12.),
                (-9., 0., 0.),
                (9., 0., 0.),
                (16., 28., 14.),
            ] {
                let q = p + f * along;
                keys.push([stop.time + dt, q.x as f64, q.y as f64, 1600. + lift, a, 0.]);
            }
            match i {
                0 => keys.push(sky(68., 2060., 1540., 2860., -25.)),
                1 => keys.extend([
                    sky(122., 1780., 1320., 3420., -10.),
                    sky(134., 1530., 3030., 3310., 25.),
                ]),
                2 => keys.push(sky(189., 1330., 3930., 3200., -110.)),
                _ => keys.push(sky(240., 1280., 4130., 3230., 44.)),
            }
        }
        let line = keys
            .iter()
            .map(|k| (k[0], glam::DVec2::new(k[1], k[2])))
            .collect();
        let mut journey = Self::with_line(Story::Tale(Tale::Christmas), line);
        journey.christmas = Some(Box::new(Route { keys, stops }));
        Some(journey)
    }
    pub fn sleigh(&self, ground: impl Fn(Vec2) -> f32) -> Flight {
        let t = self.seconds();
        let route = self.christmas.as_ref().unwrap();
        let stop = *route
            .stops
            .iter()
            .min_by(|a, b| (t - a.time).abs().total_cmp(&(t - b.time).abs()))
            .unwrap();
        let local = t - stop.time;
        let s = self.flight_view(Tale::Christmas, t);
        let p = s.point.as_vec2();
        let a = s.bearing.to_radians() as f32;
        // Align the team with travel, easing onto the approach axis before touchdown.
        let delta = self.flight_view(Tale::Christmas, t + 0.65).point
            - self.flight_view(Tale::Christmas, t - 0.65).point;
        let course = delta.x.atan2(delta.y) as f32;
        let turn = course - a;
        let yaw = a + turn.sin().atan2(turn.cos()) * ease(local.abs(), 16., 21.) as f32;
        let forward = Vec3::new(yaw.sin(), 0., yaw.cos());
        let airborne = ease(local.abs(), 9., 16.) as f32;
        let h = ground(p);
        let y = h + airborne * (s.altitude as f32 - h).max(12.);
        Flight {
            base: Vec3::new(p.x, y, p.y),
            forward,
            stop,
            local: local as f32,
            airborne,
        }
    }
}

impl Flight {
    pub fn camera(
        &self,
        ground: impl Fn(Vec2) -> f32,
        aspect: f32,
        reduced: bool,
        framing: [f64; 3],
    ) -> (Vec3, f64, f64, f64) {
        let near = 1. - self.airborne;
        let n = self.stop.normal;
        let side = Vec3::new(n.x, 0., n.y);
        let t = self.local;
        let inspect = if reduced {
            0.
        } else {
            (1. - ease(t.abs() as f64, 2., 8.)) as f32
        };
        let actor = self.base + self.forward * 2.67 + Vec3::Y * 1.15;
        let target = actor.lerp(self.base + self.forward * 1.65 - side * 2.2 + Vec3::Y, near);
        let parcel = self.stop.site + n * 1.2;
        let target = target.lerp(
            Vec3::new(parcel.x, ground(parcel) + 0.85, parcel.y),
            inspect * 0.82,
        );
        let pan = if reduced {
            0.
        } else {
            0.77 * (self.stop.time as f32 * 0.094 + t * 0.094).sin()
        };
        let orbit = -90.
            + pan.to_degrees() * (1. - near)
            + near * (11. + inspect * if aspect < 0.8 { 21. } else { 42. });
        let yaw = self.forward.x.atan2(self.forward.z).to_degrees() + orbit + framing[0] as f32;
        let a = yaw.to_radians();
        let r = (10.8 + near * 1.8 - inspect * 8.0)
            * (0.94 / aspect).clamp(1., 2.8)
            * (framing[2] as f32).exp().clamp(0.45, 3.);
        let offset = -Vec3::new(a.sin(), 0., a.cos()) * r;
        let mut lift = r * (0.1 + near * 0.27 + pan * 0.23);
        for i in 1..=12 {
            let u = i as f32 / 12.;
            lift = lift.max((ground((target + offset * u).xz()) + 0.65 - target.y) / u);
        }
        (
            target + offset + Vec3::Y * lift,
            yaw as f64,
            -lift.atan2(r).to_degrees() as f64,
            54.,
        )
    }
}

#[test]
fn landing_holds_on_the_drawn_slope_and_camera_clears_the_ground() {
    let proj = LocalProjection::local_equirectangular(0.615, 42.66);
    let mut d = Journey::christmas_route(proj).unwrap();
    let ground = |p: Vec2| 2010. + 0.08 * p.x + 0.05 * p.y;
    let sites = crate::bivouac::sites(&proj);
    let stops = d.christmas.as_ref().unwrap().stops;
    assert_eq!(stops[1].site, sites[0]);
    assert_eq!(stops[3].site, sites[3]);
    for stop in stops {
        for dt in [-9., -4., 0., 5., 9.] {
            d.seek(stop.time + dt);
            let f = d.sleigh(ground);
            assert!(f.base.xz().distance(stop.landing()) < 0.001);
            assert_eq!(f.base.y, ground(f.base.xz()));
            assert_eq!(f.airborne, 0.);
            for aspect in [0.46, 1.8] {
                let (eye, yaw, pitch, _) = f.camera(ground, aspect, false, [0.; 3]);
                assert!(eye.y > ground(eye.xz()) && yaw.is_finite() && pitch.is_finite());
            }
        }
        d.seek(stop.time + 16.);
        let f = d.sleigh(ground);
        assert!(f.base.y - ground(f.base.xz()) > 10.);
    }
}

#[test]
fn team_turns_continuously_through_all_four_approaches() {
    let proj = LocalProjection::local_equirectangular(0.615, 42.66);
    let mut d = Journey::christmas_route(proj).unwrap();
    let mut last = d.sleigh(|_| 2000.).forward;
    for frame in 1..=2400 {
        d.seek(frame as f64 / 10.);
        let pose = d.sleigh(|_| 2000.);
        assert!(last.dot(pose.forward) > 0.97, "turn at {}s", d.seconds());
        last = pose.forward;
    }
}
