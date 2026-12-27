//! Bridge decks and dam crests in world metres. The top follows the same
//! centre line as the walker's feet. Everything structural hangs below it.
use super::*;
use pyren3d_terrain::crossings::{Crossing, Kind, Material};

const STEEL: Finish = [69, 84, 89, 4];
const COPING: Finish = [188, 180, 161, 1];
const OXIDE: Finish = [182, 79, 45, 0];

#[derive(Clone, Copy)]
struct Section {
    center: Vec3,
    across: Vec3,
    distance: f32,
}

impl Section {
    fn at(self, offset: f32, height: f32) -> Vec3 {
        self.center + self.across * offset + Vec3::Y * height
    }

    fn frame(self, offset: f32) -> Wing {
        let axis = -self.across.xz().try_normalize().unwrap_or(Vec2::Y).perp();
        Wing {
            axis,
            ..Wing::new(self.at(offset, 0.), 0., [1., 1.], 0., 0.)
        }
    }
}

fn sections(deck: &[Vec3]) -> Vec<Section> {
    let mut line: Vec<Section> = Vec::with_capacity(deck.len());
    for &center in deck {
        let mut section = Section {
            center,
            across: Vec3::ZERO,
            distance: 0.,
        };
        if let Some(last) = line.last_mut() {
            let delta = (center - last.center).xz();
            let length = delta.length();
            if length < 0.01 {
                continue;
            }
            section.distance = last.distance + length;
            section.across = vec3(-delta.y, 0., delta.x) / length;
            // Share the mitre across both spans. Limit its reach on hairpins.
            let bisector = (last.across + section.across)
                .try_normalize()
                .unwrap_or(section.across);
            last.across = bisector / bisector.dot(section.across).max(0.7);
        }
        line.push(section);
    }
    line
}

/// Sweep a rectangular beam between two lateral offsets. In a rising
/// bend each quad can twist. Split along the foot line too, so both sides
/// meet at the exact sampled elevation. UVs follow the whole crossing.
fn beam(
    out: &mut Vec<Vertex>,
    line: &[Section],
    [left, right]: [f32; 2],
    [low, high]: [f32; 2],
    finish: Finish,
) {
    let a = (left, high);
    let b = (right, high);
    let c = (right, low);
    let d = (left, low);
    let profile: &[_] = if left < 0. && right > 0. && high == 0. {
        &[a, (0., high), b, c, d, a]
    } else {
        &[a, b, c, d, a]
    };
    for edge in profile.windows(2) {
        let ((u, h), (v, k)) = (edge[0], edge[1]);
        let uv = |p: Section, x, y| [p.distance, if h == k { x } else { y }];
        for pair in line.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            let points = [a.at(u, h), a.at(v, k), b.at(v, k), b.at(u, h)];
            let coords = [uv(a, u, h), uv(a, v, k), uv(b, v, k), uv(b, u, h)];
            for [i, j, l] in [[0, 1, 2], [0, 2, 3]] {
                let Some(normal) = (points[j] - points[i])
                    .cross(points[l] - points[i])
                    .try_normalize()
                else {
                    continue;
                };
                out.extend([i, j, l].map(|n| Vertex {
                    position: points[n].to_array(),
                    normal: normal.to_array(),
                    uv: coords[n],
                    finish,
                }));
            }
        }
    }
    for (end, sign) in [(line[0], -1.), (line[line.len() - 1], 1.)] {
        let cap = [
            vec3(0., low, left),
            vec3(0., low, right),
            vec3(0., high, right),
            vec3(0., high, left),
        ];
        end.frame(0.).face(out, &cap, Vec3::X * sign, finish);
    }
}

fn section_at(line: &[Section], distance: f32) -> Section {
    let index = line
        .partition_point(|p| p.distance < distance)
        .clamp(1, line.len() - 1);
    let (a, b) = (line[index - 1], line[index]);
    let t = (distance - a.distance) / (b.distance - a.distance);
    Section {
        center: a.center.lerp(b.center, t),
        across: a.across.lerp(b.across, t),
        distance,
    }
}

