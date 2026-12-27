//! Real-time idle animation and marks left on the current outfit.
//! Only a manual gesture and its phase may be visible to passing walkers.
use pyren3d_terrain::trail_mode::skeleton::habit::{Action, Habit};
use Habit::*;

#[derive(Default, Clone, Copy)]
pub struct Kit {
    pub straps: bool,
    pub poles: bool,
    pub helmet: bool,
    pub cap: bool,
    pub watch: bool,
    pub sleeves: bool,
    pub shirt: &'static str,
    pub shoes: &'static str,
    pub occupied: bool,
    pub spikes: bool,
}

const CHOICES: [(Habit, &str, f32); 15] = [
    (Watch, "watch", 2.9),
    (Cap, "cap", 2.4),
    (View, "view", 3.9),
    (Sleeve, "sleeve", 3.2),
    (Laces, "laces", 4.5),
    (Scratch, "scratch", 2.5),
    (Brush, "brush", 3.7),
    (Stretch, "stretch", 4.2),
    (Yawn, "yawn", 3.1),
    (Recover, "recover", 5.2),
    (Warm, "warm", 3.6),
    (Straps, "straps", 2.5),
    (Poles, "poles", 3.0),
    (Helmet, "helmet", 2.9),
    (Gloves, "gloves", 3.5),
];

impl Kit {
    fn allows(self, k: Habit) -> bool {
        if self.occupied {
            return k == View || (k == Poles && self.poles);
        }
        match k {
            Watch => self.watch,
            Sleeve | Gloves => self.sleeves,
            Straps => self.straps,
            Helmet => self.helmet,
            Poles => self.poles,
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
    ascent: f32,
    cold: bool,
    tired: bool,
    cuffs: bool,
    shirt: &'static str,
}

impl Habits {
    // A hard climb must last several seconds. A single steep triangle
    // should never trigger a whole recovery animation.
    pub fn observe(&mut self, dt: f32, moving: bool, climbing: bool, tired: bool, cold: bool) {
        if dt <= 0. {
            return;
        }
        self.cold = cold;
        self.tired = tired;
        if moving {
            let rate = if climbing { 1. } else { -2. };
            self.ascent = (self.ascent + rate * dt.min(0.15)).clamp(0., 6.);
        }
    }

    /// The cuffs are part of the current long sleeves. Only commit the
    /// reversible visual toggle once both hands finish.
    pub fn cuffs(&self) -> u8 {
        let mask = if self.cuffs { 3 } else { 0 };
        match self.action {
            Some(Action { kind: Gloves, t }) if t > 0.67 => mask ^ 3,
            Some(Action { kind: Gloves, t }) if t > 0.33 => mask ^ 1,
            _ => mask,
        }
    }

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
        if self.shirt != kit.shirt || !kit.sleeves {
            self.shirt = kit.shirt;
            self.cuffs = false;
        }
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
            self.ascent = 0.;
            if action.t >= 1. {
                if action.kind == Gloves {
                    self.cuffs = !self.cuffs;
                }
                self.action = None;
                self.seconds = 0.;
            }
            return;
        }
        let recovery = std::mem::take(&mut self.ascent) >= 3.;
        if recovery && kit.allows(Recover) && slope.abs() <= 20. {
            self.start(Recover, 5.2, false);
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
            if !matches!(kind, Gloves | Helmet | Poles | Straps | Recover)
                && (kind != Warm || self.cold)
                && (kind != Yawn || self.tired)
                && kit.allows(kind)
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

impl Habits {
    pub(crate) fn public_gesture(&self) -> Option<(&'static str, f32)> {
        let action = self.active().filter(|_| self.manual())?;
        let (_, name, _) = CHOICES
            .into_iter()
            .find(|&(kind, ..)| kind == action.kind)?;
        Some((name, action.t))
    }
}

impl Kit {
    pub(crate) fn public_action(self, name: &str) -> Option<(Habit, f32)> {
        let (kind, _, duration) = CHOICES.into_iter().find(|&(_, id, _)| id == name)?;
        // The small watch and helmet are not part of legacy public looks.
        // Show the wrist / head gesture without inventing a model or exposing
        // another equipment identifier.
        (self.allows(kind) || (!self.occupied && matches!(kind, Watch | Helmet)))
            .then_some((kind, duration))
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
    fn recovery_needs_a_real_climb_and_gloves_require_both_cuffs() {
        let mut h = Habits::default();
        let k = Kit {
            shirt: "shell",
            sleeves: true,
            ..Default::default()
        };
        for _ in 0..35 {
            h.observe(0.1, true, true, false, false);
            h.advance(0.1, k, false, 15., false);
        }
        h.advance(0.1, k, true, 12., false);
        assert_eq!(h.active().unwrap().kind, Recover);
        h.request(k, "gloves", 0.).unwrap();
        for _ in 0..16 {
            h.advance(0.1, k, true, 0., false);
        }
        assert_eq!(h.cuffs(), 1);
        h.advance(0.1, k, false, 0., false);
        assert_eq!(h.cuffs(), 0);
        h.request(k, "gloves", 0.).unwrap();
        for _ in 0..36 {
            h.advance(0.1, k, true, 0., false);
        }
        assert_eq!(h.cuffs(), 3);
        h.advance(0.1, Kit::default(), true, 0., false);
        assert_eq!(h.cuffs(), 0);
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
