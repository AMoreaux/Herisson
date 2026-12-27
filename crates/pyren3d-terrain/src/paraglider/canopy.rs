//! Reduced-order flexible wing for the simulator. Each half has 22 coupled
//! ram-air cells, in the same order as the ribs of the Blender canopy.
//! Coefficients are tuned for this game's wing, not measured flight data.

use super::{speed_scale, Flight, Flow, Phase};
use serde::{Deserialize, Serialize};

const N: usize = 22;
const HALF_SPAN: f64 = 5.25;
pub(super) const TRIM: f64 = 10.4;
// Effective suspension length, from the Blender risers to the wing.
const LINE_M: f64 = 6.7;

// Save the normalised internal pressure, heave and pitch (SI units),
// their rates, and the deflection of the local trailing edge.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Cell {
    pressure: f32,
    height: f32,
    velocity: f32,
    pitch: f32,
    pitch_rate: f32,
    pull: f32,
}

impl Cell {
    /// A damped rib on taut lines. The neighbours exert tension through
    /// the fabric and air can pass through the crossports in the ribs.
    fn advance(
        self,
        neighbours: [Self; 2],
        dt: f64,
        feed: f64,
        equilibrium: f64,
        twist: f64,
        pull: f64,
    ) -> Self {
        let [inner, outer] = neighbours;
        let p = f64::from(self.pressure);
        let exchange = 2.1 * (f64::from(inner.pressure + outer.pressure) - 2. * p);
        let pressure = (p + dt * (feed + exchange)).clamp(0., 1.);
        let y = f64::from(self.height);
        let tension = 84. * (f64::from(inner.height + outer.height) - 2. * y);
        let accel =
            44. * (equilibrium.clamp(-2.2, 0.42) - y) + tension - 8.3 * f64::from(self.velocity);
        let velocity = (f64::from(self.velocity) + dt * accel).clamp(-9., 9.);
        let pitch = f64::from(self.pitch);
        // Twist propagates along the arc. A rib keeps moving through the
        // neutral position after a gust or a sudden release of the brake.
        let rate = f64::from(self.pitch_rate);
        let torque = 54. * (twist.clamp(-0.54, 0.24) - pitch)
            + 48. * (f64::from(inner.pitch + outer.pitch) - 2. * pitch)
            - 9. * rate;
        let rate = (rate + dt * torque).clamp(-3., 3.);
        Self {
            pressure: pressure as f32,
            height: (y + dt * velocity).clamp(-2.4, 0.55) as f32,
            velocity: velocity as f32,
            pitch: (pitch + dt * rate).clamp(-0.64, 0.32) as f32,
            pitch_rate: rate as f32,
            pull: pull as f32,
        }
    }

    fn support(self) -> f64 {
        (f64::from(self.pressure)
            * (1. + 0.20 * f64::from(self.height) + 0.26 * f64::from(self.pitch)))
        .clamp(0., 1.1)
    }
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Canopy {
    /// Angular progress from the slope to overhead, independent of filling.
    pub rise: f64,
    rise_rate: f64,
    /// Wing swing about the risers (radians, positive ahead of pilot).
    pub surge: f64,
    surge_rate: f64,
    /// Angular velocity of the bank (degrees per second).
    pub roll_rate: f64,
    pub pressure: f64,
    pub left_pressure: f64,
    pub right_pressure: f64,
    pub left_brake: f64,
    pub right_brake: f64,
    // Both halves are ordered from centre to tip, right first.
    cells: [[Cell; N]; 2],
    // Short-lived change in relative airspeed as a gust crosses the pilot.
    gust_mps: f64,
}

#[derive(Default)]
pub(super) struct Loads {
    pub speed_loss: f64,
    pub roll: f64,
    pub sink: f64,
    pub lift_fraction: f64,
}

// Distance from the centre along the inflated arc, not projected distance.
fn station(i: usize) -> f64 {
    (i as f64 + 0.5) / N as f64
}

fn brake_line(u: f64) -> f64 {
    (u * 3.8).min(1.) * (1. - 0.42 * u.powi(4))
}

impl Canopy {
    /// Per-cell pressure, heave, trailing-edge pull (m) and pitch. The
    /// avatar faces +Z, so negative model X is the pilot's right.
    pub fn shape(&self) -> [[f32; 4]; 2 * N] {
        std::array::from_fn(|k| {
            let (side, i) = if k < N { (0, N - 1 - k) } else { (1, k - N) };
            let cell = self.cells[side][i];
            [cell.pressure, cell.height, 0.32 * cell.pull, cell.pitch]
        })
    }

