//! La Renclusa. Local X runs along the five bays of the stone façade.
//! The porch opens towards positive Z, as in tools/renclusa.py.
use super::*;

impl Wing {
    fn furnish(self, m: &mut Model, offset: Vec3, data: &[u8]) {
        for ([a, b, c], finish) in crate::blender::triangles(data) {
            let n = (b - a).cross(c - a).normalize();
            // The same planar projection on both halves of a board.
            let u = if n.y.abs() > 0.95 {
                X
            } else {
                Vec3::Y.cross(n).normalize()
            };
            let v = n.cross(u);
            let normal = self.rotate(n).to_array();
            m.detail.extend([a, b, c].map(|p| Vertex {
                position: (self.center + self.rotate(p + offset)).to_array(),
                normal,
                uv: [p.dot(u), p.dot(v)],
                finish,
            }));
        }
    }
}

pub(super) fn model() -> Model {
    let mut m = Model::new(33., 267.);
    let w = Wing::new(Vec3::ZERO, 61.5, [20., 8.], 6.2, 3.55);
    let main = Wing {
        center: w.rotate(vec3(-8., 0.35, -1.6)),
        ..w
    };
    main.house(&mut m, STONE, SLATE, 0.28, 0.);
    for x in [-8., -4., 0., 4., 8.] {
        for bottom in [1.28, 3.97] {
            if x == 4. && bottom == 1.28 {
                continue; // Porch
            }
            // Keep the paired UV triangles used for the lit rooms at night.
            main.panel(&mut m, Z, x, bottom, [1.10, 1.42], WINDOW);
            main.furnish(
                &mut m,
                vec3(x, bottom, main.z),
                crate::blender::WINDOW_FRAME,
            );
        }
    }
    for y in [1.32, 3.97] {
        main.row(&mut m, -Z, y, 6, [0.98, 1.3], Some(GREEN));
    }
    // Small low roof lights and a stepped stone coping, on both gables.
    for i in 0..6 {
        let x = -7.65 + i as f32 * 2.58;
        let point =
            |dx: f32, z: f32| vec3(x + dx, main.eave + main.rise * (1. - z / main.z) + 0.08, z);
        main.face(
            &mut m.detail,
            &[
                point(-0.4, 2.38),
                point(0.4, 2.38),
                point(0.4, 3.01),
                point(-0.4, 3.01),
            ],
            Vec3::Y,
            WINDOW,
        );
    }
    for end in [-main.x, main.x] {
        for step in 0..8 {
            main.slab(
                &mut m.detail,
                vec3(end, 6.46 + step as f32 * 0.49, 0.),
                vec3(0.38, 0.54, 8.35 - step as f32 * 1.09),
                STONE,
            );
        }
    }
    let gable = Wing {
        x: main.x + 0.19,
        ..main
    };
    gable.panel(&mut m, -X, 0., 6.45, [0.95, 1.27], WINDOW);
    for side in [-1., 1.] {
        gable.panel(&mut m, -X, side * 0.7, 6.45, [0.4, 1.27], GREEN);
    }
    // Four collectors on a rack against the exposed gable.
    for z in [-2.4, -0.8, 0.8, 2.4] {
        main.face(
            &mut m.detail,
            &[
                vec3(-10.22, 6.1, z - 0.77),
                vec3(-10.22, 6.1, z + 0.77),
                vec3(-11.98, 4.52, z + 0.77),
                vec3(-11.98, 4.52, z - 0.77),
            ],
            Vec3::Y,
            SOLAR,
        );
    }
    for z in [-2.91, 2.91] {
        main.slab(
            &mut m.detail,
            vec3(-11.87, 1.78, z),
            vec3(0.12, 5.48, 0.12),
            IRON,
        );
    }
    main.slab(
        &mut m.detail,
        vec3(-11.88, 4.45, 0.),
        vec3(0.2, 0.16, 6.52),
        IRON,
    );
    renclusa_porch(&mut m, w, main);
    renclusa_court(&mut m, w);
    renclusa_annexes(&mut m, w);
    m
}

