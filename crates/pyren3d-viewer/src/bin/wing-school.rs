//! Fictional training hill, independent of the expedition, account and world.
//! The wing and the takeoff / touchdown checks are the ones used in Aventure.
#[cfg(any(target_arch = "wasm32", test))]
mod school {
    use pyren3d_terrain::paraglider::{Air, Flight, Ground, Outcome, Surface};
    use serde_json::json;
    #[cfg(target_arch = "wasm32")]
    use wasm_bindgen::prelude::*;

    const START: [f64; 3] = [0., 0., 1800.];
    const GATE_RADIUS: f64 = 14.;
    const NORTH: Air = Air {
        // Keep the precision courses repeatable with a fixed, uniform wind.
        time_s: 0.,
        sun: None,
        wind_mps: 2.,
        wind_dir_deg: 0.,
        gust_mps: 3.,
        precipitating: false,
        storm: false,
        visibility_ok: true,
        fitness: 1.,
    };

    fn terrain([x, y]: [f64; 2]) -> Option<Ground> {
        (x.abs() <= 350. && (-60. ..=850.).contains(&y)).then_some(Ground {
            height_m: (START[2] - 0.38 * y).max(1740.),
            clear: true,
            surface: Surface::Grass,
        })
    }

    #[derive(Clone, Copy)]
    struct Course {
        air: Air,
        gates: [[f64; 3]; 3],
        target: [f64; 2],
        radius: f64,
    }

    const COURSES: [Course; 3] = [
        Course {
            air: NORTH,
            gates: [[0., 100., 1786.], [0., 210., 1771.], [0., 320., 1756.]],
            target: [0., 444.],
            radius: 32.,
        },
        Course {
            air: Air {
                wind_dir_deg: 330.,
                ..NORTH
            },
            gates: [[10., 100., 1786.], [46., 210., 1771.], [34., 320., 1756.]],
            target: [23., 447.],
            radius: 24.,
        },
        Course {
            air: Air {
                wind_dir_deg: 45.,
                wind_mps: 2.8,
                ..NORTH
            },
            gates: [[-19., 100., 1785.], [15., 205., 1769.], [-25., 305., 1755.]],
            target: [-25., 421.],
            radius: 18.,
        },
    ];

    #[derive(PartialEq, Copy, Clone)]
    enum Gate {
        Ahead,
        Passed,
        Missed,
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
    pub struct WingSchool {
        course: Course,
        flight: Flight,
        outcome: Outcome,
        gates: [Gate; 3],
    }

    #[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
    impl WingSchool {
        #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
        pub fn new(course: u8) -> Self {
            let course = COURSES
                .get(usize::from(course))
                .copied()
                .unwrap_or(COURSES[0]);
            Self {
                course,
                flight: Flight::new(START, 0., course.air, &terrain).expect("valid school launch"),
                outcome: Outcome::Active,
                gates: [Gate::Ahead; 3],
            }
        }

        pub fn step(&mut self, dt: f64, turn: f64, brake: f64) -> String {
            if self.outcome == Outcome::Active
                && dt > 0.
                && [dt, turn, brake].iter().all(|v| v.is_finite())
            {
                let before = self.flight.position;
                self.outcome =
                    self.flight
                        .step(dt.min(0.25), turn, brake, self.course.air, &terrain);
                self.crossings(before);
            }
            self.snapshot()
        }
    }

    impl WingSchool {
        // Intersect the actual path with each vertical gate. Only the first
        // forward crossing counts, even when the pilot circles back.
        fn crossings(&mut self, [x, y, z]: [f64; 3]) {
            let [u, v, w] = self.flight.position;
            for (i, [gx, gy, gz]) in self.course.gates.into_iter().enumerate() {
                if self.gates[i] != Gate::Ahead || y >= gy || v < gy {
                    continue;
                }
                let t = (gy - y) / (v - y);
                let hit = (x + (u - x) * t - gx).hypot(z + (w - z) * t - gz) <= GATE_RADIUS;
                self.gates[i] = if hit { Gate::Passed } else { Gate::Missed };
            }
        }

