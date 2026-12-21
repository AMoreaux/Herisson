//! The player's camper. Local +X is the nose, +Z the sliding door.
use super::*;

const CHROME: Finish = [192, 204, 207, 14];
const CREAM: Finish = [255, 242, 207, 14];
const AMBER: Finish = [255, 169, 41, 14];
const SHADE: Finish = [147, 50, 23, 14];

pub(super) fn body(out: &mut Vec<Vertex>, w: Wing) {
    // Rounded horizontal sections, with a shorter nose at the windscreen.
    let mut previous = None;
    for (rear, nose, width, y, radius, paint) in [
        (-2.32, 2.32, 0.84, 0.29, 0.20, RUBBER),
        (-2.40, 2.40, 0.94, 0.42, 0.25, SHADE),
        (-2.45, 2.45, 0.97, 0.65, 0.32, POPPY),
        (-2.45, 2.45, 0.97, 1.10, 0.32, POPPY),
        (-2.43, 2.41, 0.95, 1.17, 0.30, POPPY),
        (-2.43, 2.41, 0.95, 1.22, 0.30, CREAM),
        (-2.38, 2.14, 0.88, 1.89, 0.27, CREAM),
        (-2.4, 2.17, 0.92, 1.94, 0.26, CHROME),
        (-2.4, 2.17, 0.92, 1.99, 0.26, CREAM),
        (-2.32, 2.09, 0.85, 2.07, 0.24, CREAM),
        (-2.19, 1.96, 0.74, 2.11, 0.21, CREAM),
    ] {
        let ring = outline((nose - rear) * 0.5, width, radius)
            .map(|p| p + vec3((rear + nose) * 0.5, y, 0.));
        if let Some(lo) = previous {
            w.band(out, &lo, &ring, [paint; 2]);
        } else {
            w.face(out, &ring, -Vec3::Y, RUBBER);
        }
        previous = Some(ring);
    }
    w.face(out, &previous.unwrap(), Vec3::Y, CREAM);

    for sign in [-1., 1.] {
        let side = Vec3::Z * sign;
        w.block(
            out,
            vec3(2.36 * sign, 0.433, 0.),
            vec3(0.35, 0.145, 1.86),
            CREAM,
        );
        w.slab(
            out,
            vec3(2.54 * sign, 0.44, 0.),
            vec3(0.017, 0.06, 1.55),
            RUBBER,
        );
        w.slab(
            out,
            vec3(2.551 * sign, 0.446, 0.),
            vec3(0.012, 0.117, 0.45),
            CHROME,
        );
        // Sliding door runner, handles and rocker trim.
        w.slab(
            out,
            side * 0.974 + vec3(-1.43, 1.015, 0.),
            vec3(1.34, 0.036, 0.03),
            SHADE,
        );
        w.slab(
            out,
            side * 0.97 + vec3(0., 1.126, 0.),
            vec3(4.22, 0.045, 0.022),
            AMBER,
        );
        w.slab(
            out,
            side * 0.96 + vec3(0., 0.46, 0.),
            vec3(2.30, 0.07, 0.05),
            CREAM,
        );
        for x in [-0.73, 0.88] {
            w.slab(
                out,
                side * 0.973 + vec3(x, 0.84, 0.),
                vec3(0.016, 0.62, 0.012),
                SHADE,
            );
            w.slab(
                out,
                side * 0.989 + vec3(x + 0.16, 1.02, 0.),
                vec3(0.19, 0.05, 0.048),
                CHROME,
            );
        }
        for (x, width) in [(-1.46, 1.30), (0.07, 1.47), (1.44, 0.97)] {
            window(
                out,
                w,
                vec3(x, 1.54, 0.) + side * 0.93,
                Vec3::X * width,
                Vec3::Y - side * 0.104,
            );
        }
        // Split windscreen with a narrow ivory centre post.
        window(
            out,
            w,
            vec3(2.302, 1.54, sign * 0.405),
            Vec3::Z * 0.77,
            Vec3::Y - Vec3::X * 0.403,
        );
        w.slab(
            out,
            side * 0.995 + vec3(1.84, 1.23, 0.),
            vec3(0.048, 0.05, 0.25),
            RUBBER,
        );
        w.block(
            out,
            side * 1.082 + vec3(1.84, 1.34, 0.),
            vec3(0.14, 0.26, 0.14),
            RUBBER,
        );
        w.slab(
            out,
            side * 1.08 + vec3(1.765, 1.36, 0.),
            vec3(0.015, 0.18, 0.105),
            CHROME,
        );

        // Painted chevron folds down from the waist to the badge.
        w.face(
            out,
            &[
                vec3(2.458, 0.67, 0.),
                vec3(2.458, 1.1, sign * 0.64),
                vec3(2.458, 1.1, 0.),
            ],
            Vec3::X,
            CREAM,
        );
        w.face(
            out,
            &[
                vec3(2.458, 1.1, 0.),
                vec3(2.458, 1.1, sign * 0.64),
                vec3(2.418, 1.18, sign * 0.64),
                vec3(2.418, 1.18, 0.),
            ],
            Vec3::X,
            CREAM,
        );
        let headlight = vec3(2.46, 0.817, sign * 0.58);
        for (depth, radius, color) in [
            (0., 0.162, RUBBER),
            (0.017, 0.145, CHROME),
            (0.025, 0.115, [255, 249, 221, 14]),
        ] {
            disc(out, w, headlight + Vec3::X * depth, Vec3::X, radius, color);
        }
        w.slab(
            out,
            vec3(2.463, 1.04, sign * 0.564),
            vec3(0.04, 0.075, 0.16),
            AMBER,
        );
        w.block(
            out,
            vec3(-2.446, 0.79, sign * 0.629),
            vec3(0.045, 0.3, 0.119),
            [176, 40, 25, 14],
        );
        for x in [-w.x * 0.65, w.x * 0.65] {
            let center = vec3(x, 0.36, 0.);
            let arch: [Vec3; 9] = std::array::from_fn(|i| {
                let (s, c) = (i as f32 * std::f32::consts::PI / 8.).sin_cos();
                center + side * 0.982 + vec3(c * 0.425, s * 0.425, 0.)
            });
            w.face(out, &arch, side, RUBBER);
            disc(out, w, center + side * 1.067, side, 0.208, CREAM);
            disc(out, w, center + side * 1.076, side, 0.135, GLASS);
            disc(out, w, center + side * 1.083, side, 0.112, CHROME);
        }
        // Roof rails and a tied-down canvas bag above the rear bench.
        for x in [-1.77, -0.43] {
            w.slab(
                out,
                vec3(x, 2.16, sign * 0.7),
                vec3(0.09, 0.18, 0.07),
                RUBBER,
            );
        }
        w.slab(
            out,
            vec3(-1.10, 2.245, sign * 0.7),
            vec3(1.83, 0.057, 0.05),
            CHROME,
        );
        w.slab(
            out,
            vec3(-1.1 + sign * 0.39, 2.38, 0.),
            vec3(0.071, 0.32, 1.08),
            TRIM,
        );
        w.slab(
            out,
            vec3(2.46, 0.572, sign * 0.282),
            vec3(0.024, 0.073, 0.415),
            RUBBER,
        );
    }
    window(
        out,
        w,
        vec3(-2.423, 1.54, 0.),
        Vec3::Z * 1.43,
        Vec3::Y + Vec3::X * 0.075,
    );
    disc(out, w, vec3(2.477, 0.939, 0.), Vec3::X, 0.145, CHROME);
    disc(out, w, vec3(2.485, 0.939, 0.), Vec3::X, 0.121, GLASS);
    w.face(
        out,
        &[
            vec3(2.493, 0.897, -0.088),
            vec3(2.493, 1.023, 0.),
            vec3(2.493, 0.897, 0.088),
        ],
        Vec3::X,
        CREAM,
    );
    for i in 0..7 {
        w.slab(
            out,
            vec3(-1.91 + i as f32 * 0.27, 2.195, 0.),
            vec3(0.19, 0.05, 1.46),
            TIMBER,
        );
    }
    w.block(
        out,
        vec3(-1.1, 2.37, 0.),
        vec3(1.38, 0.32, 1.05),
        [32, 124, 122, 14],
    );
    w.block(out, vec3(0.93, 2.13, 0.), vec3(0.78, 0.065, 0.72), CHROME);
    w.block(out, vec3(0.93, 2.163, 0.), vec3(0.68, 0.036, 0.62), GLASS);
}

