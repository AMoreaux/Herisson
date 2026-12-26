//! Solo hike & fly. Game parameters for a single wing, not a site assessment
//! or a forecast. Coordinates are east, north, altitude in metres. Bearings
//! increase clockwise from north. The terrain callback must not clamp edges.
use serde::{Deserialize, Serialize};

const PISTE_M: f64 = 20.;
const MISSING: &str = "Terrain indisponible sur la zone de décollage.";
const OBSTACLE: &str = "Cherche un sol dégagé pour la voile et la course d’élan.";
const WEAK: &str = "Élan insuffisant avec ce vent et ta forme actuelle.";
const SHALLOW: &str = "Vise une pente descendante plus marquée.";

#[derive(Clone, Copy, Debug)]
pub struct Ground {
    pub height_m: f64,
    pub clear: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Air {
    pub wind_mps: f64,
    /// Where the wind comes from.
    pub wind_dir_deg: f64,
    pub gust_mps: f64,
    pub precipitating: bool,
    pub storm: bool,
    pub visibility_ok: bool,
    /// Remaining leg capacity, 0 to 1.
    pub fitness: f64,
}

impl Air {
    fn headwind(self, heading_deg: f64) -> Result<f64, &'static str> {
        if self.storm {
            return Err("Orage en cours. Décollage fermé.");
        }
        if self.precipitating {
            return Err("Attends la fin des précipitations.");
        }
        if !self.visibility_ok {
            return Err("Visibilité insuffisante pour décoller.");
        }
        if !(0. ..=6.5).contains(&self.wind_mps) || !(0. ..=9.).contains(&self.gust_mps) {
            return Err("Vent ou rafales trop forts pour gonfler la voile.");
        }
        let (cross, head) = (self.wind_dir_deg - heading_deg).to_radians().sin_cos();
        if self.wind_mps * head < -0.5 {
            return Err("Vent arrière. Cherche un versant face au vent.");
        }
        if self.wind_mps * cross.abs() > 3. {
            return Err("Vent trop traversier. Oriente-toi davantage face au vent.");
        }
        Ok(self.wind_mps * head)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Inflating,
    Running,
    Flying,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Active,
    Aborted(&'static str),
    Landed { hard: bool },
    OutOfBounds,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flight {
    pub position: [f64; 3],
    pub heading_deg: f64,
    pub bank_deg: f64,
    pub airspeed_mps: f64,
    pub groundspeed_mps: f64,
    /// Positive down.
    pub sink_mps: f64,
    pub clearance_m: f64,
    /// Horizontal distance, including the takeoff run.
    pub distance_m: f64,
    pub elapsed_s: f64,
    pub inflation: f64,
    pub phase: Phase,
    grade: f64,
}

// A rough density correction for true airspeed at mountain elevations.
fn speed_scale(altitude_m: f64) -> f64 {
    1. + 0.00005 * altitude_m.clamp(0., 4000.)
}

fn sample(
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    point: [f64; 2],
) -> Result<Ground, &'static str> {
    terrain(point)
        .filter(|g| g.height_m.is_finite())
        .ok_or(MISSING)
}

// Impact alone misses a steep hillside approached along a contour.
// Probe the wing tips and the run-out in both directions at touchdown.
fn landing_clear(
    terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    [x, y, z]: [f64; 3],
    east: f64,
    north: f64,
) -> bool {
    [
        (-east, -north),
        (east, north),
        (north, -east),
        (-north, east),
    ]
    .into_iter()
    .all(|(dx, dy)| {
        sample(terrain, [x + 4. * dx, y + 4. * dy])
            .is_ok_and(|g| g.clear && (g.height_m - z).abs() <= 1.4)
    })
}

impl Flight {
    /// Check the launch strip before inflating. The pilot runs along the
    /// chosen heading. A downwind turn is only possible after liftoff.
    pub fn new(
        [x, y, _]: [f64; 3],
        heading_deg: f64,
        air: Air,
        terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    ) -> Result<Self, &'static str> {
        if ![x, y, heading_deg, air.wind_dir_deg, air.fitness]
            .iter()
            .all(|v| v.is_finite())
        {
            return Err(MISSING);
        }
        let head = air.headwind(heading_deg)?;
        let (east, north) = heading_deg.to_radians().sin_cos();
        let strip = |ahead: f64, side: f64| {
            let g = sample(
                terrain,
                [
                    x + east * ahead + north * side,
                    y + north * ahead - east * side,
                ],
            )?;
            g.clear.then_some(g.height_m).ok_or(OBSTACLE)
        };
        // Room to lay out the wing uphill, then a clear strip under both tips.
        let z = strip(0., 0.)?;
        let mut last = z;
        for i in -1..=5 {
            let ahead = 4. * f64::from(i);
            let centre = strip(ahead, 0.)?;
            for side in [-4.5, 4.5] {
                if (strip(ahead, side)? - centre).abs() > 2. {
                    return Err("Dévers trop marqué. Vise la ligne de pente.");
                }
            }
            if i > 0 {
                if last - centre < 0.35 {
                    return Err(SHALLOW);
                }
                if last - centre > 3. {
                    return Err("Pente trop raide pour prendre ton élan.");
                }
                last = centre;
            }
        }
        let grade = (z - last) / PISTE_M;
        if grade < 0.18 {
            return Err(SHALLOW);
        }
        let flight = Self {
            position: [x, y, z],
            heading_deg: heading_deg.rem_euclid(360.),
            bank_deg: 0.,
            airspeed_mps: 0.,
            groundspeed_mps: 0.,
            sink_mps: 0.,
            clearance_m: 0.,
            distance_m: 0.,
            elapsed_s: 0.,
            inflation: 0.,
            phase: Phase::Inflating,
            grade,
        };
        if flight.max_run_speed(air) + head < flight.lift_speed() {
            return Err(WEAK);
        }
        Ok(flight)
    }