        fn snapshot(&self) -> String {
            let [x, y] = self.course.target;
            let radius = self.course.radius;
            let [px, py, _] = self.flight.position;
            let distance = (px - x).hypot(py - y);
            let mut score = 150 * self.gates.iter().filter(|&&g| g == Gate::Passed).count() as u32;
            let (status, message) = match self.outcome {
                Outcome::Active => ("active", ""),
                Outcome::Aborted(why) => ("aborted", why),
                Outcome::OutOfBounds => ("out", "Tu as quitté le terrain d’entraînement."),
                Outcome::Landed { hard: true } => (
                    "hard",
                    "Posé brutal. Garde la voile à plat et freine près du sol.",
                ),
                Outcome::Landed { hard: false } => {
                    score += 250 + (300. * (1. - distance / radius).max(0.)).round() as u32;
                    if distance <= radius {
                        ("landed", "Posé en douceur dans la cible !")
                    } else {
                        ("landed", "Posé en douceur, hors de la cible.")
                    }
                }
            };
            let gates: [_; 3] = std::array::from_fn(|i| {
                let [x, y, z] = self.course.gates[i];
                json!({
                    "x": x, "y": y, "z": z,
                    "passed": self.gates[i] == Gate::Passed,
                    "missed": self.gates[i] == Gate::Missed,
                })
            });
            json!({
                "flight": self.flight, "status": status, "message": message, "score": score,
                "gates": gates, "target": {"x": x, "y": y, "radius": radius},
                "windSpeed": self.course.air.wind_mps, "windFrom": self.course.air.wind_dir_deg,
            })
            .to_string()
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn snapshot(school: &mut WingSchool) -> serde_json::Value {
            serde_json::from_str(&school.step(0., 0., 0.)).unwrap()
        }

        // Each turn is a full key press at a given northing for N 50 ms
        // samples. Steering and braking use the same inputs as the browser.
        fn fly(course: u8, turns: &[(f64, u32, f64)], flare: bool) -> serde_json::Value {
            let mut school = WingSchool::new(course);
            let mut next = turns.iter().peekable();
            let mut until = 0;
            let mut turn = 0.;
            for frame in 0..1400 {
                let [_, y, z] = school.flight.position;
                if let Some(&&(_, ticks, direction)) =
                    next.peek().filter(|(start, _, _)| y > *start)
                {
                    until = frame + ticks;
                    turn = direction;
                    next.next();
                }
                let brake = f64::from(flare && z <= 1741.5);
                let state = school.step(0.05, if frame < until { turn } else { 0. }, brake);
                if school.outcome != Outcome::Active {
                    assert_eq!(school.step(0.1, 1., 1.), state);
                    return snapshot(&mut school);
                }
            }
            panic!("missing touchdown")
        }

        #[test]
        fn all_courses_reachable_through_three_gates_to_a_soft_landing() {
            let trials: [&[_]; 3] = [
                &[],
                &[(100., 10, 1.), (190., 17, -1.)],
                &[(82., 20, 1.), (181., 28, -1.), (284., 16, 1.)],
            ];
            for (course, turns) in trials.into_iter().enumerate() {
                let state = fly(course as u8, turns, true);
                assert_eq!(state["status"], "landed");
                assert!(state["gates"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|gate| gate["passed"] == true && gate["missed"] == false));
                assert!((980..=1000).contains(&state["score"].as_u64().unwrap()));
                assert!((45. ..55.).contains(&state["flight"]["elapsedS"].as_f64().unwrap()));
            }
        }

        #[test]
        fn precision_requires_a_soft_landing_and_turns_matter_in_crosswind() {
            let hard = fly(0, &[], false);
            assert_eq!(hard["status"], "hard");
            assert_eq!(hard["score"], 450);
            let drift = fly(2, &[], true);
            assert_eq!(drift["status"], "landed");
            assert_eq!(drift["gates"][1]["missed"], true);
            assert_eq!(drift["score"], 400);
        }

        #[test]
        fn zero_or_invalid_input_never_moves_the_pilot_and_braking_aborts_launch() {
            let mut school = WingSchool::new(0);
            let start = school.snapshot();
            assert_eq!(school.step(0., 1., 1.), start);
            assert_eq!(school.step(-0.2, 1., 1.), start);
            assert_eq!(school.step(0.1, f64::NAN, 1.), start);
            school.step(100., 0., 0.);
            assert_eq!(school.flight.elapsed_s, 0.25);
            let aborted = school.step(0.1, 0., 1.);
            assert_eq!(snapshot(&mut school)["status"], "aborted");
            assert_eq!(school.step(0.1, 0., 0.), aborted);
        }

        #[test]
        fn crossing_the_gate_samples_the_intersection_only_once() {
            let mut school = WingSchool::new(0);
            school.flight.position = [15., 101., 1786.];
            school.crossings([12., 99., 1786.]);
            assert_eq!(snapshot(&mut school)["score"], 150);
            school.flight.position = [20., 101., 1786.];
            school.crossings([20., 99., 1786.]);
            assert_eq!(snapshot(&mut school)["score"], 150);
        }
    }
}

fn main() {}
