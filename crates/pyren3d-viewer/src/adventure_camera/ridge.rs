//! A single arrival, armed by the atlas only after a physical visit.
//! The wind can be heard in passing. The camera waits for a voluntary halt.
use glam::Vec2;

pub(crate) struct Ridge {
    kind: &'static str,
    site: Vec2,
    bearing: f32,
    age: f32,
    time: f32,
    release: f32,
    turn: f32,
}

pub(crate) struct Shot {
    pub weight: f32,
    pub turn: f32,
    pub range: f32,
    pub lift: f32,
    pub tilt: f32,
    pub fov: f32,
}

fn ramp(x: f32, start: f32, duration: f32) -> f32 {
    let t = ((x - start) / duration).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

impl Ridge {
    pub fn arrive(
        kind: &'static str,
        site: [f64; 2],
        approach: f32,
        height: impl Fn([f64; 2]) -> Option<f64>,
    ) -> Option<Self> {
        let span = match kind {
            "col" => 6,
            "sommet" => 14,
            _ => return None,
        };
        // At a pass, look beyond the saddle, never back down the approach.
        // Penalise nearby obstructions more than a distant high skyline.
        let mut bearing = approach;
        let mut best = f64::NEG_INFINITY;
        if let Some(top) = height(site) {
            for i in -span..=span {
                let yaw = approach + i as f32 * 10.;
                let (dx, dz) = f64::from(yaw).to_radians().sin_cos();
                let mut score = -0.024 * f64::from(i).abs();
                let mut samples = 0;
                for d in [60., 180., 480., 1100., 2200.] {
                    if let Some(h) = height([site[0] + dx * d, site[1] + dz * d]) {
                        score += (top - h).atan2(d);
                        samples += 1;
                    }
                }
                if samples >= 3 && score > best {
                    best = score;
                    bearing = yaw;
                }
            }
        }
        Some(Self {
            kind,
            site: Vec2::from(site.map(|n| n as f32)),
            bearing,
            age: 0.,
            time: 0.,
            release: 0.,
            turn: 0.,
        })
    }

    /// Keep a short opportunity to stop inside the atlas' exit radius.
    /// Once the player takes back control, never restart this shot.
    pub fn advance(&mut self, dt: f32, pos: [f32; 2], heading: f32, looking: bool) -> bool {
        self.age += dt;
        if self.time == 0. {
            if self.age > 45. || self.site.distance(Vec2::from(pos)) > 40. {
                return false;
            }
            if !looking {
                return true;
            }
            self.turn = (self.bearing - heading + 180.).rem_euclid(360.) - 180.;
        }
        if looking && self.release == 0. {
            self.time = (self.time + dt).min(16.);
        } else {
            self.release += dt;
        }
        self.release < 1.25
    }

    // Stop advertising the short delay as soon as the user interrupts.
    pub fn cue(&self) -> Option<&'static str> {
        (self.release == 0.).then_some(self.kind)
    }

    pub fn gust(&self) -> f32 {
        let swell = |t| ramp(t, 0., 1.8) * (1. - ramp(t, 2., 4.));
        swell(self.age).max(swell(self.time)) * self.fade()
    }

    fn fade(&self) -> f32 {
        1. - ramp(self.release, 0., 1.25)
    }

    pub fn clearance(&self) -> f32 {
        ramp(self.time, 0., 1.4) * self.fade()
    }

    pub fn breath(&self) -> f32 {
        let t = self.time;
        let lean = -8. * (ramp(t, 0., 1.2) - ramp(t, 1.2, 2.6));
        let inhale = 4. * (ramp(t, 1.5, 2.6) - ramp(t, 4.1, 2.4));
        (lean + inhale) * self.fade()
    }

    /// Follow the two forward bends of the arrival posture. Let the
    /// ordinary breathing cycle resume once the shoulders settle.
    pub fn airflow(&self) -> Option<f32> {
        let t = self.time;
        if t <= 0. || t >= 6.5 || self.release > 0. {
            return None;
        }
        let pulse = |phase: f32| (phase * std::f32::consts::PI).sin();
        Some(if t < 1.2 {
            -pulse(t / 1.2)
        } else if t < 4.1 {
            pulse((t - 1.2) / 2.9)
        } else {
            -pulse((t - 4.1) / 2.4)
        })
    }

    pub fn shot(&self) -> Option<Shot> {
        let t = self.time;
        if t == 0. {
            return None;
        }
        let summit = self.kind == "sommet";
        let open = if summit {
            ramp(t, 4.1, 11.9)
        } else {
            ramp(t, 2.8, 6.5)
        };
        // Finish the first breath in a close profile before the crane
        // clears the ridge. Use a single arc, without a change of axis.
        let portrait = if summit { 1. - open } else { 0. };
        // Start near the shoulders, then rise over the lip. On a peak
        // continue around the walker, keeping the valley inside the arc.
        let arc = if summit { 34. } else { 0. };
        let direction = if self.turn < 0. { -1. } else { 1. };
        let first = if summit {
            direction * (self.turn.abs() * 0.45 + 78.)
        } else {
            self.turn
        };
        let turn = if summit {
            first * ramp(t, 0., 5.2) + (self.turn + direction * arc - first) * ramp(t, 5.2, 10.8)
        } else {
            first * ramp(t, 0., 4. + first.abs() / 26.)
        };
        Some(Shot {
            weight: ramp(t, 0., 3.4) * self.fade(),
            turn,
            range: 3.8 - 1.25 * portrait + open * if summit { 14. } else { 5. },
            lift: 0.65 - 0.35 * portrait + open * if summit { 9. } else { 4. },
            tilt: 5. + open * 13.,
            fov: 51. - 6. * portrait + open * if summit { 16. } else { 10. },
        })
    }
}

