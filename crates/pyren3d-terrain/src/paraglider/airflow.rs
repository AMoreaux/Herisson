//! A bounded, deterministic wind field for the game. Both the scenery and
//! flight model query the same columns in world coordinates and scene time.
use super::{sample, Air, Ground};
use serde::{Deserialize, Serialize};
use std::f64::consts::FRAC_PI_4;

#[derive(Clone, Copy, Debug)]
pub enum Surface {
    Grass,
    Rock,
    Forest,
    Water,
    Ice,
}

#[derive(Clone, Copy, Debug)]
pub struct Sun {
    pub azimuth_deg: f64,
    pub elevation_deg: f64,
    /// Fraction of cloud cover.
    pub cloud: f64,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flow {
    pub wind_mps: f64,
    /// Direction the local wind comes from.
    pub wind_dir_deg: f64,
    pub gust_mps: f64,
    /// Total vertical air velocity, positive up, before wing sink.
    pub lift_mps: f64,
    /// Change in thermal lift per metre east and north at canopy height.
    #[serde(default)]
    pub lift_gradient: [f64; 2],
    pub thermal_mps: f64,
    pub ridge_mps: f64,
    /// Turbulence intensity, 0 to 1.
    pub turbulence: f64,
}

/// Centres for circling birds and small cumulus, in east, north, altitude.
#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThermalCue {
    pub bird: [f64; 3],
    pub cloud: [f64; 3],
    pub strength_mps: f64,
}

fn unit(x: f64) -> f64 {
    x.clamp(0., 1.)
}

impl Sun {
    fn heat(self) -> f64 {
        unit((self.elevation_deg - 5.) / 40.) * (1. - 0.9 * unit(self.cloud).powi(2))
    }
}

// Each patch has a potential trigger at a fixed, irregular location. A
// column widens and tilts downwind with height. A slow pulse in the shared
// calendar modulates its strength and displacement as bubbles rise.
const PATCH: f64 = 400.;
struct Column {
    source: [f64; 3],
    drift: [f64; 2],
    depth: f64,
    strength: f64,
}

impl Column {
    fn centre(&self, h: f64) -> [f64; 3] {
        let [x, y, z] = self.source;
        let t = 1. - (-h / 340.).exp();
        [x + self.drift[0] * t, y + self.drift[1] * t, z + h]
    }

    fn lift(&self, [x, y, z]: [f64; 3]) -> f64 {
        let h = z - self.source[2];
        if !(0. ..self.depth).contains(&h) {
            return 0.;
        }
        let [cx, cy, _] = self.centre(h);
        let r = (x - cx).hypot(y - cy) / (75. + 35. * h / self.depth);
        let core = unit(1. - r * r).powi(2);
        let return_flow = 0.14 * unit(1. - ((r - 1.12) / 0.48).powi(2));
        self.strength * (core - return_flow) * unit(h / 45.) * unit((self.depth - h) / 180.)
    }
}

fn columns(
    [x, y, _]: [f64; 3],
    air: Air,
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    range: f64,
    mut visit: impl FnMut(Column),
) {
    let Some(sun) = air.sun else { return };
    if sun.heat() == 0. || air.precipitating || air.storm {
        return;
    }
    let (se, sn) = sun.azimuth_deg.to_radians().sin_cos();
    let (up, horizontal) = sun.elevation_deg.to_radians().sin_cos();
    let (we, wn) = air.wind_dir_deg.to_radians().sin_cos();
    let span = (range / PATCH).ceil() as i32;
    for i in -span..=span {
        for j in -span..=span {
            let a = (x / PATCH).floor() + f64::from(i);
            let b = (y / PATCH).floor() + f64::from(j);
            let seed = a * 53.42 + b * 73.11;
            let sx = (a + 0.5) * PATCH + 87. * seed.sin();
            let sy = (b + 0.5) * PATCH + 87. * (seed * 1.73).cos();
            if (sx - x).hypot(sy - y) > range {
                continue;
            }
            let Ok(base) = sample(terrain, [sx, sy]) else {
                continue;
            };
            let heating = match base.surface {
                Surface::Rock => 5.2,
                Surface::Grass => 4.2,
                Surface::Forest => 1.5,
                Surface::Water | Surface::Ice => continue,
            };
            // Project the slope along the sun's azimuth. A higher ridge
            // between the trigger and the sun casts a simplified shadow.
            let slope = |d: f64| {
                sample(terrain, [sx + se * d, sy + sn * d])
                    .map_or(0., |g| (g.height_m - base.height_m) / d)
            };
            let grade = slope(40.);
            let incidence = (up - horizontal * grade) / grade.hypot(1.);
            if incidence <= 0. || slope(240.) * horizontal >= up {
                continue;
            }
            let pulse = (air.time_s / 70. + seed).sin();
            let strength = heating * sun.heat() * incidence * (0.87 + 0.13 * pulse);
            let drift = air.wind_mps.min(5.) * (31. + 7. * pulse);
            visit(Column {
                source: [sx, sy, base.height_m],
                drift: [-we * drift, -wn * drift],
                depth: 470. + strength * 135.,
                strength,
            });
        }
    }
}