/// Even spacing regardless of the number of intermediate terrain samples.
fn supports(line: &[Section], spacing: f32) -> impl Iterator<Item = Section> + '_ {
    let start = line[0].distance;
    let length = line[line.len() - 1].distance - start;
    let count = (length / spacing).ceil() as usize;
    (0..=count).map(move |i| section_at(line, start + length * (i as f32 / count as f32)))
}

/// Leave room to turn at a shared landing, including on very short branches.
fn railing(line: &[Section], half: f32, junction: [bool; 2]) -> Vec<Section> {
    let [start, inset] = junction.map(|joint| if joint { half + 0.35 } else { 0. });
    let end = line[line.len() - 1].distance - inset;
    if end - start < 0.5 {
        return Vec::new();
    }
    let mut rail = Vec::with_capacity(line.len());
    rail.push(section_at(line, start));
    rail.extend(
        line.iter()
            .copied()
            .filter(|p| p.distance > start && p.distance < end),
    );
    rail.push(section_at(line, end));
    rail
}

/// Keep the same round end as the walkable footprint where the path
/// leaves the deck at an angle. No railing runs across an approach.
fn abutment(m: &mut Model, end: Section, sign: f32, radius: f32) {
    let frame = end.frame(0.);
    let mut rim = -Vec3::Z * radius;
    for i in 1..=12 {
        let (s, c) = (std::f32::consts::PI * i as f32 / 12.).sin_cos();
        let next = vec3(sign * s, 0., -c) * radius;
        frame.face(&mut m.shell, &[Vec3::ZERO, rim, next], Vec3::Y, COPING);
        let drop = Vec3::Y * 6.;
        frame.face(
            &mut m.shell,
            &[rim, next, next - drop, rim - drop],
            rim + next,
            BASE,
        );
        rim = next;
    }
}

pub fn model(crossing: &Crossing, deck: &[Vec3]) -> Model {
    let line = sections(deck);
    let mut model = Model::new(crossing.width, 0.);
    if line.len() < 2 {
        return model;
    }
    let half = crossing.width * 0.5;
    let finish = match crossing.material {
        Material::Wood => TIMBER,
        Material::Metal => ZINC,
        Material::Stone => STONE,
        Material::Concrete => [151, 151, 144, 1],
    };
    model.span += line[line.len() - 1].distance;
    model.top = deck.iter().map(|p| p.y).fold(f32::NEG_INFINITY, f32::max) + 1.1;
    if !crossing.junction[0] {
        abutment(&mut model, line[0], -1., half);
    }
    if !crossing.junction[1] {
        abutment(&mut model, line[line.len() - 1], 1., half);
    }
    match crossing.kind {
        Kind::Dam => dam(&mut model, &line, half, finish),
        Kind::Bridge => bridge(&mut model, &line, half, finish, crossing.junction),
    }
    model
}

fn dam(m: &mut Model, line: &[Section], half: f32, wall: Finish) {
    // The foundation extends through the terrain. A projecting coping and
    // low kerbs leave room for a separate footbridge over the spillway.
    let width = half - 0.12;
    beam(&mut m.shell, line, [-width, width], [-40., -0.3], wall);
    beam(&mut m.shell, line, [-half, half], [-0.3, 0.], COPING);
    for side in [-1., 1.] {
        let curb = side * (half - 0.1);
        beam(
            &mut m.shell,
            line,
            [curb - 0.1, curb + 0.1],
            [0., 0.17],
            BASE,
        );
        for section in supports(line, 7.5) {
            let w = section.frame(width * side);
            w.slab(
                &mut m.detail,
                vec3(0., -20.55, 0.),
                vec3(0.62, 38.9, 0.66),
                BASE,
            );
            w.slab(
                &mut m.detail,
                vec3(0., -0.92, 0.),
                vec3(0.76, 0.38, 0.76),
                COPING,
            );
        }
    }
}