    fn max_run_speed(self, air: Air) -> f64 {
        3.4 + 2.7 * air.fitness.clamp(0., 1.) + 1.5 * self.grade
    }

    fn lift_speed(self) -> f64 {
        6.4 * speed_scale(self.position[2])
    }

    /// Positive turn steers right. Full braking interrupts a launch, or
    /// flares the wing in flight. Discard the flight on any terminal outcome.
    pub fn step(
        &mut self,
        dt_s: f64,
        turn: f64,
        brake: f64,
        air: Air,
        terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    ) -> Outcome {
        if !dt_s.is_finite() || dt_s <= 0. {
            return Outcome::Active;
        }
        let turn = turn.clamp(-1., 1.);
        let brake = brake.clamp(0., 1.);
        // At most 50 ms between ground probes even at a low frame rate.
        let steps = (dt_s * 20.).ceil() as usize;
        let dt = dt_s / steps as f64;
        for _ in 0..steps {
            self.elapsed_s += dt;
            let result = if self.phase == Phase::Flying {
                self.glide(dt, turn, brake, air, terrain)
            } else if brake > 0.7 {
                Outcome::Aborted("Décollage interrompu.")
            } else {
                self.launch(dt, air, terrain)
                    .map_or_else(Outcome::Aborted, |()| Outcome::Active)
            };
            if result != Outcome::Active {
                return result;
            }
        }
        Outcome::Active
    }