/// Sample periodically for display, independently of collision probes.
pub fn thermal_cues(
    position: [f64; 3],
    air: Air,
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
) -> Vec<ThermalCue> {
    let mut cues = Vec::new();
    columns(position, air, terrain, 900., |column| {
        if column.strength < 1.7 {
            return;
        }
        let bird = column.centre(135.);
        let cloud = column.centre(column.depth);
        if [bird, cloud]
            .into_iter()
            .all(|[x, y, z]| sample(terrain, [x, y]).is_ok_and(|g| g.height_m + 30. < z))
        {
            cues.push(ThermalCue {
                bird,
                cloud,
                strength_mps: column.strength,
            });
        }
    });
    cues
}

/// Estimates local wind from the background weather and two terrain scales.
/// Missing peripheral probes are neutral. Only the flight integrator decides
/// whether the ground under the pilot is valid.
pub fn airflow(
    position @ [x, y, z]: [f64; 3],
    air: Air,
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
) -> Flow {
    let uniform = Flow {
        wind_mps: air.wind_mps,
        wind_dir_deg: air.wind_dir_deg,
        gust_mps: air.gust_mps,
        ..Flow::default()
    };
    let Some(sun) = air.sun else { return uniform };
    let Ok(base) = sample(terrain, [x, y]) else {
        return uniform;
    };
    let agl = (z - base.height_m).max(0.);
    let near = (-agl / 170.).exp();
    let height = |dx: f64, dy: f64| {
        sample(terrain, [x + dx, y + dy]).map_or(0., |g| g.height_m - base.height_m)
    };
    // Sample four diameters around the pilot. The windward pair measures
    // exposure, the perpendicular pair the narrowing of a pass. The lowest
    // axis between two shoulders guides the valley breeze even in crosswind.
    let from = air.wind_dir_deg.to_radians();
    let (we, wn) = from.sin_cos();
    let ring: [(f64, f64); 4] = std::array::from_fn(|i| {
        let (e, n) = (from + FRAC_PI_4 * i as f64).sin_cos();
        (height(180. * e, 180. * n), height(-180. * e, -180. * n))
    });
    let (upwind, downwind) = ring[0];
    let (left, right) = ring[2];
    let pass = unit(left.min(right) / 70.) * unit(-upwind.max(downwind) / 25.) * near;
    let mut breeze = [0., 0.];
    let mut best = 0.;
    for (i, &(a, b)) in ring.iter().enumerate() {
        let (c, d) = ring[(i + 2) % 4];
        let walls = c.min(d) - (a + b).max(0.) * 0.5;
        if walls > best {
            best = walls;
            let (e, n) = (from + FRAC_PI_4 * i as f64).sin_cos();
            let cycle = if sun.elevation_deg < 0. {
                -0.65
            } else {
                1.6 * sun.heat()
            };
            let speed = cycle * near * unit(walls / 65.) * ((a - b) / 40.).clamp(-1., 1.);
            breeze = [e * speed, n * speed];
        }
    }
    let gust = (air.gust_mps - air.wind_mps).max(0.);
    let wave = 0.65 * (air.time_s / 8. + x / 130. + y / 75.).sin()
        + 0.35 * (air.time_s / 3. - y / 41.).cos();
    let channel = 1. + 0.55 * pass;
    let speed = (air.wind_mps + gust * wave).max(0.) * channel;
    let vx = breeze[0] - we * speed;
    let vy = breeze[1] - wn * speed;
    let wind_mps = vx.hypot(vy);
    let wind_dir_deg = if wind_mps > 0.01 {
        (-vx).atan2(-vy).to_degrees().rem_euclid(360.)
    } else {
        air.wind_dir_deg
    };
    let grade = (height(-50. * we, -50. * wn) - height(50. * we, 50. * wn)) / 100.;
    let slope = 0.72 * grade + 0.28 * (downwind - upwind) / 360.;
    let ridge_mps = near * speed * slope.clamp(-0.65, 0.75);
    let lee = near * unit(upwind / 80.) * unit(speed / 5.);
    let mut thermal_mps = 0.;
    let mut lift_gradient = [0.; 2];
    // Maximum drift (190 m) + radius of surrounding descent (176 m).
    columns(position, air, terrain, 370., |column| {
        thermal_mps += column.lift(position);
        let lift = |dx, dy| column.lift([x + dx, y + dy, z + 7.]);
        lift_gradient[0] += (lift(5., 0.) - lift(-5., 0.)) / 10.;
        lift_gradient[1] += (lift(0., 5.) - lift(0., -5.)) / 10.;
    });
    let turbulence = unit(
        0.08 * gust
            + 0.74 * lee
            + 0.16 * pass
            + 0.06 * thermal_mps.abs()
            + if air.storm { 0.8 } else { 0. },
    );
    Flow {
        wind_mps,
        wind_dir_deg,
        gust_mps: (air.gust_mps * channel + breeze[0].hypot(breeze[1])).max(wind_mps),
        lift_mps: (thermal_mps + ridge_mps + turbulence * wave * 1.7).clamp(-6., 6.),
        lift_gradient,
        thermal_mps,
        ridge_mps,
        turbulence,
    }
}