    /// The initial pull first opens the intakes. Line tension then rotates
    /// the filled wing upward, with a time scale proportional to sqrt(mL/F).
    /// The reference traction and entrained mass are gameplay coefficients.
    pub(super) fn raise(&mut self, dt: f64, headwind: f64, slope: f64) {
        let open = ((self.pressure - 0.08) / 0.51).clamp(0., 1.);
        let target = open * open * (3. - 2. * open);
        // Effective traction divided by moving mass, in m/s².
        let traction = 35.4 * (1. + 0.18 * headwind);
        let w = (traction / LINE_M).sqrt();
        self.rise_rate += dt * (w * w * (target - self.rise) - 1.27 * w * self.rise_rate);
        self.rise += self.rise_rate * dt;
        // Transfer momentum to the suspended mode as the wing passes
        // overhead. Do not lose the angular velocity at this transition.
        if self.rise >= 1. {
            let arc = 1.75 - slope.atan();
            self.surge = (self.rise - 1.) * arc;
            self.surge_rate = self.rise_rate * arc;
            self.rise = 1.;
            self.rise_rate = 0.;
        }
    }

    /// The canopy moves first, then the payload catches up. Gravity and
    /// the aerodynamic restoring moment bring it back past equilibrium.
    pub(super) fn swing(&mut self, dt: f64, speed: f64, accel: f64) {
        let w2 = 9.81 / LINE_M + 0.62 * (speed / LINE_M).powi(2);
        let forcing = (accel - self.gust_mps) / LINE_M;
        let torque = forcing - w2 * self.surge - 0.97 * w2.sqrt() * self.surge_rate;
        self.surge_rate = (self.surge_rate + torque * dt).clamp(-0.9, 0.9);
        self.surge = (self.surge + self.surge_rate * dt).clamp(-0.48, 0.48);
    }

    /// Vertical component of relative pilot velocity for z = -L cos(angle).
    pub(super) fn pilot_sink(&self) -> f64 {
        -LINE_M * self.surge.sin() * self.surge_rate
    }

