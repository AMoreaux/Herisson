//! Short-lived, local scree. Use the same triangles as the climbing contacts.
use glam::{Quat, Vec2, Vec3, Vec3Swizzles};
use pyren3d_terrain::fauna::anatomy::Part;

struct Pebble {
    p: Vec3,
    v: Vec3,
    radius: f32,
    age: f32,
    bounces: u8,
}

#[derive(Default)]
pub struct Scree {
    stones: Vec<Pebble>,
    cooldown: f32,
    pending: Option<(Vec3, f32)>,
    serial: u32,
}

impl Scree {
    pub fn break_hold(&mut self, palm: Vec3, out: Vec3) {
        if self.stones.len() >= 4 {
            return;
        }
        self.pending = Some((palm, 0.84));
        self.stones.push(Pebble {
            p: palm,
            v: out * 1.65 + Vec3::Y * 0.25,
            radius: 0.096,
            age: 0.,
            bounces: 0,
        });
    }

    pub fn release(&mut self, sole: Vec3, normal: Vec3) {
        let downhill = normal.xz();
        if self.cooldown > 0. || downhill.length() < 0.22 || self.stones.len() >= 4 {
            return;
        }
        let seed = (sole.x * 17.3 + sole.z * 31.7).sin();
        self.cooldown = 2.6 + seed;
        let dir = downhill.normalize();
        let launch = dir * (2.4 + downhill.length()) + dir.perp() * seed * 0.8;
        let radius = 0.076 + 0.014 * seed;
        self.stones.push(Pebble {
            p: sole + Vec3::Y * radius,
            v: Vec3::new(launch.x, 1.15 + seed * 0.28, launch.y),
            radius,
            age: 0.,
            bounces: 0,
        });
    }

    pub fn advance(
        &mut self,
        dt: f32,
        here: Vec2,
        ground: impl Fn(Vec2) -> Option<f32>,
        fine: impl Fn(Vec2) -> Option<(f32, Vec3)>,
    ) {
        self.cooldown = (self.cooldown - dt).max(0.);
        self.stones.retain_mut(|s| {
            if s.p.xz().distance_squared(here) > 40. * 40. || dt > 0.5 {
                return false;
            }
            let mut left = dt;
            while left > 0. {
                let h = left.min(1. / 90.);
                left -= h;
                s.age += h;
                if s.age >= 4.5 {
                    return false;
                }
                s.v.y -= 9.81 * h;
                s.p += s.v * h;
                let p = s.p.xz();
                // Land remains authoritative for water, glaciers and unloaded tiles.
                let Some(base) = ground(p) else { return false };
                let contact = fine(p);
                let floor = contact.map_or(base + s.radius, |(y, n)| {
                    // Sphere-to-plane clearance, bounded on near-vertical faces.
                    y + s.radius / n.y.max(0.5)
                });
                if s.p.y > floor {
                    continue;
                }
                s.p.y = floor;
                let n = contact.map_or_else(
                    || {
                        let slope =
                            |d| ground(p - d).unwrap_or(base) - ground(p + d).unwrap_or(base);
                        Vec3::new(slope(Vec2::X * 0.5), 1., slope(Vec2::Y * 0.5)).normalize()
                    },
                    |(_, normal)| normal,
                );
                let speed = -s.v.dot(n);
                if speed <= 0. {
                    continue;
                }
                let strength = (speed * s.radius * 3.).min(1.);
                // The sound scene polls at 10 Hz. Coalesce coincident hits.
                if strength > 0.13 && self.pending.is_none_or(|(_, old)| strength > old) {
                    self.pending = Some((s.p, strength));
                }
                s.bounces += 1;
                if s.bounces >= 6 || speed < 0.65 {
                    return false;
                }
                let tangent = s.v + speed * n;
                s.v = tangent * 0.79 + n * speed * 0.54;
            }
            true
        });
    }

