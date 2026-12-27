//! Marks left on the current outfit and compatibility with walkers that
//! still send idle gestures in their public position updates.
use pyren3d_terrain::trail_mode::skeleton::habit::Habit;
use Habit::*;

#[derive(Default, Clone, Copy)]
pub struct Kit {
    pub straps: bool,
    pub poles: bool,
    pub cap: bool,
    pub sleeves: bool,
    pub shirt: &'static str,
    pub shoes: &'static str,
    pub occupied: bool,
    pub spikes: bool,
}

impl Kit {
    pub(crate) fn public_action(self, name: &str) -> Option<(Habit, f32)> {
        if self.occupied && name != "view" && name != "poles" {
            return None;
        }
        let bare_shoes = !self.shoes.is_empty() && !self.spikes;
        Some(match name {
            // The watch and helmet are not part of legacy public looks.
            "watch" => (Watch, 2.9),
            "helmet" => (Helmet, 2.9),
            "cap" if self.cap => (Cap, 2.4),
            "view" => (View, 3.9),
            "sleeve" if self.sleeves => (Sleeve, 3.2),
            "laces" if bare_shoes => (Laces, 4.5),
            "scratch" => (Scratch, 2.5),
            "brush" if bare_shoes => (Brush, 3.7),
            "stretch" => (Stretch, 4.2),
            "yawn" => (Yawn, 3.1),
            "recover" => (Recover, 5.2),
            "warm" => (Warm, 3.6),
            "straps" if self.straps => (Straps, 2.5),
            "poles" if self.poles => (Poles, 3.0),
            "gloves" if self.sleeves => (Gloves, 3.5),
            _ => return None,
        })
    }
}

#[derive(Default)]
pub struct Wear {
    last: Kit,
    sweat: f32,
    mud: f32,
    snow: f32,
}

#[derive(Default)]
pub struct Exposure {
    pub ground_wet: f32,
    pub snow: f32,
    pub sweat_l_h: f32,
    pub rain: f32,
    pub washed: bool,
    pub soil: bool,
    pub step: bool,
}

impl Wear {
    pub fn advance(&mut self, dt: f32, kit: Kit, e: Exposure) {
        if self.last.shoes != kit.shoes {
            self.mud = 0.;
            self.snow = 0.;
        }
        if self.last.shirt != kit.shirt {
            self.sweat = 0.;
        }
        self.last = kit;
        if dt <= 0. {
            return;
        }
        if e.washed {
            self.mud = 0.;
            self.snow = 0.;
        } else if e.step {
            let deposit = if e.soil {
                e.ground_wet * (1. - e.snow)
            } else {
                0.
            };
            self.mud += 0.085 * deposit * (1. - self.mud);
            self.snow += 0.16 * e.snow * (1. - self.snow);
        }
        let dt = dt.min(0.25);
        self.mud = (self.mud - dt * (0.003 + e.rain * 0.012)).max(0.);
        self.snow = (self.snow - dt * (0.06 * (1. - e.snow) + e.rain * 0.09)).max(0.);
        let damp = (e.sweat_l_h * 0.77 + e.rain * 0.25).clamp(0., 1.);
        self.sweat += (damp - self.sweat) * (1. - (-dt * 0.11).exp());
    }

    pub fn shader(&self) -> [f32; 4] {
        [self.sweat, self.mud, self.snow, 0.]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_gestures_respect_visible_equipment_and_occupied_hands() {
        let kit = Kit {
            cap: true,
            shoes: "trail",
            ..Default::default()
        };
        assert_eq!(kit.public_action("watch"), Some((Watch, 2.9)));
        assert_eq!(kit.public_action("laces"), Some((Laces, 4.5)));
        assert!(kit.public_action("sleeve").is_none());
        let busy = Kit {
            occupied: true,
            poles: true,
            ..kit
        };
        assert!(busy.public_action("cap").is_none());
        assert!(busy.public_action("watch").is_none());
        assert!(busy.public_action("view").is_some());
        assert!(busy.public_action("poles").is_some());
    }

    #[test]
    fn footprints_load_only_the_worn_shoes_and_water_cleans_them() {
        let mut w = Wear::default();
        let kit = Kit {
            shirt: "shirt",
            shoes: "boots",
            ..Default::default()
        };
        for i in 0..200 {
            w.advance(
                0.1,
                kit,
                Exposure {
                    step: i % 4 == 0,
                    ground_wet: 1.,
                    soil: true,
                    sweat_l_h: 0.75,
                    snow: 0.4,
                    ..Default::default()
                },
            );
        }
        assert!(w.shader()[..3].iter().all(|v| *v > 0.15 && *v <= 1.));
        let before = w.shader();
        w.advance(0.1, kit, Default::default());
        let after = w.shader();
        assert!(after[1] < before[1] && after[2] < before[2]);
        w.advance(
            0.1,
            kit,
            Exposure {
                washed: true,
                ..Default::default()
            },
        );
        assert_eq!(&w.shader()[1..], &[0.; 3]);
        assert!(w.shader()[0] > 0.);
        w.advance(
            0.1,
            kit,
            Exposure {
                step: true,
                snow: 1.,
                ..Default::default()
            },
        );
        assert!(w.shader()[2] > 0.12);
        w.advance(0.1, Kit::default(), Default::default());
        assert_eq!(w.shader(), [0.; 4]);
    }
}