fn renclusa_porch(m: &mut Model, w: Wing, main: Wing) {
    // A recessed door at the back of a walkable porch. Keep the entrance
    // marker and the GPS destination on the outside edge of its steps.
    let threshold = vec3(-4.15, 0.24, 4.625);
    m.entrance = Some((w.rotate(threshold + vec3(0., 1.31, 0.09)), w.rotate(Z)));
    m.doorstep = Some(w.rotate(threshold + Z * 1.3).xz());
    w.steps(m, Z, threshold);
    w.landing(
        m,
        vec3(-4.15, -0.26, 3.5),
        vec3(2.94, 1., 2.25),
        BASE,
        false,
    );
    // Clear the 6 cm projecting plinth down to the actual porch floor.
    Wing {
        z: main.z + 0.04,
        ..main
    }
    .panel(m, Z, 3.85, -0.11, [1.18, 2.14], [34, 37, 33, 0]);
    for s in [-1., 1.] {
        let wall = Wing::new(
            w.rotate(vec3(-4.15 + s * 1.27, 0., 3.5)),
            61.5,
            [0.42, 2.25],
            2.55,
            0.,
        );
        m.wings.push(wall);
        for (z, length, height) in [(2.51, 0.29, 2.64), (3.46, 1.61, 1.31), (4.445, 0.36, 2.64)] {
            w.slab(
                &mut m.shell,
                vec3(-4.15 + s * 1.27, height / 2., z),
                vec3(0.42, height, length),
                STONE,
            );
        }
        let roof = [
            vec3(-4.15, 3.57, 2.34),
            vec3(-4.15 + s * 1.72, 2.51, 2.34),
            vec3(-4.15 + s * 1.72, 2.51, 4.87),
            vec3(-4.15, 3.57, 4.87),
        ];
        let soffit = roof.map(|p| p - Vec3::Y * 0.11);
        w.face(&mut m.shell, &roof, Vec3::Y, SLATE);
        w.face(&mut m.shell, &soffit, -Vec3::Y, TRIM);
        for (i, outward) in [(1, s * X), (2, Z)] {
            w.face(
                &mut m.shell,
                &[roof[i], roof[i + 1], soffit[i + 1], soffit[i]],
                outward,
                SLATE,
            );
        }
    }
    w.furnish(m, Vec3::ZERO, crate::blender::PORCH);
}

fn renclusa_court(m: &mut Model, w: Wing) {
    // Level stone forecourt between the porch and the return wing.
    w.landing(m, vec3(-6., -3.32, 5.), vec3(15., 6., 5.4), BASE, false);
    // Sample the perimeter and centre, leaving 8 cm below the deck.
    for x in [-13.4, -6., 1.4] {
        for z in [2.4, 5., 7.6] {
            m.clearance_points.push(w.rotate(vec3(x, -0.4, z)));
        }
    }
    w.steps(m, Z, vec3(-4.15, -0.5, 7.7));
    // Continue below the seventh tread when the uphill edge lifts the site.
    w.steps(m, Z, vec3(-4.15, -1.76, 9.87));
    w.furnish(m, vec3(-0.15, -0.32, 2.95), crate::blender::BENCH);
    w.furnish(m, vec3(-8.27, -0.32, 6.25), crate::blender::GARDEN);
}

fn renclusa_annexes(m: &mut Model, w: Wing) {
    let east = Wing::new(
        w.rotate(vec3(8., -0.7, -1.55)),
        61.5,
        [12., 10.2],
        5.65,
        3.3,
    );
    east.house(m, STONE, IRON, 0.24, 0.);
    for side in [X, -Z, Z] {
        east.row(m, side, 3.6, 3, [1.55, 1.12], Some(GREEN));
        east.row(m, side, 1., 3, [1., 1.24], Some(GREEN));
    }
    east.panel(m, X, 0., 5.94, [1.55, 1.12], WINDOW);
    for z in [-1.12, 1.12] {
        east.panel(m, X, z, 5.94, [0.65, 1.12], GREEN);
    }
    let north = Wing::new(
        w.rotate(vec3(5.55, -1.45, 8.7)),
        151.5,
        [10.4, 7.2],
        3.7,
        2.4,
    );
    north.house(m, STONE, SLATE, 0.25, 0.);
    // The solar array occupies the outer end of the return roof.
    for x in [2.28_f32, 4.04] {
        let point = |dx: f32, z: f32| {
            vec3(
                x + dx,
                north.eave + north.rise * (1. - z / north.z) + 0.11,
                z,
            )
        };
        north.face(
            &mut m.detail,
            &[
                point(-0.85, 0.22),
                point(0.85, 0.22),
                point(0.85, 3.21),
                point(-0.85, 3.21),
            ],
            Vec3::Y,
            SOLAR,
        );
    }
    north.row(m, Z, 2.22, 3, [1.53, 1.08], Some(GREEN));
    north.row(m, X, 2.22, 1, [1.53, 1.08], Some(GREEN));
    for z in [-0.95, 0.95] {
        north.panel(m, X, z, -0.32, [1.18, 1.88], TRIM);
    }
    // Extend the paving beneath the long bench along the return wall.
    w.landing(
        m,
        vec3(1.48, -3.325, 7.30),
        vec3(1.12, 6., 7.62),
        BASE,
        false,
    );
    for x in [-3.02, 0.43] {
        north.furnish(m, vec3(x, 1.13, 4.01), crate::blender::BENCH);
    }
    let rear = Wing::new(w.rotate(vec3(-2.4, 1.2, -7.)), 61.5, [9.1, 3.1], 3.2, 1.2);
    rear.house(m, STONE, SLATE, 0.2, 0.);
    rear.row(m, -Z, 1.2, 3, [1.3, 1.3], None);
}
