//! A curved rock gallery. Rings are sampled on the same centreline as the
//! animation, with the same seed on both sides of the change of valley.
use super::*;
use crate::parenthese::passage::{Passage, MOUTH};

#[derive(Clone, Copy)]
struct Point {
    p: Vec3,
    uv: [f32; 2],
}

fn face(out: &mut Vec<Vertex>, points: [Point; 4], color: Finish) {
    for [a, b, c] in [[0, 1, 2], [0, 2, 3]] {
        let n = (points[b].p - points[a].p)
            .cross(points[c].p - points[a].p)
            .normalize_or_zero();
        if n == Vec3::ZERO {
            continue;
        }
        for i in [a, b, c] {
            out.push(Vertex {
                position: points[i].p.to_array(),
                normal: n.to_array(),
                uv: points[i].uv,
                finish: color,
            });
        }
    }
}

pub(super) fn model(cave: Passage) -> Model {
    let mut m = Model::new(24., 0.);
    let out = &mut m.shell;
    let seed = cave.gate as f32 * 23.7;
    let noise = |i: f32, j: f32| (seed + i * 31.7 + j * 13.4).sin();
    // x is lateral distance. The floor is flat under the runner and breaks
    // into rubble where it meets the walls. Heights vary between passages.
    let section = [
        (-1.71, 0.12),
        (-1.88, 0.68),
        (-1.70, 1.52),
        (-1.58, 2.4),
        (-1.13, 3.01),
        (-0.55, 3.35),
        (0.26, 3.46),
        (1.04, 3.17),
        (1.52, 2.69),
        (1.82, 1.93),
        (1.72, 1.12),
        (1.88, 0.45),
        (1.6, 0.13),
        (0.96, -0.025),
        (0., -0.025),
        (-0.96, -0.025),
    ];
    let ring = |i: i32, skirt: f32| {
        let s = (f64::from(i) * 0.8).clamp(-MOUTH, MOUTH);
        let (p, a) = cave.pose(s);
        let right = vec3(a.cos() as f32, 0., -a.sin() as f32);
        let axis = vec3(-right.z, 0., right.x);
        let center = vec3(p.x as f32, 0., p.y as f32);
        let mut j = -1.;
        section.map(|(x, y)| {
            j += 1.;
            let f = i as f32;
            let scale = 1. + 0.092 * noise(f, j) + skirt * (1. + 0.14 * noise(f + skirt, j));
            // The mouth follows a sloping fracture. The inner bend keeps its
            // full clearance for the camera, regardless of the entrance.
            let lip = ((f.abs() - 5.) / 3.).clamp(0., 1.);
            let lean = seed.sin() * lip;
            let x = (x * (1. - lip * (0.12 + 0.08 * seed.cos())) + lean * 0.19 * y)
                * scale
                * (1. + skirt * 0.095);
            let y = if j >= 13. {
                y - 1.6 * skirt
            } else {
                let crown = skirt * (0.62 * noise(j, 0.) + 0.35 * noise(j, skirt));
                let plane = (y / 2.8_f32).clamp(0., 1.);
                (y - 1.35) * scale
                    + 1.35
                    + y * 0.07 * seed.cos()
                    + crown
                    + plane * (lean * x * 0.36 - lip * 0.28)
            };
            let z = if skirt > 0. {
                // Tuck the outer rim back into the hillside like a boulder.
                let skew = (x * seed.cos()).clamp(-1., 1.);
                skirt * (1.1 + 0.65 * noise(j, skirt) + 0.22 * skew)
            } else {
                0.19 * noise(j, f + 1.)
            };
            Point {
                p: center + right * x + Vec3::Y * y + axis * z,
                uv: [s as f32, x],
            }
        })
    };
    let join = |out: &mut Vec<Vertex>, a: [Point; 16], b: [Point; 16], i: i32, outer: bool| {
        for j in 0..16 {
            let k = (j + 1) % 16;
            let grain = (noise(i as f32, j as f32) * 14.) as i16;
            let base = if outer {
                [98, 91, 83]
            } else if j >= 12 {
                [98, 87, 82]
            } else {
                [85, 82, 79]
            };
            let [r, g, b1] = base.map(|v| (v + grain) as u8);
            face(
                out,
                [a[j], a[k], b[k], b[j]],
                [
                    r,
                    g,
                    b1,
                    if outer {
                        16
                    } else if cave.seconds < 0. && i > 4 {
                        17
                    } else {
                        15
                    },
                ],
            );
        }
    };
    let mut previous = ring(-8, 0.);
    for i in -7..=8 {
        let next = ring(i, 0.);
        join(out, previous, next, i, false);
        previous = next;
    }
    // A fractured apron wraps the opening. The outside of the entrance
    // falls behind the camera by the time the new valley is in view.
    if cave.seconds < 0. {
        let mut previous = ring(-8, 0.);
        for (i, size) in [0.19, 0.56, 1.2, 2.1, 3.3].into_iter().enumerate() {
            let next = ring(-8, size);
            join(out, previous, next, i as i32, true);
            previous = next;
        }
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::DVec2;
    #[test]
    fn rock_closes_the_sightline_to_the_far_mouth() {
        for gate in 1..crate::parenthese::crossing::COUNT {
            for seconds in [-0.04, 0.] {
                let p = Passage {
                    gate,
                    seconds,
                    anchor: DVec2::ZERO,
                    rotation: 0.,
                };
                let mesh = model(p);
                assert!(mesh
                    .shell
                    .iter()
                    .all(|v| v.position.iter().all(|x| x.is_finite())));
                let point = |q: DVec2| vec3(q.x as f32, 1.55, q.y as f32);
                let eye = point(p.eye());
                let hit = |end: Vec3| {
                    mesh.shell.chunks_exact(3).any(|tri| {
                        let a = Vec3::from_array(tri[0].position);
                        let u = Vec3::from_array(tri[1].position) - a;
                        let v = Vec3::from_array(tri[2].position) - a;
                        let ray = end - eye;
                        let h = ray.cross(v);
                        let det = u.dot(h);
                        if det.abs() < 1e-6 {
                            return false;
                        }
                        let offset = eye - a;
                        let x = offset.dot(h) / det;
                        let q = offset.cross(u);
                        let y = ray.dot(q) / det;
                        let t = v.dot(q) / det;
                        x >= 0. && y >= 0. && x + y <= 1. && (0.0..1.).contains(&t)
                    })
                };
                assert!(!hit(point(p.runner().0)));
                let (exit, a) = p.pose(MOUTH);
                for k in -7..=7 {
                    let ray = exit + DVec2::new(a.cos(), -a.sin()) * (k as f64 * 0.2);
                    assert!(
                        hit(point(ray)),
                        "gate {gate}, seconds {seconds}, lateral {k}"
                    );
                }
            }
        }
    }
}
