//! Hike & fly. Game parameters for a single wing, not a site assessment
//! or a forecast. Coordinates are east, north, altitude in metres. Bearings
//! increase clockwise from north. The terrain callback must not clamp edges.
mod airflow;
mod canopy;
pub use airflow::{airflow, thermal_cues, Flow, Sun, Surface, ThermalCue};
pub use canopy::Canopy;
use serde::{Deserialize, Serialize};

const PISTE_M: f64 = 20.;
const FLOW_PERIOD_S: f64 = 0.4;
const MISSING: &str = "Terrain indisponible sur la zone de décollage.";
const OBSTACLE: &str = "Cherche un sol dégagé pour la voile et la course d’élan.";
const WEAK: &str = "Élan insuffisant avec ce vent et ta forme actuelle.";
const SHALLOW: &str = "Vise une pente descendante plus marquée.";

#[derive(Clone, Copy, Debug)]
pub struct Ground {
    pub height_m: f64,
    pub clear: bool,
    pub surface: Surface,
}

#[derive(Clone, Copy, Debug)]
pub struct Air {
    /// Shared scene time, in seconds.
    pub time_s: f64,
    /// Without a solar ephemeris the wind is uniform.
    pub sun: Option<Sun>,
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
    fn headwind(self, heading_deg: f64, flow: Flow) -> Result<f64, &'static str> {
        if self.storm {
            return Err("Orage en cours. Décollage fermé.");
        }
        if self.precipitating {
            return Err("Attends la fin des précipitations.");
        }
        if !self.visibility_ok {
            return Err("Visibilité insuffisante pour décoller.");
        }
        if !(0. ..=6.5).contains(&self.wind_mps)
            || !(0. ..=9.).contains(&self.gust_mps)
            || !(0. ..=6.5).contains(&flow.wind_mps)
            || !(0. ..=9.).contains(&flow.gust_mps)
        {
            return Err("Vent ou rafales trop forts pour gonfler la voile.");
        }
        let (cross, head) = (flow.wind_dir_deg - heading_deg).to_radians().sin_cos();
        if flow.wind_mps * head < -0.5 {
            return Err("Vent arrière. Cherche un versant face au vent.");
        }
        if flow.wind_mps * cross.abs() > 3. {
            return Err("Vent trop traversier. Oriente-toi davantage face au vent.");
        }
        Ok(flow.wind_mps * head)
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
    #[serde(default)]
    pub canopy: Canopy,
    pub phase: Phase,
    pub flow: Flow,
    /// Signed loss of wing area, positive on the pilot's right.
    pub collapse: f64,
    pub stall_risk: f64,
    pub stalled: bool,
    pub reserve: bool,
    pub reserve_inflation: f64,
    /// Closing speed relative to terrain and game injury scale at contact.
    pub impact_mps: f64,
    pub severity: f64,
    flow_until_s: f64,
    rough_s: f64,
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
        if ![x, y, heading_deg, air.wind_dir_deg, air.fitness, air.time_s]
            .iter()
            .all(|v| v.is_finite())
        {
            return Err(MISSING);
        }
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
        let flow = airflow([x, y, z], air, terrain);
        let head = air.headwind(heading_deg, flow)?;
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
            canopy: Canopy::default(),
            phase: Phase::Inflating,
            flow,
            flow_until_s: FLOW_PERIOD_S,
            collapse: 0.,
            rough_s: 0.,
            stall_risk: 0.,
            stalled: false,
            reserve: false,
            reserve_inflation: 0.,
            impact_mps: 0.,
            severity: 0.,
            grade,
        };
        if flight.max_run_speed(air) + head < flight.lift_speed() {
            return Err(WEAK);
        }
        Ok(flight)
    }

    fn max_run_speed(&self, air: Air) -> f64 {
        3.4 + 2.7 * air.fitness.clamp(0., 1.) + 1.5 * self.grade
    }

    fn lift_speed(&self) -> f64 {
        6.4 * speed_scale(self.position[2])
    }

    /// Extraction is irreversible. It takes three seconds for full inflation.
    pub fn deploy_reserve(&mut self) -> Result<(), &'static str> {
        if self.phase != Phase::Flying {
            return Err("Le secours ne peut être ouvert qu’en vol.");
        }
        if self.reserve {
            return Err("Secours déjà déclenché.");
        }
        self.reserve = true;
        self.canopy = Canopy::default();
        self.collapse = 0.;
        self.stall_risk = 0.;
        self.stalled = false;
        Ok(())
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
        // Resolve the fastest rib motion and control transients at 60 Hz
        // or better, including on slow devices and when replaying inputs.
        let steps = (dt_s * 60.).ceil() as usize;
        let dt = dt_s / steps as f64;
        // Keep the frame boundary exact even when dt is a recurring fraction.
        let start = self.elapsed_s;
        for i in 1..=steps {
            self.elapsed_s = start + if i == steps { dt_s } else { i as f64 * dt };
            // Keep collision detection per substep, but amortise the ring
            // of terrain probes over several metres of travel.
            if self.elapsed_s >= self.flow_until_s || air.sun.is_none() {
                let flow = airflow(self.position, air, terrain);
                if self.phase == Phase::Flying && !self.reserve {
                    self.canopy.wind_change(self.heading_deg, self.flow, flow);
                }
                self.flow = flow;
                self.flow_until_s = self.elapsed_s + FLOW_PERIOD_S;
            }
            let result = if self.phase == Phase::Flying {
                self.glide(dt, turn, brake, air, terrain)
            } else if brake > 0.7 {
                Outcome::Aborted("Décollage interrompu.")
            } else {
                self.launch(dt, turn, brake, air, terrain)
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
        turn: f64,
        brake: f64,
        air: Air,
        terrain: &impl Fn([f64; 2]) -> Option<Ground>,
    ) -> Result<(), &'static str> {
        let head = air.headwind(self.heading_deg, self.flow)?;
        let max_speed = self.max_run_speed(air);
        if max_speed + head < self.lift_speed() {
            return Err(WEAK);
        }
        let loads = self.load_canopy(dt, turn, brake, air.time_s);
        if self.canopy.rise < 1. {
            self.canopy.raise(dt, head, self.grade);
        } else {
            self.canopy.swing(dt, self.airspeed_mps, 0.);
        }
        if self.phase == Phase::Inflating {
            self.inflation = (self.canopy.pressure / 0.96).min(1.);
            if self.inflation >= 1. && self.canopy.rise >= 1. {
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
        if self.airspeed_mps * loads.lift_fraction.clamp(0., 1.).sqrt() >= self.lift_speed()
            && self.groundspeed_mps >= 2.5
        {
            self.phase = Phase::Flying;
        }
        Ok(())
    }

    fn disturbances(&mut self, dt: f64, turn: f64, brake: f64) {
        if self.reserve {
            self.reserve_inflation = (self.reserve_inflation + dt / 3.).min(1.);
            return;
        }
        // A brief flare remains available. A deep stall needs a sustained
        // release, so oscillating around the threshold cannot reset it.
        if self.stalled {
            if brake < 0.35 {
                self.stall_risk = (self.stall_risk - dt / 1.2).max(0.);
                self.stalled = self.stall_risk > 0.;
            } else {
                self.stall_risk = 1.;
            }
            return;
        }
        let pull = self.canopy.left_brake.min(self.canopy.right_brake);
        let overload = ((pull - 0.78) / 0.22).clamp(-2., 1.);
        self.stall_risk = (self.stall_risk + dt * overload / 2.4).clamp(0., 1.);
        if self.stall_risk >= 1. {
            self.stalled = true;
            self.collapse = 0.;
            return;
        }
        if self.collapse != 0. {
            let side = self.collapse.signum();
            let counter = -side * turn;
            let recovery = 0.10 + 0.22 * counter.max(0.) + 0.06 * counter.min(0.);
            self.collapse = side * (self.collapse.abs() - dt * recovery).max(0.);
            return;
        }
        // Require sustained exposure and allow time for the wing to settle
        // after reopening. No random draw tied to frame rate.
        let rough = self.flow.turbulence;
        if self.rough_s < 0. {
            self.rough_s = (self.rough_s + dt).min(0.);
        } else if rough < 0.65 {
            self.rough_s = (self.rough_s - 2. * dt).max(0.);
        } else {
            self.rough_s += dt * (rough - 0.55) * 2.5;
            if self.rough_s >= 1. {
                let side = if self.canopy.right_pressure <= self.canopy.left_pressure {
                    1.
                } else {
                    -1.
                };
                self.collapse = side * (0.25 + 0.4 * rough);
                self.rough_s = -4.;
            }
        }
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
        self.disturbances(dt, turn, brake);
        let loads = if self.reserve {
            canopy::Loads::default()
        } else {
            self.load_canopy(dt, turn, brake, air.time_s)
        };
        let (target, roll) = if self.reserve {
            (0., 0.)
        } else if self.stalled {
            // Releasing the controls lets the wing accelerate before it
            // resumes normal gliding. Do not extrapolate its polar to zero.
            (if brake < 0.35 { 8.5 } else { 2.5 }, 0.)
        } else {
            ((canopy::TRIM - loads.speed_loss).max(3.), loads.roll)
        };
        let target = target * scale;
        let mut decel = (self.airspeed_mps - target) * 0.95;
        if !self.reserve {
            self.canopy.swing(dt, self.airspeed_mps, -decel);
            decel -= 1.9 * self.canopy.surge.sin();
        }
        self.airspeed_mps -= decel * dt;
        // The wing keeps rolling as the brake lines unload. Integrate
        // angular velocity before the angle so an input cannot snap it back.
        let w = 2.7;
        let rate = &mut self.canopy.roll_rate;
        *rate += dt * (w * w * (roll - self.bank_deg) - 1.58 * w * *rate);
        self.bank_deg += dt * *rate;
        let bank = self.bank_deg.to_radians();
        // Coordinated turn: horizontal lift component supplies centripetal acceleration.
        if !self.reserve && !self.stalled {
            let rate = 9.81 * bank.tan() / self.airspeed_mps.max(4.);
            self.heading_deg = (self.heading_deg + rate.to_degrees() * dt).rem_euclid(360.);
        }
        let (east, north) = self.heading_deg.to_radians().sin_cos();
        let (from_e, from_n) = self.flow.wind_dir_deg.to_radians().sin_cos();
        let vx = self.airspeed_mps * east - self.flow.wind_mps * from_e;
        let vy = self.airspeed_mps * north - self.flow.wind_mps * from_n;
        self.groundspeed_mps = vx.hypot(vy);
        // Approximate sink polar. A flare trades airspeed for a short reduction
        // in sink. Holding the brakes too long takes the wing below minimum sink.
        let sink = if self.reserve {
            // Line stretch precedes the progressive braking of the canopy.
            let drag = ((self.reserve_inflation - 0.25) / 0.75).max(0.);
            (9.5 - 5.2 * drag) * scale
        } else if self.stalled {
            // The canopy takes time to empty even after separation.
            (1. + 9. * (1. - loads.lift_fraction).max(0.)) * scale
        } else {
            let speed = self.airspeed_mps / scale;
            let polar = 1. + 0.04 * (speed - 8.5).powi(2) + 1.5 * (7. - speed).max(0.).powi(2);
            let flare = 0.4 * decel.max(0.) - self.canopy.pilot_sink();
            (polar * scale / bank.cos().powf(1.5) - flare).max(0.25) + loads.sink
        } - self.flow.lift_mps;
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
            self.impact_mps = (self.clearance_m - clearance) / dt;
            self.clearance_m = 0.;
            self.position = [point[0], point[1], ground.height_m];
            let obstacle = !ground.clear || !landing_clear(terrain, self.position, east, north);
            let hard = obstacle
                || self.impact_mps > 2.2
                || self.groundspeed_mps > 7.5
                || self.bank_deg.abs() > 15.
                || self.reserve
                || self.stalled
                || self.collapse.abs() > 0.15;
            if hard {
                let vertical = (self.impact_mps - 2.2).max(0.) * 0.105;
                let horizontal = (self.groundspeed_mps - 7.5).max(0.) * 0.07;
                let tilt = (self.bank_deg.abs() - 15.).max(0.) * 0.006;
                self.severity =
                    (0.1 + vertical.hypot(horizontal) + tilt + if obstacle { 0.16 } else { 0. })
                        .min(1.);
            }
            return Outcome::Landed { hard };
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
        time_s: 0.,
        sun: None,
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
            surface: Surface::Grass,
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
                surface: Surface::Grass,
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
        f.step(0.15, 0.8, 0.2, FAIR, &valley);
        let mut copy: Flight = serde_json::from_str(&serde_json::to_string(&f).unwrap()).unwrap();
        f.step(1., -0.5, 0.1, FAIR, &valley);
        for _ in 0..20 {
            copy.step(0.05, -0.5, 0.1, FAIR, &valley);
        }
        assert_eq!(f.canopy.shape(), copy.canopy.shape());
        for (a, b) in f.position.into_iter().zip(copy.position) {
            assert!((a - b).abs() < 1e-6);
        }
    }

    fn meadow(_: [f64; 2]) -> Option<Ground> {
        valley([0., 500.])
    }

    fn airborne(clearance_m: f64) -> Flight {
        let mut f = takeoff(FAIR);
        f.position = [0., 0., 1950. + clearance_m];
        f.clearance_m = clearance_m;
        f.airspeed_mps = 10.4 * speed_scale(f.position[2]);
        f.sink_mps = 1.2;
        f.flow_until_s = 0.;
        f
    }

    const SUNNY: Air = Air {
        wind_mps: 0.,
        gust_mps: 0.,
        sun: Some(Sun {
            azimuth_deg: 180.,
            elevation_deg: 70.,
            cloud: 0.,
        }),
        ..FAIR
    };

    #[test]
    fn filling_starts_in_the_middle_and_crosswind_swaps_the_leading_tip() {
        let start = |wind_dir_deg| {
            let air = Air {
                wind_dir_deg,
                wind_mps: 3.,
                ..FAIR
            };
            let mut f = Flight::new(START, 0., air, &valley).unwrap();
            assert_eq!(f.canopy.shape(), [[0.; 4]; 44]);
            f.step(1., 0., 0., air, &valley);
            assert_eq!(f.phase, Phase::Inflating);
            assert!(f.canopy.pressure > 0.3 && f.canopy.pressure < 0.6);
            f.canopy.shape()
        };
        let right = start(40.);
        let left = start(320.);
        assert!(right[21][0] > right[0][0] && right[0][0] > right[43][0]);
        for (r, l) in right.into_iter().zip(left.into_iter().rev()) {
            assert_eq!(r, l);
        }
    }

    #[test]
    fn each_brake_bends_its_trailing_edge_and_release_is_progressive() {
        let mut straight = airborne(180.);
        straight.step(1., 0., 0., FAIR, &meadow);
        let mut right = straight;
        let mut left = straight;
        right.step(0.7, 1., 0., FAIR, &meadow);
        left.step(0.7, -1., 0., FAIR, &meadow);
        let ribs = right.canopy.shape();
        assert!(ribs[10][2] > 0.25 && ribs[33][2] == 0.);
        assert!(ribs[10][1] < ribs[33][1] && ribs[10][3] > ribs[33][3]);
        assert!(right.canopy.right_pressure < right.canopy.left_pressure);
        assert!(right.bank_deg > 10. && (right.bank_deg + left.bank_deg).abs() < 1e-6);
        for (r, l) in ribs.into_iter().zip(left.canopy.shape().into_iter().rev()) {
            assert_eq!(r, l);
        }
        right.step(0.05, 0., 0., FAIR, &meadow);
        assert!((0.1..0.25).contains(&right.canopy.shape()[10][2]));
        right.step(1., 0., 0., FAIR, &meadow);
        assert!(right.canopy.shape()[10][2] < 0.001);
        let mut flare = straight;
        flare.step(1., 1., 1., FAIR, &meadow);
        straight.step(1., 0., 0., FAIR, &meadow);
        assert_eq!(flare.canopy.left_brake, flare.canopy.right_brake);
        assert!(flare.bank_deg.abs() < 1e-6 && flare.airspeed_mps < straight.airspeed_mps - 2.);
    }

    #[test]
    fn the_same_air_and_controls_give_different_flight_with_a_soft_tip() {
        let mut intact = airborne(180.);
        intact.step(2., 0., 0., FAIR, &meadow);
        let mut closing = intact;
        closing.collapse = 0.6;
        closing.step(0.5, 0., 0., FAIR, &meadow);
        assert!(closing.canopy.shape()[0][0] < 0.15 && closing.canopy.shape()[43][0] > 0.9);
        // Keep the entire pilot state, launch, weather and controls identical.
        // Transfer only the deformed canopy, without a scripted closure.
        let mut soft = Flight {
            canopy: closing.canopy,
            ..intact
        };
        for f in [&mut intact, &mut soft] {
            f.step(0.25, 0., 0., FAIR, &meadow);
            assert_eq!(f.collapse, 0.);
        }
        assert!(soft.airspeed_mps < intact.airspeed_mps);
        assert!(soft.sink_mps > intact.sink_mps);
        assert!(soft.bank_deg > 2. && soft.heading_deg > 0.1);
        assert!(soft.position[0] > intact.position[0]);
        soft.step(2., 0., 0., FAIR, &meadow);
        assert!(soft.canopy.right_pressure > 0.99);
    }

    #[test]
    fn headwind_drop_softens_the_wing_until_airspeed_recovers() {
        let mut f = airborne(180.);
        let breeze = Air {
            wind_mps: 5.,
            gust_mps: 5.,
            ..FAIR
        };
        f.step(4., 0., 0., breeze, &meadow);
        let mut steady = f;
        let calm = Air {
            wind_mps: 0.,
            gust_mps: 0.,
            ..FAIR
        };
        steady.step(0.2, 0., 0., breeze, &meadow);
        f.step(0.2, 0., 0., calm, &meadow);
        assert!(f.canopy.pressure < steady.canopy.pressure - 0.05);
        assert!(f.canopy.shape()[21][1] < steady.canopy.shape()[21][1] - 0.1);
        assert!(f.airspeed_mps < steady.airspeed_mps);
        for (flight, air) in [(&mut f, calm), (&mut steady, breeze)] {
            flight.step(9., 0., 0., air, &meadow);
            assert!(flight.canopy.pressure > 0.999);
        }
        assert!((f.airspeed_mps - steady.airspeed_mps).abs() < 0.01);
        assert!((f.groundspeed_mps - steady.groundspeed_mps - 5.).abs() < 0.01);
    }

    #[test]
    fn thermal_lift_changes_across_the_span_without_extra_probes() {
        let [x, y, z] = thermal_cues(START, SUNNY, &meadow)[0].bird;
        let west = airflow([x - 25., y, z], SUNNY, &meadow);
        let east = airflow([x + 25., y, z], SUNNY, &meadow);
        assert!(west.lift_gradient[0] > 0.01 && east.lift_gradient[0] < -0.01);
        let mut f = airborne(135.);
        f.flow = Flow {
            lift_gradient: west.lift_gradient,
            ..Flow::default()
        };
        for _ in 0..10 {
            f.load_canopy(0.05, 0., 0., 0.);
        }
        let ribs = f.canopy.shape();
        assert!(ribs[0][1] > ribs[43][1] + 0.01);
    }

    #[test]
    fn filling_precedes_rotation_and_the_sail_passes_overhead_before_settling() {
        let mut f = Flight::new(START, 0., FAIR, &valley).unwrap();
        f.step(0.5, 0., 0., FAIR, &valley);
        assert!(f.canopy.pressure > 0.15 && f.canopy.rise < 0.05);
        f.step(0.75, 0., 0., FAIR, &valley);
        assert!((0.3..0.6).contains(&f.canopy.rise));
        f.step(1.75, 0., 0., FAIR, &valley);
        assert_eq!(f.phase, Phase::Running);
        assert_eq!(f.canopy.rise, 1.);
        assert!((0.1..0.3).contains(&f.canopy.surge));
        let overshoot = f.canopy.surge;
        f.step(1., 0., 0., FAIR, &valley);
        assert!(f.canopy.surge < overshoot * 0.7);
    }

    #[test]
    fn bank_peaks_after_release_and_the_harness_swings_back_under_the_wing() {
        let mut neutral = airborne(200.);
        neutral.step(6., 0., 0., FAIR, &meadow);
        let mut turn = neutral;
        turn.step(0.5, 1., 0., FAIR, &meadow);
        let release = turn.bank_deg;
        assert!(turn.canopy.roll_rate > 20.);
        turn.step(0.3, 0., 0., FAIR, &meadow);
        assert!(turn.canopy.right_brake < 0.05 && turn.bank_deg > release + 4.);
        turn.step(2.2, 0., 0., FAIR, &meadow);
        assert!(turn.bank_deg.abs() < 0.5);

        let mut braking = neutral;
        braking.step(1., 0., 0.9, FAIR, &meadow);
        let aft = braking.canopy.surge;
        assert!(aft < -0.07);
        braking.step(0.25, 0., 0., FAIR, &meadow);
        assert!(braking.canopy.surge < aft);
        braking.step(1.75, 0., 0., FAIR, &meadow);
        assert!(braking.canopy.surge > 0.05);
        braking.step(3., 0., 0., FAIR, &meadow);
        assert!(braking.canopy.surge.abs() < 0.02);
    }

    #[test]
    fn angular_response_is_consistent_across_frame_rates() {
        let trial = |fps: u32| {
            let dt = 1. / f64::from(fps);
            let mut f = Flight::new(START, 0., FAIR, &valley).unwrap();
            let mut peak = 0_f64;
            for _ in 0..4 * fps {
                f.step(dt, 0., 0., FAIR, &valley);
                peak = peak.max(f.canopy.surge);
            }
            let mut f = airborne(200.);
            let mut bank = 0_f64;
            let mut swing = 0_f64;
            for i in 0..6 * fps {
                let turn = f64::from(i < fps / 2);
                let brake = f64::from((2 * fps..3 * fps).contains(&i)) * 0.9;
                f.step(dt, turn, brake, FAIR, &meadow);
                bank = bank.max(f.bank_deg);
                swing = swing.min(f.canopy.surge);
            }
            [peak.to_degrees(), bank, swing.to_degrees(), f.heading_deg]
        };
        let reference = trial(120);
        for fps in [20, 30, 60] {
            for (a, b) in trial(fps).into_iter().zip(reference) {
                assert!((a - b).abs() < 0.5, "{fps} Hz: {a} vs {b}");
            }
        }
    }

    #[test]
    fn thermal_strength_depends_on_sun_exposure_and_ground_cover() {
        let east = Sun {
            azimuth_deg: 90.,
            elevation_deg: 45.,
            cloud: 0.,
        };
        let morning = Air {
            sun: Some(east),
            ..SUNNY
        };
        let point = thermal_cues(START, morning, &meadow)[0].bird;
        let lift = |surface, grade, air| {
            airflow(point, air, &|[x, _]| {
                Some(Ground {
                    height_m: 1950. + grade * (x - point[0]),
                    clear: true,
                    surface,
                })
            })
            .thermal_mps
        };
        let rock = lift(Surface::Rock, -0.5, morning);
        let grass = lift(Surface::Grass, -0.5, morning);
        let forest = lift(Surface::Forest, -0.5, morning);
        assert!(rock > grass && grass > forest && forest > 0.);
        assert_eq!(lift(Surface::Water, -0.5, morning), 0.);
        assert_eq!(lift(Surface::Ice, -0.5, morning), 0.);
        assert!(lift(Surface::Grass, 0.5, morning) < grass * 0.5);
        for sun in [
            Sun { cloud: 1., ..east },
            Sun {
                elevation_deg: -10.,
                ..east
            },
        ] {
            let air = Air {
                sun: Some(sun),
                ..morning
            };
            assert!(lift(Surface::Rock, -0.5, air) < rock * 0.2);
            assert!(thermal_cues(START, air, &meadow).is_empty());
        }
        let wet = Air {
            precipitating: true,
            ..morning
        };
        assert_eq!(lift(Surface::Rock, -0.5, wet), 0.);
    }

    #[test]
    fn cues_share_a_drifting_column_that_fades_at_cloud_base() {
        let wind = Air {
            wind_mps: 4.,
            gust_mps: 4.,
            ..SUNNY
        };
        let cue = thermal_cues(START, wind, &meadow)[0];
        let later = Air {
            time_s: 130.,
            ..wind
        };
        let next = thermal_cues(START, later, &meadow)[0];
        assert!(cue.cloud[1] < cue.bird[1]);
        assert!(cue.cloud[2] > cue.bird[2]);
        assert!((next.bird[1] - cue.bird[1]).abs() > 0.1);
        for (c, a) in [(cue, wind), (next, later)] {
            let lift = airflow(c.bird, a, &meadow).thermal_mps;
            assert!((lift - c.strength_mps).abs() < 1e-6);
            assert!(airflow(c.cloud, a, &meadow).thermal_mps.abs() < 1e-6);
        }
    }

    #[test]
    fn windward_ridge_lifts_while_lee_is_turbulent_and_height_attenuates_both() {
        let wind = Air {
            wind_mps: 5.,
            gust_mps: 5.,
            ..SUNNY
        };
        let ridge = |[_, y]: [f64; 2]| {
            Some(Ground {
                height_m: 1990. - y * 0.5,
                surface: Surface::Rock,
                clear: true,
            })
        };
        let back = Air {
            wind_dir_deg: 180.,
            ..wind
        };
        let front = airflow(START, wind, &ridge);
        let lee = airflow(START, back, &ridge);
        assert!(front.ridge_mps > 2. && front.turbulence < 0.4);
        assert!(lee.ridge_mps < -2. && lee.turbulence > 0.65);
        let high = [0., 0., 2500.];
        assert!(airflow(high, wind, &ridge).ridge_mps < 0.2);
        assert!(airflow(high, back, &ridge).turbulence < 0.1);
    }

    #[test]
    fn passes_accelerate_gusts_and_valley_breezes_reverse_at_night() {
        let pass = |[x, y]: [f64; 2]| {
            Some(Ground {
                height_m: 2000. + x.abs() * 0.5 - y.abs() * 0.25,
                surface: Surface::Grass,
                clear: true,
            })
        };
        let wind = Air {
            wind_mps: 4.,
            gust_mps: 6.,
            ..SUNNY
        };
        let flow = airflow(START, wind, &pass);
        let later = airflow(
            START,
            Air {
                time_s: 30.,
                ..wind
            },
            &pass,
        );
        assert!(flow.wind_mps > airflow(START, wind, &meadow).wind_mps);
        assert!(flow.gust_mps > 9. && (later.wind_mps - flow.wind_mps).abs() > 1.);
        assert!(Flight::new(START, 0., wind, &pass)
            .unwrap_err()
            .contains("rafales"));
        let valley = |[x, y]: [f64; 2]| {
            Some(Ground {
                height_m: 2000. + x.abs() * 0.5 + y * 0.15,
                surface: Surface::Grass,
                clear: true,
            })
        };
        let dark = Air {
            sun: Some(Sun {
                elevation_deg: -10.,
                ..SUNNY.sun.unwrap()
            }),
            ..SUNNY
        };
        let day = airflow(START, SUNNY, &valley);
        let night = airflow(START, dark, &valley);
        assert!(day.wind_mps > 1. && (day.wind_dir_deg - 180.).abs() < 1.);
        assert!(night.wind_mps > 0.5 && night.wind_dir_deg.abs() < 1.);
    }

    #[test]
    fn circling_under_a_cumulus_gains_altitude_with_bounded_probes() {
        let cue: ThermalCue = thermal_cues(START, SUNNY, &meadow)[0];
        let mut f = airborne(135.);
        f.position = cue.bird;
        f.position[0] -= 23.;
        f.bank_deg = 31.;
        let probes = std::cell::Cell::new(0);
        let counted = |p| {
            probes.set(probes.get() + 1);
            meadow(p)
        };
        for i in 0..780 {
            let air = Air {
                time_s: f64::from(i) / 10.,
                ..SUNNY
            };
            assert_eq!(f.step(1. / 60., 1., 0., air, &counted), Outcome::Active);
        }
        assert!(f.position[2] > cue.bird[2] + 10.);
        assert!(f.flow.thermal_mps > 1.5);
        // 780 ground probes, plus a bounded number of wind samples.
        assert!(probes.get() < 2000, "{} probes", probes.get());
    }

    #[test]
    fn full_brakes_warn_then_stall_and_release_recovers_with_altitude_loss() {
        let mut f = airborne(180.);
        f.step(1.5, 0., 1., FAIR, &meadow);
        assert!(!f.stalled && f.stall_risk > 0.5);
        f.step(3., 0., 1., FAIR, &meadow);
        assert!(f.stalled && f.sink_mps > 8.);
        assert!(f.canopy.pressure < 0.25 && f.canopy.shape()[21][1] < -0.8);
        let z = f.position[2];
        f.step(0.6, 0., 0., FAIR, &meadow);
        assert!(f.stalled);
        f.step(3., 0., 0., FAIR, &meadow);
        assert!(!f.stalled && f.stall_risk == 0.);
        assert!(f.airspeed_mps > 10. && f.sink_mps < 2.);
        assert!(f.position[2] < z - 10.);
    }

    #[test]
    fn sustained_turbulence_folds_one_side_and_opposite_input_reopens_sooner() {
        let turbulent = Air {
            wind_mps: 6.,
            gust_mps: 8.,
            ..SUNNY
        };
        let lee = |[_, y]: [f64; 2]| {
            Some(Ground {
                height_m: 1950. + y * 0.75,
                surface: Surface::Rock,
                clear: true,
            })
        };
        let mut f = airborne(45.);
        f.heading_deg = 90.;
        f.step(1.5, 0., 0., turbulent, &lee);
        assert!(f.flow.turbulence >= 0.65 && f.collapse == 0.);
        let shape = f.canopy.shape();
        assert!(shape.iter().any(|rib| (rib[1] - shape[21][1]).abs() > 0.1));
        f.step(1.5, 0., 0., turbulent, &lee);
        assert!(f.collapse.abs() > 0.4);
        let side = f.collapse.signum();
        let mut corrected = f;
        f.step(0.9, side, 0., turbulent, &lee);
        corrected.step(0.9, -side, 0., turbulent, &lee);
        assert!(f.bank_deg * side > 30.);
        assert!(corrected.bank_deg.abs() < f.bank_deg.abs());
        assert!(corrected.sink_mps < f.sink_mps);
        f.step(1., 0., 0., turbulent, &lee);
        corrected.step(1., -side, 0., turbulent, &lee);
        assert_eq!(corrected.collapse, 0.);
        assert!(f.collapse.abs() > 0.25);
    }

    #[test]
    fn reserve_is_irreversible_and_drifts_without_steering() {
        let mut launch = Flight::new(START, 0., FAIR, &valley).unwrap();
        assert!(launch.deploy_reserve().is_err());
        let mut f = airborne(120.);
        f.step(3., 0., 1., FAIR, &meadow);
        assert!(f.stalled);
        f.deploy_reserve().unwrap();
        assert!(!f.stalled && f.reserve);
        f.step(1., 0., 0., FAIR, &meadow);
        assert!((0.3..0.4).contains(&f.reserve_inflation));
        assert!(f.deploy_reserve().is_err());
        let json = serde_json::to_value(f).unwrap();
        assert_eq!(json["reserve"], true);
        assert_eq!(json["reserveInflation"], f.reserve_inflation);
        let mut copy: Flight = serde_json::from_value(json).unwrap();
        copy.step(6., 1., 1., FAIR, &meadow);
        f.step(6., 0., 0., FAIR, &meadow);
        assert_eq!(f.phase, Phase::Flying);
        assert_eq!(f.reserve_inflation, 1.);
        assert_eq!(copy.position, f.position);
        assert!(f.airspeed_mps < 0.05 && (f.groundspeed_mps - FAIR.wind_mps).abs() < 0.05);
        assert!((4. ..5.5).contains(&f.sink_mps));
    }

    #[test]
    fn late_reserve_cannot_avoid_a_severe_impact() {
        let mut early = airborne(120.);
        let mut late = airborne(10.);
        for f in [&mut early, &mut late] {
            f.sink_mps = 9.;
            f.deploy_reserve().unwrap();
            assert_eq!(
                f.step(30., 0., 0., FAIR, &meadow),
                Outcome::Landed { hard: true }
            );
        }
        assert!(late.reserve_inflation < 0.5 && late.impact_mps > 7.);
        assert!(late.severity >= 0.6);
        assert_eq!(early.reserve_inflation, 1.);
        assert!((0.1..0.6).contains(&early.severity));
    }
}