    pub fn impact(&mut self, listener: Vec3, right: Vec3) -> Option<[f32; 4]> {
        let (p, strength) = self.pending.take()?;
        self.serial = self.serial.wrapping_add(1);
        let delta = p - listener;
        Some([
            self.serial as f32,
            delta.length(),
            delta.normalize_or_zero().dot(right),
            strength,
        ])
    }

    pub fn draw(&self, parts: &mut Vec<Part>) {
        for s in &self.stones {
            let r = s.radius * ((4.5 - s.age) * 2.).min(1.);
            let spin = Quat::from_axis_angle(Vec3::Y.cross(s.v).normalize_or_zero(), s.age * 17.);
            parts.push(Part {
                origin: s.p.extend(0.26).to_array(),
                x: (spin * Vec3::X * r).extend(0.34).to_array(),
                y: (spin * Vec3::Y * r * 0.72).extend(0.30).to_array(),
                z: (spin * Vec3::Z * r * 1.25).extend(0.26).to_array(),
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hand_stone_starts_at_the_palm_then_bounces_below() {
        let mut s = Scree::default();
        let palm = Vec3::new(0.3, 1., 0.6);
        s.break_hold(palm, -Vec3::Z);
        assert_eq!(s.stones[0].p, palm);
        assert_eq!(s.impact(palm, Vec3::X).unwrap()[1], 0.);
        assert!(s.impact(palm, Vec3::X).is_none());
        s.advance(0.49, Vec2::ZERO, |_| Some(0.), |_| None);
        assert!(s.impact(palm, Vec3::X).unwrap()[1] > 1.);
    }

    #[test]
    fn impacts_follow_the_slope_once_each_even_after_stopping() {
        for fps in [15, 60] {
            let mut s = Scree::default();
            s.release(Vec3::ZERO, Vec3::Y);
            assert!(s.stones.is_empty());
            for _ in 0..3 {
                s.release(Vec3::ZERO, (Vec3::Y + Vec3::X * 0.6).normalize());
            }
            assert_eq!(s.stones.len(), 1);
            let mut parts = Vec::new();
            s.draw(&mut parts);
            assert_eq!(parts.len(), 1);
            assert!(parts[0].origin[1] > 0.);
            let mut distances = Vec::new();
            for _ in 0..fps * 5 {
                s.advance(1. / fps as f32, Vec2::ZERO, |p| Some(-0.6 * p.x), |_| None);
                if let Some([_, d, pan, _]) = s.impact(Vec3::Y, Vec3::X) {
                    assert!(pan > 0.);
                    distances.push(d);
                    assert!(s.impact(Vec3::Y, Vec3::X).is_none());
                }
            }
            assert!(distances.len() >= 3 && distances.windows(2).all(|d| d[1] > d[0]));
            assert!(s.stones.is_empty());
        }
    }

    #[test]
    fn raised_shelf_deflects_the_rock_and_positions_the_sound() {
        for fps in [15, 60, 120] {
            for side in [-1., 1.] {
                let mut s = Scree::default();
                s.break_hold(Vec3::Y, Vec3::Z);
                s.impact(Vec3::ZERO, Vec3::X).unwrap();
                let n = Vec3::new(0.6 * side, 0.8, 0.);
                for _ in 0..fps {
                    s.advance(
                        1. / fps as f32,
                        Vec2::ZERO,
                        |_| Some(0.),
                        |p| Some((0.3 - 0.75 * side * p.x, n)),
                    );
                    if let Some((at, _)) = s.pending {
                        assert!((at.y - 0.42).abs() < 0.001);
                        assert!(s.stones[0].v.x * side > 0. && s.stones[0].v.dot(n) > 0.);
                        break;
                    }
                }
                assert!(s.impact(Vec3::ZERO, Vec3::X).is_some());
            }
        }
    }

    #[test]
    fn missing_ground_never_creates_a_phantom_hit() {
        let mut s = Scree::default();
        s.release(Vec3::ZERO, (Vec3::X + Vec3::Y).normalize());
        s.advance(0.1, Vec2::ZERO, |_| None, |_| Some((1., Vec3::Y)));
        assert!(s.stones.is_empty() && s.pending.is_none());
    }
}
