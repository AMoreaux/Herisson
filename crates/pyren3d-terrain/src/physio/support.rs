//! Contact mechanics for a representative trail step. Forces are in units
//! of the runner's own weight. The simulator integrates both sides of the
//! stride together, independently of the visible feet and the frame rate.

use super::performance::Fatigue;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Support {
    /// Share of the vertical reaction taken by the supporting pole.
    pub pole_share: f64,
    pub leg_effort: f64,
    /// Same runner on the same ground without a pack or poles.
    pub unladen_effort: f64,
    pub pole_effort: f64,
}

// Same force/capacity response as the climber in climbing/balance.js and
// climbing/engine.js. The small holding cost applies only to a loaded grip.
fn effort(force: f64, strength: f64, fatigue: f64, bend: f64, grip_loss: f64, grip: bool) -> f64 {
    if force <= 0. {
        return 0.;
    }
    let capacity = strength * (1. - 0.42 * fatigue) * (1. - 0.12 * bend) * (1. - 0.5 * grip_loss);
    let relative = (force / capacity).min(1.);
    let hold = if grip { 0.015 } else { 0. };
    hold + 0.72 * relative.powf(1.65) * (1. + 0.4 * bend)
}

impl Support {
    pub(super) fn stride(
        grade: f64,
        technical: f64,
        speed: f64,
        pack_ratio: f64,
        pole_share: f64,
        fatigue: Fatigue,
    ) -> Self {
        let weight = 1. + pack_ratio.clamp(0., 0.5);
        let up = (grade / 0.35).clamp(0., 1.);
        let down = (-grade / 0.35).clamp(0., 1.);
        let rough = technical.clamp(0., 1.);
        let speed = (speed / 4.).clamp(0., 1.25);
        // A diagonal pair bears the load. The other leg and pole are free.
        // The leg pushes from a bent knee uphill and absorbs the landing
        // downhill. These capacities and angles are trail game tunings.
        let leg = weight * (1. - pole_share);
        let pole = weight * pole_share;
        let impact = 1. + speed * (0.32 * down + 0.12 * rough);
        let bend = 0.18 * rough;
        let grip_loss = 0.16 * rough;
        let step = |force, strength, tired, push, land, grip| {
            let transfer = effort(force, strength, tired, push, grip_loss, grip);
            let landing = effort(force * impact, strength, tired, land, grip_loss, grip);
            0.7 * transfer + 0.3 * landing
        };
        let push = |force| {
            step(
                force,
                2.,
                fatigue.legs,
                bend + 0.55 * up,
                bend + 0.6 * down,
                false,
            )
        };
        let leg_effort = push(leg);
        Self {
            pole_share,
            leg_effort,
            unladen_effort: if leg == 1. { leg_effort } else { push(1.) },
            pole_effort: step(pole, 0.62, fatigue.arms, 0.5 * up, 0.35 * down, true),
        }
    }

    /// Replace a fraction of the existing linear recruitment. Shoe damping
    /// eases the leg only and must never increase the force on a pole.
    pub(super) fn leg_factor(self, relief: f64) -> f64 {
        // The trail model already accounts for the runner's own weight
        // on this terrain. Only redistribute the change from that baseline.
        if self.pole_share == 0. && self.leg_effort == self.unladen_effort {
            return 1. - relief;
        }
        let shoe = (1. - relief) / (1. - self.pole_share);
        let contact = shoe * self.leg_effort / self.unladen_effort;
        0.95 * (1. - relief) + 0.05 * contact
    }

    /// The cost of swinging the poles stays separate from pushing on them.
    pub(super) fn arm_factor(self, grade_work: f64) -> f64 {
        // A firm plant carrying one fifth of body weight defines one
        // unit of work. Keep the existing slope scale at that reference.
        let plant = effort(0.20, 0.62, 0., 0., 0., true);
        0.8 * grade_work + 0.2 * (self.pole_effort / plant).min(1.)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loaded_grips_match_the_big_wall_engine() {
        // climbing/engine.js at ecf073b5, tick with one unit of effort and
        // the grip limit from balance.js. Distinguish capacity from force.
        for (force, strength, fatigue, bend, loss, expected) in [
            (0.25, 1., 0., 0., 0., 0.0881027156720612),
            (0.5, 1., 0., 0.25, 0., 0.28037030720754397),
            (0.5, 1., 0.25, 0.5, 0.1, 0.4134752338715599),
            (0.25, 0.62, 0.65, 0.35, 0.12, 0.3839319336300916),
            (0.5, 1., 0., 1., 0., 0.4116108858727182),
            (0.4, 1., 0.8, 0.65, 0.16, 0.5307850635869599),
        ] {
            let actual = effort(force, strength, fatigue, bend, loss, true);
            assert!((actual - expected).abs() < 1e-12);
        }
        assert_eq!(effort(0., 0.62, 0.8, 0.65, 0.16, true), 0.);
    }

    #[test]
    fn weight_transfer_and_landing_follow_the_terrain() {
        let step = |grade, tech, speed, pack, poles| {
            Support::stride(grade, tech, speed, pack, poles, Fatigue::default())
        };
        let flat = step(0., 0., 2., 0., 0.);
        assert_eq!(flat.leg_factor(0.), 1.);
        assert_eq!(flat.pole_effort, 0.);
        let climb = step(0.25, 0., 2., 0., 0.);
        assert!(climb.leg_effort > flat.leg_effort);
        let loaded = step(0.25, 0., 2., 0.1, 0.);
        assert!(loaded.leg_effort > climb.leg_effort);
        assert!(loaded.leg_factor(0.) > climb.leg_factor(0.));
        let slow = step(-0.25, 0., 1., 0., 0.);
        let fast = step(-0.25, 0., 4., 0., 0.);
        assert!(fast.leg_effort > slow.leg_effort);
        assert!(step(-0.25, 0.8, 4., 0., 0.).leg_effort > fast.leg_effort);
        let braced = step(-0.25, 0., 4., 0., 0.2);
        assert!(braced.leg_effort < fast.leg_effort && braced.pole_effort > 0.);
        assert!(braced.leg_factor(0.2) < 0.8);
        assert!(braced.leg_factor(0.24) < braced.leg_factor(0.2));
        let tired = Support::stride(
            -0.25,
            0.,
            4.,
            0.,
            0.2,
            Fatigue {
                legs: 0.5,
                arms: 0.5,
                ..Fatigue::default()
            },
        );
        assert!(tired.leg_effort > braced.leg_effort && tired.pole_effort > braced.pole_effort);
    }
}