    pub(super) fn wind_change(&mut self, heading: f64, old: Flow, new: Flow) {
        let head = |flow: Flow| flow.wind_mps * (flow.wind_dir_deg - heading).to_radians().cos();
        self.gust_mps = (self.gust_mps + head(new) - head(old)).clamp(-5., 5.);
    }
}

impl Flight {
    /// Integrate one substep of at most 1/60 s. Fill and vent through the leading
    /// edge, share air and tension with neighbouring cells, then sum the
    /// support and drag on the deformed span. No extra terrain probes.
    pub(super) fn load_canopy(&mut self, dt: f64, turn: f64, brake: f64, time_s: f64) -> Loads {
        let flying = self.phase == Phase::Flying;
        let flow = self.flow;
        let (east, north) = self.heading_deg.to_radians().sin_cos();
        let (cross, head) = (flow.wind_dir_deg - self.heading_deg)
            .to_radians()
            .sin_cos();
        let speed = self.airspeed_mps / speed_scale(self.position[2]);
        let wing = &mut self.canopy;
        // A single toggle pulls the inside brake. Pulling both leaves
        // progressively less differential travel until the full flare.
        let response = 1. - (-dt / 0.085).exp();
        wing.right_brake += (brake + (1. - brake) * turn.max(0.) - wing.right_brake) * response;
        wing.left_brake += (brake + (1. - brake) * (-turn).max(0.) - wing.left_brake) * response;
        let controls = [wing.right_brake, wing.left_brake];
        let before = wing.cells;
        let mut pressure = [0.; 2];
        let mut support = [0.; 2];
        let mut drag = [0.; 2];
        let mut area = 0.;
        let mut lever = 0.;
        let [x, y, _] = self.position;
        // Large-scale shear and two smaller eddies. All are sampled in
        // game space and simulation time, independent of the frame clock.
        let shear = flow.turbulence * (time_s / 2. + x / 30. - y / 45.).sin();
        let phase = x * 0.19 + y * 0.13 + self.elapsed_s * 2.7;
        let ripple = x * 0.46 - y * 0.34 + self.elapsed_s * 6.2;
        // Forward motion relative to the pilot changes the incident
        // flow at the wing before it changes the pilot's speed.
        let gust = wing.gust_mps + 0.5 * LINE_M * wing.surge_rate;
        wing.gust_mps *= (-dt / 0.55).exp();
        let gradient = flow.lift_gradient[0] * north - flow.lift_gradient[1] * east;
        for i in 0..N {
            let u = station(i);
            let span = (u * 1.13).sin() / 1.13_f64.sin();
            let chord = (1. - 0.963 * u * u).sqrt();
            let moment = chord * span;
            area += chord;
            lever += moment * brake_line(u);
            for (side, sign) in [1., -1.].into_iter().enumerate() {
                let half = &before[side];
                let cell = half[i];
                let inner = if i == 0 {
                    before[1 - side][0]
                } else {
                    half[i - 1]
                };
                let outer = half[(i + 1).min(N - 1)];
                let p = f64::from(cell.pressure);
                let lateral = sign * span * HALF_SPAN;
                let eddy = flow.turbulence
                    * (0.76 * (phase + lateral * 0.63).sin()
                        + 0.35 * (ripple - lateral * 1.42).sin());
                let up =
                    (gradient * lateral).clamp(-2., 2.) + eddy * 2.4 - sign * span * shear * 1.8;
                // The fan of brake lines loads the trailing edge progressively.
                // Slack fabric takes longer to follow the pilot's hand.
                let tau = 0.028 + 0.060 * u * u + 0.18 * (1. - p);
                let old = f64::from(cell.pull);
                let pull = old + (controls[side] * brake_line(u) - old) * (1. - (-dt / tau).exp());
                // A closure vents the outside cells first. The modelled
                // collapse sets the leak, not an instantaneous force.
                let leak = ((sign * self.collapse - (1. - u)) * N as f64 + 0.5).clamp(0., 1.);
                let feed = if !flying {
                    // The initial pull provides airflow even in still air.
                    // Exposed centre cells open before the sheltered tips.
                    let feed = flow.wind_mps * (head + 0.32 * cross * sign * span) + eddy;
                    let fill = (0.32 + 0.04 * feed).max(0.13) * (1.13 - 0.39 * u * u);
                    fill * (1. - 0.37 * pull)
                } else {
                    // Dynamic pressure varies with relative speed squared.
                    // Uniform wind translates the flight, it is not added
                    // to airspeed a second time. A stall spills both skins.
                    let ram = ((speed + gust + 1.9 * eddy + 0.38 * up).max(0.) / TRIM).powi(2);
                    let supply = (0.82 + 0.25 * ram).min(1.) * (1. - 0.025 * pull);
                    let target = if self.stalled {
                        // Separated flow pulses along the slack span.
                        0.17 + 0.08 * (phase + lateral * 1.65).sin()
                    } else {
                        supply * (1. - 0.96 * leak)
                    };
                    let rate = if target < p { 11. } else { 5. };
                    (target - p) * rate
                };
                let slack = 1. - p;
                let sag = if flying {
                    1.15 + 0.8 * u
                } else {
                    0.38 + 0.35 * u
                };
                let equilibrium = 0.135 * up + 0.046 * gust - sag * slack - 0.095 * pull;
                let twist = 0.055 * up - 0.022 * gust + 0.11 * pull - 0.38 * slack;
                let next = cell.advance([inner, outer], dt, feed, equilibrium, twist, pull);
                wing.cells[side][i] = next;
                // Chord-weighted support and the moment of trailing-edge
                // drag. Camber, lost projected span and internal pressure
                // all feed the same polar used by the flight integrator.
                pressure[side] += f64::from(next.pressure) * chord;
                support[side] += next.support() * chord;
                drag[side] += pull * moment * (0.55 + 0.45 * f64::from(next.pressure));
            }
        }
        wing.right_pressure = pressure[0] / area;
        wing.left_pressure = pressure[1] / area;
        wing.pressure = (wing.right_pressure + wing.left_pressure) * 0.5;
        let lift_fraction = (support[0] + support[1]) / (2. * area);
        let imbalance = (support[1] - support[0]) / area;
        let differential = (drag[0] - drag[1]) / lever;
        let common = drag[0].min(drag[1]) / lever;
        let loss = (1. - lift_fraction).max(0.);
        // The taut wing redistributes small differences in support. Once
        // a side loses a quarter of its lift the full rolling moment acts.
        let asymmetry = (1. + 71. * (4. * imbalance.abs()).min(1.).powi(2)) * imbalance;
        Loads {
            speed_loss: 4.8 * common + 0.21 * differential.abs() + 3.4 * loss,
            roll: (31.25 * differential + 8.9 * shear * lift_fraction + asymmetry).clamp(-52., 52.),
            sink: 7. * loss.powi(2) + 2.1 * imbalance.powi(2),
            lift_fraction,
        }
    }
}
