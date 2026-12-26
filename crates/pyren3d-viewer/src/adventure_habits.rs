//! Real-time idle animation and marks left on the current outfit.
//! Never written to the passport, race log, inventory or presence packet.
use pyren3d_terrain::trail_mode::skeleton::habit::{Action, Habit};
use Habit::*;

#[derive(Default, Clone, Copy)]
pub struct Kit {
    pub cap: bool,
    pub watch: bool,
    pub sleeves: bool,
    pub shirt: &'static str,
    pub shoes: &'static str,
    pub occupied: bool,
    pub spikes: bool,
}

const CHOICES: [(Habit, &str, f32); 7] = [
    (Watch, "watch", 2.9),
    (Cap, "cap", 2.4),
    (View, "view", 3.9),
    (Sleeve, "sleeve", 3.2),
    (Laces, "laces", 4.5),
    (Scratch, "scratch", 2.5),
    (Brush, "brush", 3.7),
];

impl Kit {
    fn allows(self, k: Habit) -> bool {
        if self.occupied {
            return k == View;
        }
        match k {
            Watch => self.watch,
            Sleeve => self.sleeves,
            Cap => self.cap,
            Laces | Brush => !self.shoes.is_empty() && !self.spikes,
            _ => true,
        }
    }

    pub fn choices(self) -> impl Iterator<Item = &'static str> {
        CHOICES
            .into_iter()
            .filter_map(move |(kind, name, _)| self.allows(kind).then_some(name))
    }
}

#[derive(Default)]
pub struct Habits {
    action: Option<Action>,
    manual: bool,
    index: usize,
    seconds: f32,
    duration: f32,
}

impl Habits {
    pub fn active(&self) -> Option<Action> {
        self.action
    }
    pub fn manual(&self) -> bool {
        self.manual && self.action.is_some()
    }

    pub fn request(&mut self, kit: Kit, id: &str, slope: f64) -> Result<(), &'static str> {
        let &(kind, _, duration) = CHOICES
            .iter()
            .find(|(_, key, _)| *key == id)
            .ok_or("Geste inconnu.")?;
        if !kit.allows(kind) {
            return Err("Vérifie ton équipement et libère tes mains.");
        }
        if matches!(kind, Laces | Brush) && slope.abs() > 14. {
            return Err("Choisis un endroit plus plat pour t’accroupir.");
        }
        self.start(kind, duration, true);
        Ok(())
    }

    fn start(&mut self, kind: Habit, duration: f32, manual: bool) {
        self.duration = duration;
        self.manual = manual;
        self.action = Some(Action { kind, t: 0. });
        self.seconds = 0.;
    }

    pub fn advance(&mut self, dt: f32, kit: Kit, available: bool, slope: f64, dirty: bool) {
        if !available || self.action.is_some_and(|p| !kit.allows(p.kind)) {
            self.action = None;
            self.seconds = 0.;
            return;
        }
        if dt <= 0. {
            return;
        }
        let dt = dt.min(0.15);
        if let Some(action) = &mut self.action {
            action.t = (action.t + dt / self.duration).min(1.);
            if action.t >= 1. {
                self.action = None;
                self.seconds = 0.;
            }
            return;
        }
        self.seconds += dt;
        if self.seconds < 3.6 + (self.index % 3) as f32 * 0.83 {
            return;
        }
        let side_slope = slope.abs() > 14.;
        for _ in 0..CHOICES.len() {
            let (kind, _, duration) = CHOICES[self.index];
            self.index = (self.index + 1) % CHOICES.len();
            if kit.allows(kind)
                && !(matches!(kind, Laces | Brush) && side_slope)
                && (kind != Brush || dirty)
            {
                self.start(kind, duration, false);
                return;
            }
        }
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
    pub fn dirty(&self) -> bool {
        self.mud.max(self.snow) > 0.12
    }

    pub fn advance(&mut self, dt: f32, kit: Kit, e: Exposure, action: Option<Action>) {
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
        let clean = action
            .filter(|p| p.kind == Brush)
            .map_or(0., |p| p.weight());
        self.mud = (self.mud - dt * (0.003 + e.rain * 0.012 + clean * 0.48)).max(0.);
        self.snow =
            (self.snow - dt * (0.06 * (1. - e.snow) + e.rain * 0.09 + clean * 0.55)).max(0.);
        let damp = (e.sweat_l_h * 0.77 + e.rain * 0.25).clamp(0., 1.);
        self.sweat += (damp - self.sweat) * (1. - (-dt * 0.11).exp());
    }

    // The cuff and lace pulls are mutually exclusive.
    pub fn shader(&self, action: Option<Action>) -> [f32; 4] {
        let pull = action.map_or(0., |p| match p.kind {
            Sleeve => p.pull(),
            Laces => -p.pull(),
            _ => 0.,
        });
        [self.sweat, self.mud, self.snow, pull]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn idle_reacts_to_equipment_and_gives_way_to_pack_access() {
        let mut h = Habits::default();
        let k = Kit {
            cap: true,
            watch: true,
            shoes: "trail",
            ..Default::default()
        };
        assert!(k.choices().any(|id| id == "laces"));
        assert!(!k.choices().any(|id| id == "sleeve"));
        let mut seen = Vec::new();
        for _ in 0..300 {
            h.advance(0.1, k, true, 0., false);
            if let Some(a) = h.active() {
                if !seen.contains(&a.kind) {
                    seen.push(a.kind);
                }
            }
        }
        assert!(seen.contains(&Watch) && seen.contains(&Cap) && seen.contains(&View));
        assert!(h.request(k, "laces", 16.).is_err());
        h.request(k, "laces", 0.).unwrap();
        assert!(h.manual());
        h.advance(0.1, k, true, 0., false);
        let t = h.active().unwrap().t;
        h.advance(0., k, true, 0., false);
        assert_eq!(h.active().unwrap().t, t);
        h.advance(0.1, k, false, 0., false);
        assert!(h.active().is_none() && !h.manual());
        assert!(h
            .request(
                Kit {
                    occupied: true,
                    ..k
                },
                "cap",
                0.
            )
            .is_err());
    }
    #[test]
    fn footprints_load_only_the_worn_shoes_and_brushing_cleans_them() {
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
                None,
            );
        }
        assert!(w.dirty() && w.shader(None)[..3].iter().all(|v| *v > 0.15 && *v <= 1.));
        for i in 0..37 {
            w.advance(
                0.1,
                kit,
                Default::default(),
                Some(Action {
                    kind: Brush,
                    t: i as f32 / 37.,
                }),
            );
        }
        assert!(!w.dirty());
        w.advance(
            0.1,
            kit,
            Exposure {
                step: true,
                snow: 1.,
                ..Default::default()
            },
            None,
        );
        assert!(w.dirty());
        w.advance(0.1, Kit::default(), Default::default(), None);
        assert_eq!(w.shader(None), [0.; 4]);
    }
}