fn bridge(m: &mut Model, line: &[Section], half: f32, deck: Finish, junction: [bool; 2]) {
    let (posts, rail) = if deck == TIMBER {
        (TRIM, TIMBER)
    } else {
        (STEEL, OXIDE)
    };
    beam(&mut m.shell, line, [-half, half], [-0.22, 0.], deck);
    for p in supports(line, 16.) {
        let w = p.frame(0.);
        w.slab(
            &mut m.shell,
            vec3(0., -8.3, 0.),
            vec3(0.67, 15.4, 1.25 * half),
            BASE,
        );
        w.slab(
            &mut m.shell,
            vec3(0., -0.425, 0.),
            vec3(0.88, 0.46, 1.9 * half),
            STONE,
        );
    }
    let railing = railing(line, half, junction);
    for side in [-1., 1.] {
        let edge = (half - 0.11) * side;
        let joist = edge * 0.8;
        beam(
            &mut m.detail,
            line,
            [joist - 0.085, joist + 0.085],
            [-0.47, -0.22],
            posts,
        );
        if railing.is_empty() {
            continue;
        }
        beam(
            &mut m.shell,
            &railing,
            [edge - 0.05, edge + 0.05],
            [1., 1.09],
            rail,
        );
        beam(
            &mut m.detail,
            &railing,
            [edge - 0.02, edge + 0.02],
            [0.48, 0.53],
            posts,
        );
        for p in supports(&railing, 2.1) {
            let w = p.frame(edge);
            w.slab(
                &mut m.shell,
                vec3(0., 0.49, 0.),
                vec3(0.085, 1.09, 0.085),
                posts,
            );
            w.slab(
                &mut m.detail,
                vec3(0., 0., 0.),
                vec3(0.17, 0.12, 0.17),
                STEEL,
            );
            w.slab(
                &mut m.detail,
                vec3(0., 0.505, -side * 0.044),
                vec3(0.037, 0.037, 0.017),
                ZINC,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::{crossings::Crossings, LocalProjection};

    #[test]
    fn both_sides_meet_at_the_boot_line_on_every_span() {
        let projection = LocalProjection::local_equirectangular(0.615, 42.66);
        let catalogue = Crossings::maladeta(&projection);
        assert!(catalogue.items.iter().any(|c| c.kind == Kind::Dam));
        assert!(catalogue.items.iter().any(|c| c.kind == Kind::Bridge));
        for crossing in &catalogue.items {
            let deck = crossing
                .deck(|p| Some(2000. + p.x * 0.08 - p.y * 0.15))
                .unwrap();
            let m = model(crossing, &deck);
            for group in [&m.shell, &m.detail] {
                assert!(!group.is_empty() && group.len() % 3 == 0);
                for tri in group.chunks_exact(3) {
                    let [a, b, c] = [0, 1, 2].map(|i| Vec3::from(tri[i].position));
                    let normal = Vec3::from(tri[0].normal);
                    assert!(
                        normal.is_normalized() && (b - a).cross(c - a).length() > 0.,
                        "{}",
                        crossing.id
                    );
                    assert!(tri.iter().all(|v| Vec2::from(v.uv).is_finite()));
                }
            }
            for pair in deck.windows(2) {
                let meeting = m
                    .shell
                    .chunks_exact(3)
                    .filter(|tri| {
                        tri[0].normal[1] > 0.
                            && pair
                                .iter()
                                .all(|p| tri.iter().any(|v| v.position == p.to_array()))
                    })
                    .count();
                assert_eq!(meeting, 2, "crossing {} at {:?}", crossing.id, pair);
            }
        }
    }

    #[test]
    fn railings_leave_an_open_passage_and_skip_duplicate_nodes() {
        let deck = [Vec3::ZERO, Vec3::ZERO, Vec3::X * 5., Vec3::X * 8.];
        let line = sections(&deck);
        let mut m = Model::new(8., 0.);
        bridge(&mut m, &line, 1.1, TIMBER, [false; 2]);
        for v in m.shell.iter().chain(&m.detail) {
            assert!(v.position[1] <= 0. || v.position[2].abs() > 0.85);
        }
        let posts: Vec<_> = supports(&line, 2.1).map(|p| p.distance).collect();
        assert_eq!(posts, [0., 2., 4., 6., 8.]);

        let trimmed = railing(&line, 1.1, [true, true]);
        let posts: Vec<_> = supports(&trimmed, 2.1).map(|p| p.distance).collect();
        assert!(posts.into_iter().all(|s| (1.4..6.6).contains(&s)));
        let short = sections(&[Vec3::ZERO, Vec3::X * 1.6]);
        assert!(railing(&short, 1.1, [true, false]).is_empty());
    }
}
