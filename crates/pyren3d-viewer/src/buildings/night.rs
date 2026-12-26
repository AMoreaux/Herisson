//! Distant walkers stay on the original trail geometry. Heights come from
//! the rendered terrain each frame, so switching tile detail cannot bury them.
use glam::{Vec2, Vec3, Vec3Swizzles};

pub(super) const CAPACITY: usize = 96;

/// Window glass is shaded procedurally. Store the room brightness in its
/// unused red channel, the same on both triangles, stable across camera moves.
/// Only lit facade windows can contribute a distant glow.
pub(super) fn window_lights(detail: &mut [super::Vertex]) -> Vec<(Vec3, Vec3)> {
    let mut panes = Vec::new();
    let mut brightness = 0;
    for tri in detail
        .chunks_exact_mut(3)
        .filter(|t| t[0].finish == super::WINDOW)
    {
        if tri[1].uv == [1., 0.] {
            let p = (Vec3::from(tri[0].position) + Vec3::from(tri[2].position)) * 0.5;
            let n = Vec3::from(tri[0].normal);
            let seed = (p.dot(Vec3::new(13.71, 5.17, 7.43)).sin() * 137.3)
                .fract()
                .abs();
            let threshold = if n.y.abs() > 0.1 {
                0.8
            } else if p.y > 3. {
                0.56
            } else {
                0.22
            };
            brightness = if seed < threshold {
                0
            } else {
                (130. + 125. * seed) as u8
            };
            if brightness > 0 && n.y.abs() < 0.1 {
                panes.push((p, n));
            }
        }
        for vertex in tri {
            vertex.finish[0] = brightness;
        }
    }
    panes
}

pub struct Party {
    points: Vec<(f32, Vec2)>,
    length: f32,
    phase: f32,
}

impl Party {
    pub fn on_path(id: u64, path: &[[f32; 3]]) -> Option<Self> {
        // A sparse, stable selection independent of the order of the extract.
        let seed = (id as u32).wrapping_mul(2654435761);
        if seed >> 30 != 0 {
            return None;
        }
        let mut points = Vec::new();
        let mut length = 0.;
        let mut prev = Vec3::from(*path.first()?).xz();
        points.push((0., prev));
        for &p in &path[1..] {
            let next = Vec3::from(p).xz();
            let step = prev.distance(next);
            if step > 0.01 {
                length += step;
                points.push((length, next));
                prev = next;
            }
        }
        (length >= 850.).then_some(Self {
            points,
            length,
            phase: seed as f32 / (1u32 << 30) as f32,
        })
    }

    fn position(&self, distance: f32) -> Vec2 {
        let i = self
            .points
            .partition_point(|(s, _)| *s < distance)
            .clamp(1, self.points.len() - 1);
        let (start, a) = self.points[i - 1];
        let (end, b) = self.points[i];
        a.lerp(b, (distance - start) / (end - start))
    }

    pub fn lamps(
        &self,
        time: f32,
        eye: Vec3,
        height: &impl Fn(Vec2) -> Option<f32>,
        out: &mut Vec<[f32; 4]>,
    ) {
        // Keep the last walker on the trail while the leader fades out.
        let lead =
            (self.phase * self.length + time * (0.72 + self.phase * 0.38)) % (self.length + 21.);
        let range = eye.xz().distance(self.position(lead.min(self.length)));
        if !(90.0..2250.).contains(&range) {
            return;
        }
        for offset in [0., 8., 21.] {
            let s = lead - offset;
            if s <= 0. || out.len() >= CAPACITY {
                break;
            }
            if s >= self.length {
                continue;
            }
            let p = self.position(s);
            let Some(y) = height(p) else { continue };
            let edge = (s.min(self.length - s) / 30.).min(1.);
            let fade = ((range - 90.) / 100.).min(1.) * ((2250. - range) / 700.).min(1.);
            let stride = time * 5.2 + offset;
            let point = Vec3::new(p.x, y + 1.65 + 0.055 * stride.sin(), p.y);
            // Gentle turns of the head, never a flashing beacon.
            let intensity = edge * fade * (0.81 + 0.17 * (stride * 0.27).sin());
            out.push(point.extend(intensity).to_array());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rooms_have_consistent_glass_and_some_stay_dark() {
        let mut model = super::super::model("way/220270171").unwrap();
        let lights = window_lights(&mut model.detail);
        assert!(!lights.is_empty());
        let panes: Vec<_> = model.detail.iter().filter(|v| v.finish[3] == 5).collect();
        assert!(panes.iter().any(|v| v.finish[0] == 0));
        for pane in panes.chunks_exact(6) {
            assert!(pane.iter().all(|v| v.finish == pane[0].finish));
        }
    }
    #[test]
    fn all_glazing_keeps_paired_triangles_and_consistent_lighting() {
        let sites =
            pyren3d_terrain::parse_refuges(include_str!("../../assets/refuges.geojson")).unwrap();
        for site in sites {
            let mut building = super::super::model(&site.id).unwrap();
            window_lights(&mut building.detail);
            let glass: Vec<_> = building
                .detail
                .iter()
                .filter(|v| v.finish[3] == 5)
                .collect();
            assert_eq!(glass.len() % 6, 0, "{}", site.name);
            for pane in glass.chunks_exact(6) {
                assert_eq!(pane[0].position, pane[3].position, "{}", site.name);
                assert_eq!(pane[2].position, pane[4].position, "{}", site.name);
                assert!(
                    pane.iter().all(|v| v.finish == pane[0].finish),
                    "{}",
                    site.name
                );
            }
        }
    }

    #[test]
    fn follows_bends_and_resamples_the_ground() {
        let party =
            Party::on_path(0, &[[0.; 3], [0.; 3], [100., 0., 0.], [100., 0., 900.]]).unwrap();
        assert_eq!(party.position(120.), Vec2::new(100., 20.));
        let mut out = vec![];
        party.lamps(200., Vec3::new(450., 0., 0.), &|_| Some(1900.), &mut out);
        assert_eq!(out.len(), 3);
        assert!((out[0][2] - out[1][2] - 8.).abs() < 0.01);
        assert!(out
            .iter()
            .all(|p| p[0] == 100. && (1901.5..1901.8).contains(&p[1])));
    }
    #[test]
    fn no_lights_on_short_paths_nearby_or_over_missing_terrain() {
        assert!(Party::on_path(0, &[[0.; 3]; 2]).is_none());
        let party = Party::on_path(0, &[[0.; 3], [1000., 0., 0.]]).unwrap();
        let mut out = vec![];
        party.lamps(50., Vec3::ZERO, &|_| Some(0.), &mut out);
        party.lamps(500., Vec3::ZERO, &|_| None, &mut out);
        party.lamps(500., Vec3::splat(5000.), &|_| Some(0.), &mut out);
        assert!(out.is_empty());
    }
}