fn disc(out: &mut Vec<Vertex>, w: Wing, center: Vec3, axis: Vec3, radius: f32, paint: Finish) {
    let ring: [Vec3; 16] = std::array::from_fn(|i| {
        let (s, c) = (i as f32 * std::f32::consts::TAU / 16.).sin_cos();
        center + (Vec3::Y * c + axis.cross(Vec3::Y) * s) * radius
    });
    w.face(out, &ring, axis, paint);
}

// Rounded glazing with a rubber seal. Fade from dark reflected terrain to sky.
fn window(out: &mut Vec<Vertex>, w: Wing, center: Vec3, across: Vec3, up: Vec3) {
    let normal = across.cross(up).normalize() * across.cross(up).dot(center).signum();
    for (scale, depth, paint) in [(1., 0., RUBBER), (0.91, 0.009, GLASS)] {
        let ring = outline(across.length() * 0.5, 0.288, 0.088)
            .map(|p| center + normal * depth + (across.normalize() * p.x + up * p.z) * scale);
        let start = out.len();
        w.face(out, &ring, normal, paint);
        if paint == GLASS {
            for v in &mut out[start..] {
                let t = ((v.position[1] - center.y + 0.26) / 0.52).clamp(0., 1.);
                v.finish = [
                    (29. + 79. * t) as u8,
                    (51. + 102. * t) as u8,
                    (64. + 111. * t) as u8,
                    14,
                ];
            }
        }
    }
}