    fn launch(
        &mut self,
        dt: f64,
        air: Air,
        terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    ) -> Result<(), &'static str> {
        let head = air.headwind(self.heading_deg)?;
        let max_speed = self.max_run_speed(air);
        if max_speed + head < self.lift_speed() {
            return Err(WEAK);
        }
        if self.phase == Phase::Inflating {
            self.inflation = (self.inflation + dt * (0.32 + head * 0.04)).min(1.);
            if self.inflation >= 1. {
                self.phase = Phase::Running;
            }
            return Ok(());
        }
        let accel = 1.2 + air.fitness.clamp(0., 1.) * 0.6 + self.grade * 1.1;
        self.groundspeed_mps = (self.groundspeed_mps + accel * dt).min(max_speed);
        self.airspeed_mps = (self.groundspeed_mps + head).max(0.);
        let d = self.groundspeed_mps * dt;
        if self.distance_m + d > PISTE_M {
            return Err(WEAK);
        }
        let (east, north) = self.heading_deg.to_radians().sin_cos();
        let [x, y, _] = self.position;
        let point = [x + east * d, y + north * d];
        let ground = sample(terrain, point)?;
        if !ground.clear {
            return Err(OBSTACLE);
        }
        self.position = [point[0], point[1], ground.height_m];
        self.distance_m += d;
        if self.airspeed_mps >= self.lift_speed() && self.groundspeed_mps >= 2.5 {
            self.phase = Phase::Flying;
        }
        Ok(())
    }