#[cfg(test)]
mod tests {
    use crate::adventure_camera::{Ridge, Shot};

    fn sample(kind: &'static str, hz: u32) -> Shot {
        let mut r = Ridge::arrive(kind, [0.; 2], 355., |_| None).unwrap();
        assert_eq!(r.cue(), Some(kind));
        assert!(r.advance(2., [0.; 2], 5., false));
        assert!(r.shot().is_none() && r.gust() > 0.9);
        for i in 1..=16 * hz {
            assert!(r.advance(1. / hz as f32, [0.; 2], 5., true));
            if i == hz {
                assert!(r.breath() < 0.);
                assert!(r.airflow().unwrap() < 0.);
            }
            if i == 4 * hz {
                assert!(r.breath() > 0.);
                if kind == "sommet" {
                    let close = r.shot().unwrap();
                    assert!(close.range < 2.6 && close.turn.abs() > 60.);
                }
                assert!(r.airflow().unwrap() > 0.);
            }
            if i == 5 * hz {
                assert!(r.airflow().unwrap() < 0.);
            }
        }
        let end = r.shot().unwrap();
        assert_eq!(end.weight, 1.);
        assert_eq!(r.clearance(), 1.);
        assert_eq!(r.gust(), 0.);
        assert!(r.advance(0.5, [0.; 2], 5., false));
        assert!(r.shot().unwrap().weight < 1.);
        assert_eq!(r.cue(), None);
        assert!(r.clearance() < 1.);
        assert!(!r.advance(0.8, [0.; 2], 5., true));
        end
    }

    #[test]
    fn saddle_follows_the_descent_and_peak_pans_across_it() {
        for hz in [24, 60, 120] {
            let pass = sample("col", hz);
            let peak = sample("sommet", hz);
            assert!((pass.turn + 10.).abs() < 0.01);
            assert!((peak.turn + 44.).abs() < 0.01);
            assert!(peak.range > pass.range && peak.lift > pass.lift);
            assert!(peak.tilt > 0. && peak.fov > pass.fov);
        }
    }

    #[test]
    fn do_not_turn_back_at_a_pass_or_trigger_far_from_the_site() {
        let slope = |[x, z]: [f64; 2]| Some(2300. - x * 0.4 + z * 0.4);
        assert!(Ridge::arrive("lac", [0.; 2], 0., slope).is_none());
        let mut pass = Ridge::arrive("col", [0.; 2], 0., slope).unwrap();
        assert!((30.0..=60.).contains(&pass.bearing));
        assert!(!pass.advance(0.1, [41., 0.], 0., true));
        let mut peak = Ridge::arrive("sommet", [0.; 2], 0., slope).unwrap();
        assert!(peak.bearing > 90.);
        assert!(!peak.advance(46., [0.; 2], 0., true));
    }
}
