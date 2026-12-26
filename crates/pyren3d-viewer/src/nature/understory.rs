//! A metre grid anchored to the map, independent of the grass lattice.
//! Only the foreground needs a mask. Use the actual crown spans already
//! selected for drawing, including the clearings around the player.
use super::{fern, put, Vec3, VegMesh};
use glam::{IVec2, Vec2};

pub struct Shade {
    origin: IVec2,
    side: usize,
    mask: Vec<u8>,
}

impl Shade {
    pub fn from_crowns(
        centre: Vec2,
        radius: i32,
        crowns: impl Iterator<Item = (Vec2, f32)>,
    ) -> Self {
        let origin = centre.floor().as_ivec2() - IVec2::splat(radius);
        let side = (2 * radius + 1) as usize;
        let mut mask = vec![0; side * side];
        for (root, diameter) in crowns {
            if diameter <= 0. {
                continue;
            }
            let p = root - origin.as_vec2() - Vec2::splat(0.5);
            let edge = diameter * 0.5 + 1.5;
            let range = |v: f32| (v - edge).max(0.) as usize..((v + edge + 1.) as usize).min(side);
            for z in range(p.y) {
                for x in range(p.x) {
                    let distance = p.distance(Vec2::new(x as f32, z as f32));
                    let value = ((edge - distance).clamp(0., 2.) * 127.5) as u8;
                    let cell = &mut mask[x + z * side];
                    *cell = (*cell).max(value);
                }
            }
        }
        Self { origin, side, mask }
    }

    pub fn at(&self, x: f32, z: f32) -> f32 {
        let p = Vec2::new(x, z).floor().as_ivec2() - self.origin;
        let (x, z) = (p.x as usize, p.y as usize);
        if x >= self.side || z >= self.side {
            return 0.;
        }
        f32::from(self.mask[x + z * self.side]) / 255.
    }
}

// One mesh shares the retired photographic snow slot. Every plant has a
// fern. Only some carry a stump, tagged by the sign of the packed colour.
pub fn understory() -> VegMesh {
    let mut m = VegMesh::default();
    fern(&mut m);
    for v in &mut m.vertices {
        let p = Vec3::from(v.position) - Vec3::new(-0.22, 0., 0.106);
        v.position = (p * 2.45 + Vec3::new(-0.19, 0., 0.)).into();
    }
    let bark = m.vertices.len();
    let mut face = |a: Vec3, b: Vec3, c: Vec3, color| {
        let start = m.vertices.len() as u16;
        let normal = (b - a).cross(c - a).normalize();
        for p in [a, b, c] {
            put(&mut m, p, normal, color);
        }
        m.indices.extend([start, start + 1, start + 2]);
    };
    let centre = Vec3::new(0.15, 0., 0.035);
    let at = |i: usize| {
        let i = (i % 14) as f32;
        let (s, c) = (std::f32::consts::TAU * i / 14.).sin_cos();
        let outward = Vec3::new(s, 0., c);
        let buttress = (i * 3.1).cos().max(0.);
        let root = centre + outward * (0.201 + 0.183 * buttress) - Vec3::Y * 0.042;
        let knee = centre + outward * (0.145 + 0.055 * buttress) + Vec3::Y * 0.106;
        let rim = centre
            + outward * (0.136 + 0.013 * (i * 2.).sin())
            + Vec3::Y * (0.37 + 0.068 * s + 0.035 * (i * 2.35).cos());
        (root, knee, rim)
    };
    let core = centre + Vec3::Y * 0.333;
    for i in 0..14 {
        let (a, b, c) = at(i);
        let (d, e, f) = at(i + 1);
        let wood = if i % 2 == 0 {
            [93, 67, 45]
        } else {
            [112, 86, 62]
        };
        let moss = if i % 3 == 0 { wood } else { [62, 88, 36] };
        face(a, d, b, moss);
        face(b, d, e, moss);
        face(b, e, c, wood);
        face(c, e, f, wood);
        let inner = c.lerp(core, 0.19);
        let next = f.lerp(core, 0.19);
        face(c, f, inner, wood);
        face(f, next, inner, wood);
        face(
            inner,
            next,
            core,
            if i % 5 == 1 {
                [88, 64, 43]
            } else {
                [166, 128, 88]
            },
        );
    }
    for v in &mut m.vertices[bark..] {
        v.part = -v.part;
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shade_follows_crown_width_and_survives_recentring() {
        let p = Vec2::new(-7.5, 3.5);
        let build = |eye, diameter| {
            Shade::from_crowns(
                eye,
                14,
                [(p, diameter), (Vec2::splat(-200.), 15.), (Vec2::ZERO, 0.)].into_iter(),
            )
        };
        let a = build(Vec2::ZERO, 6.);
        let b = build(p, 6.);
        assert_eq!(a.at(-7.5, 3.5), 1.);
        assert_eq!(a.at(0., 0.), 0.);
        assert_eq!(a.at(-4.5, 3.5), b.at(-4.5, 3.5));
        assert!(a.at(-4.5, 3.5) > build(p, 2.).at(-4.5, 3.5));
        assert_eq!(a.at(-20., 0.), 0.);
    }

    #[test]
    fn stump_and_fronds_have_independent_faces_and_finite_normals() {
        let m = understory();
        assert!(m.vertices.iter().any(|v| v.part > 0.));
        assert!(m.vertices.iter().any(|v| v.part < 0.));
        assert!(m.indices.len() <= 300 * 3);
        for triangle in m.indices.chunks_exact(3) {
            let sign = m.vertices[triangle[0] as usize].part.signum();
            for &i in triangle {
                let v = m.vertices[i as usize];
                assert_eq!(v.part.signum(), sign);
                assert!(Vec3::from(v.normal).is_normalized());
                assert!(Vec3::from(v.position).length() < 0.75);
            }
        }
    }
}