    fn glide(
        &mut self,
        dt: f64,
        turn: f64,
        brake: f64,
        air: Air,
        terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    ) -> Outcome {
        let [x, y, z] = self.position;
        let scale = speed_scale(z);
        let target = (10.4 - 4.8 * brake) * scale;
        let decel = (self.airspeed_mps - target) * 0.95;
        self.airspeed_mps -= decel * dt;
        self.bank_deg += (turn * 31. - self.bank_deg) * (1. - (-dt / 0.55).exp());
        let bank = self.bank_deg.to_radians();
        // Coordinated turn: horizontal lift component supplies centripetal acceleration.
        let rate = 9.81 * bank.tan() / self.airspeed_mps;
        self.heading_deg = (self.heading_deg + rate.to_degrees() * dt).rem_euclid(360.);
        let (east, north) = self.heading_deg.to_radians().sin_cos();
        let (from_e, from_n) = air.wind_dir_deg.to_radians().sin_cos();
        let vx = self.airspeed_mps * east - air.wind_mps * from_e;
        let vy = self.airspeed_mps * north - air.wind_mps * from_n;
        self.groundspeed_mps = vx.hypot(vy);
        // Approximate sink polar. A flare trades airspeed for a short reduction
        // in sink. Holding the brakes too long takes the wing below minimum sink.
        let speed = self.airspeed_mps / scale;
        let polar = 1. + 0.04 * (speed - 8.5).powi(2) + 1.5 * (7. - speed).max(0.).powi(2);
        let flare = 0.4 * decel.max(0.);
        let sink = (polar * scale / bank.cos().powf(1.5) - flare).max(0.25);
        // Vertical inertia lets the pilot separate from the slope while the
        // wing accelerates from takeoff speed towards its trim speed.
        self.sink_mps += (sink - self.sink_mps) * (1. - (-dt / 0.6).exp());
        let point = [x + vx * dt, y + vy * dt];
        let Ok(ground) = sample(terrain, point) else {
            return Outcome::OutOfBounds;
        };
        let altitude = z - self.sink_mps * dt;
        let clearance = altitude - ground.height_m;
        self.distance_m += self.groundspeed_mps * dt;
        if clearance <= 0. {
            let impact = (self.clearance_m - clearance) / dt;
            self.clearance_m = 0.;
            self.position = [point[0], point[1], ground.height_m];
            return Outcome::Landed {
                hard: !ground.clear
                    || impact > 2.2
                    || self.groundspeed_mps > 7.5
                    || self.bank_deg.abs() > 15.
                    || !landing_clear(terrain, self.position, east, north),
            };
        }
        self.position = [point[0], point[1], altitude];
        self.clearance_m = clearance;
        Outcome::Active
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const START: [f64; 3] = [0., 0., 2000.];
    const FAIR: Air = Air {
        wind_mps: 2.,
        wind_dir_deg: 0.,
        gust_mps: 3.,
        storm: false,
        precipitating: false,
        visibility_ok: true,
        fitness: 1.,
    };

    // North-facing grass slope opening onto a flat meadow.
    fn valley([_, y]: [f64; 2]) -> Option<Ground> {
        Some(Ground {
            height_m: (2000. - y * 0.3).max(1950.),
            clear: true,
        })
    }

    fn takeoff(air: Air) -> Flight {
        let mut f = Flight::new(START, 0., air, &valley).unwrap();
        for _ in 0..200 {
            assert_eq!(f.step(0.05, 0., 0., air, &valley), Outcome::Active);
            if f.phase == Phase::Flying {
                assert!(f.distance_m > 0. && f.distance_m < PISTE_M);
                return f;
            }
        }
        panic!("no liftoff");
    }

    #[test]
    fn checks_weather_and_direction_before_inflation() {
        for air in [
            Air {
                storm: true,
                ..FAIR
            },
            Air {
                precipitating: true,
                ..FAIR
            },
            Air {
                visibility_ok: false,
                ..FAIR
            },
            Air {
                gust_mps: 10.,
                ..FAIR
            },
            Air {
                wind_dir_deg: 180.,
                ..FAIR
            },
            Air {
                wind_dir_deg: 90.,
                wind_mps: 4.,
                ..FAIR
            },
        ] {
            assert!(Flight::new(START, 0., air, &valley).is_err());
        }
        let east = |[x, y]: [f64; 2]| valley([y, x]);
        let wind = Air {
            wind_dir_deg: 90.,
            ..FAIR
        };
        let mut f = Flight::new(START, 90., wind, &east).unwrap();
        assert_eq!(f.step(8., 0., 0., wind, &east), Outcome::Active);
        assert!(f.position[0] > 15. && f.position[1].abs() < 1e-6);
    }

    #[test]
    fn checks_runway_and_wing_footprint() {
        let test = |terrain: fn([f64; 2]) -> Option<Ground>| {
            Flight::new(START, 0., FAIR, &terrain).unwrap_err()
        };
        assert_eq!(test(|_| None), MISSING);
        assert_eq!(test(|_| valley([0., 0.])), SHALLOW);
        assert_eq!(test(|[x, y]| valley([x, -y])), SHALLOW);
        assert_eq!(
            test(|[x, y]| Some(Ground {
                clear: !(x > 4. && y < 0.),
                ..valley([x, y])?
            })),
            OBSTACLE
        );
        assert_eq!(
            test(|[x, y]| (y < 18.).then(|| valley([x, y])).flatten()),
            MISSING
        );
        assert!(test(|[x, y]| valley([x, y * 3.])).contains("raide"));
    }

    #[test]
    fn wind_and_fatigue_affect_inflation_and_run() {
        let fresh = takeoff(FAIR);
        let head = takeoff(Air {
            wind_mps: 4.,
            gust_mps: 6.,
            ..FAIR
        });
        let tired = takeoff(Air {
            fitness: 0.6,
            ..FAIR
        });
        assert!(head.distance_m < fresh.distance_m && head.elapsed_s < fresh.elapsed_s);
        assert!(tired.distance_m > fresh.distance_m && tired.elapsed_s > fresh.elapsed_s);
        let exhausted = Air {
            fitness: 0.,
            ..FAIR
        };
        assert_eq!(
            Flight::new(START, 0., exhausted, &valley).unwrap_err(),
            WEAK
        );
    }

    #[test]
    fn inflation_then_run_can_be_interrupted() {
        let mut f = Flight::new(START, 0., FAIR, &valley).unwrap();
        assert_eq!(f.step(1., 0., 0., FAIR, &valley), Outcome::Active);
        assert_eq!(f.phase, Phase::Inflating);
        assert_eq!(f.position, START);
        assert!((0.3..0.5).contains(&f.inflation));
        assert_eq!(f.step(2., 0., 0., FAIR, &valley), Outcome::Active);
        assert_eq!(f.phase, Phase::Running);
        assert!(f.position[1] > 0.);
        let mut copy = f;
        assert!(matches!(
            f.step(1., 0., 1., FAIR, &valley),
            Outcome::Aborted(_)
        ));
        let gust = Air {
            gust_mps: 12.,
            ..FAIR
        };
        assert!(matches!(
            copy.step(1., 0., 0., gust, &valley),
            Outcome::Aborted(_)
        ));
    }

    #[test]
    fn airspeed_and_ground_velocity_differ_and_bank_is_progressive() {
        let mut f = takeoff(FAIR);
        assert_eq!(f.step(10., 0., 0., FAIR, &valley), Outcome::Active);
        assert!(f.clearance_m > 10.);
        assert!((f.airspeed_mps - f.groundspeed_mps - FAIR.wind_mps).abs() < 1e-6);
        let west = Air {
            wind_dir_deg: 270.,
            ..FAIR
        };
        assert_eq!(f.step(1., 0., 0., west, &valley), Outcome::Active);
        assert!((f.position[0] - 2.).abs() < 1e-6);
        let straight = f;
        f.step(0.1, 1., 0., FAIR, &valley);
        assert!((0. ..10.).contains(&f.bank_deg));
        f.step(1.9, 1., 0., FAIR, &valley);
        assert!((30. ..60.).contains(&f.heading_deg));
        assert!(f.sink_mps > straight.sink_mps);
    }

    #[test]
    fn timely_flare_softens_touchdown_but_staying_on_brakes_increases_sink() {
        let mut f = takeoff(FAIR);
        for _ in 0..100 {
            assert_eq!(f.step(0.5, 0., 0., FAIR, &valley), Outcome::Active);
            if f.position[2] < 1951.5 {
                break;
            }
        }
        let mut unbraked = f;
        assert_eq!(
            unbraked.step(3., 0., 0., FAIR, &valley),
            Outcome::Landed { hard: true }
        );
        let mut traverse = f;
        assert_eq!(
            traverse.step(3., 0., 1., FAIR, &|[x, y]| Some(Ground {
                height_m: valley([x, y])?.height_m + x * 0.8,
                clear: true,
            })),
            Outcome::Landed { hard: true }
        );
        let mut blocked = f;
        assert_eq!(
            blocked.step(3., 0., 1., FAIR, &|p| Some(Ground {
                clear: false,
                ..valley(p)?
            })),
            Outcome::Landed { hard: true }
        );
        assert_eq!(
            f.step(3., 0., 1., FAIR, &valley),
            Outcome::Landed { hard: false }
        );
        assert_eq!(f.position[2], 1950.);
        assert_eq!(f.clearance_m, 0.);
        let mut slow = takeoff(FAIR);
        slow.step(8., 0., 0., FAIR, &valley);
        slow.step(4., 0., 1., FAIR, &valley);
        assert!(slow.sink_mps > 3.);
    }

    #[test]
    fn unknown_terrain_never_advances_the_position() {
        let mut f = takeoff(FAIR);
        let start = f.position;
        assert_eq!(f.step(1., 0., 0., FAIR, &|_| None), Outcome::OutOfBounds);
        assert_eq!(f.position, start);
    }

    #[test]
    fn save_and_resume_preserve_trajectory() {
        let mut f = takeoff(FAIR);
        f.step(6., 0., 0., FAIR, &valley);
        let mut copy: Flight = serde_json::from_str(&serde_json::to_string(&f).unwrap()).unwrap();
        f.step(1., -0.5, 0.1, FAIR, &valley);
        for _ in 0..20 {
            copy.step(0.05, -0.5, 0.1, FAIR, &valley);
        }
        for (a, b) in f.position.into_iter().zip(copy.position) {
            assert!((a - b).abs() < 1e-6);
        }
    }
}
