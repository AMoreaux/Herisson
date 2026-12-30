//! Game surface derived at the current position. Never relax a group gate.
use super::*;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(in super::super) enum Snow {
    Bare,
    Hard,
    Fresh,
    Deep,
    Corn,
    Wet,
    Refrozen,
}

impl Snow {
    pub(in super::super) fn label(self) -> &'static str {
        match self {
            Self::Bare => "Glace vive",
            Self::Hard => "Neige dure",
            Self::Fresh => "Neige fraîche",
            Self::Deep => "Neige profonde",
            Self::Corn => "Neige transformée",
            Self::Wet => "Neige humide",
            Self::Refrozen => "Croûte de regel",
        }
    }
}

impl Environment {
    fn snow_state(self, z: f64, north: bool, sun: f64) -> Snow {
        if !self.snow(z, north) {
            return Snow::Bare;
        }
        // The zero-degree level is a proxy. Clear nights cool the surface,
        // southern slopes soften earlier. No assumption of fresh precipitation
        // above a missing weather station.
        let delta = (self.freezing_m.unwrap_or(2000.) - z) * 0.0065;
        let exposure = if north { 0.35 } else { 1. };
        let radiation = (sun / 45.).clamp(-0.4, 1.) * (1. - self.clouds);
        let warmth = delta + 5. * radiation * if sun > 0. { exposure } else { 1. };
        if warmth > 2. || (self.rain && delta > 0.) {
            Snow::Wet
        } else if self.snow_cm >= 20. && delta <= 1. {
            Snow::Deep
        } else if self.snow_cm >= 1. && delta <= 1. {
            Snow::Fresh
        } else if sun < -2. && (-2. ..=0.).contains(&warmth) {
            Snow::Refrozen
        } else if warmth > 0. {
            Snow::Corn
        } else {
            Snow::Hard
        }
    }

    pub(super) fn surface_at(self, c: terrain::Control, sun: f64) -> Option<Snow> {
        let z = f64::from(c.altitude) * 20.;
        let north = c.terrain & 128 != 0;
        (c.glacier.is_some() || c.col || (z >= 2500. && self.snow(z, north)))
            .then(|| self.snow_state(z, north, sun))
    }
}

#[test]
fn aspect_and_night_change_surface_without_altering_snow_gate() {
    let mut e = Environment {
        month: 1,
        freezing_m: Some(3000.),
        ..Default::default()
    };
    assert_eq!(e.snow_state(3000., false, -20.), Snow::Refrozen);
    assert_eq!(e.snow_state(3000., false, 40.), Snow::Wet);
    assert_eq!(e.snow_state(3000., true, 40.), Snow::Corn);
    e.snow_cm = 25.;
    assert_eq!(e.snow_state(3000., true, 40.), Snow::Deep);
    e.snow_cm = 5.;
    assert_eq!(e.snow_state(3000., true, 40.), Snow::Fresh);
    e.snow_cm = 0.;
    e.month = 8;
    assert_eq!(e.snow_state(3000., true, 40.), Snow::Bare);
}

#[derive(Clone, Copy, Debug)]
pub(in super::super) struct Walk {
    pub(in super::super) snow: Snow,
    pub(in super::super) technique: &'static str,
    pub(in super::super) speed: f64,
    pub(in super::super) glacier: bool,
    pub(in super::super) axe: bool,
    pub(in super::super) rank: f64,
    pub(in super::super) across: bool,
    pub(in super::super) tools: Tools,
}

#[derive(Clone, Copy, Debug, Default)]
pub(in super::super) struct Tools {
    pub(in super::super) screws: bool,
    pub(in super::super) probe: bool,
    pub(in super::super) haul: bool,
    boots: bool,
    gaiters: bool,
    snowshoes: bool,
}

impl Environment {
    pub(super) fn walk(
        self,
        run: &Sortie,
        sun: f64,
        rank: f64,
        pack: Option<&Pack>,
    ) -> Option<Walk> {
        let p = run.samples.last().or(run.origin.as_ref())?;
        let c = reference().control([p.x, p.y]);
        if p.h < 2500. && c.glacier.is_none() && !c.col {
            return None;
        }
        let snow = self.surface_at(c, sun)?;
        let glacier = c.glacier.is_some();
        let angle = f64::from(c.terrain & 127);
        let across =
            !run.on_trail_bed && angle >= 18. && p.slope.abs() < 0.6 * angle.to_radians().tan();
        let e = run.equip();
        let class = if glacier {
            Class::Glacier
        } else if matches!(snow, Snow::Hard | Snow::Refrozen) {
            Class::Frozen
        } else {
            Class::Snow
        };
        let spikes = e.crampons && e.usages.crampons.covers(class, Need::Crampons);
        let axe = e.piolet && e.usages.piolet.covers(class, Need::Piolet);
        let tools = pack.map_or_else(Tools::default, |pack| {
            let shoes = pack.worn("shoes");
            Tools {
                screws: axe && pack.count("broches-glace") > 0,
                probe: pack.count("sonde-neige") > 0,
                haul: self.party >= 2
                    && pack.worn("harness").is_some()
                    && pack.count("kit-mouflage") > 0,
                boots: shoes.is_some_and(|p| p.id == "bottes-alpines"),
                gaiters: shoes.is_some() && pack.count("guetres-neige") > 0,
                snowshoes: snow == Snow::Deep
                    && !glacier
                    && !c.col
                    && !e.crampons
                    && angle < 18.
                    && pack.count("raquettes-neige") > 0,
            }
        });
        let technique = if tools.snowshoes {
            "Raquettes"
        } else if p.slope < -0.15 {
            "Descente contrôlée"
        } else if across && p.slope > 0.04 {
            "Montée en lacets"
        } else if across {
            "Traversée en dévers"
        } else if snow == Snow::Deep {
            "Trace en neige profonde"
        } else if axe && angle >= 20. {
            "Appui piolet"
        } else if spikes {
            "Marche cramponnée"
        } else {
            "Pas courts"
        };
        let pace = match snow {
            Snow::Bare | Snow::Hard | Snow::Refrozen if !spikes => 0.62,
            Snow::Bare | Snow::Refrozen => 1.03,
            Snow::Deep if tools.snowshoes => 0.91,
            Snow::Deep => 0.61,
            Snow::Wet => 0.87,
            Snow::Fresh => 1.02,
            _ => 1.24,
        };
        let speed = pace
            * (1. + 0.02 * rank)
            * (1. - 0.009 * angle.min(42.))
            * if across || p.slope < -0.15 { 0.88 } else { 1. }
            * if self.party >= 2 { 0.93 } else { 1. };
        Some(Walk {
            snow,
            technique,
            speed,
            glacier,
            axe,
            rank,
            across,
            tools,
        })
    }
}

impl Walk {
    pub(in super::super) fn load(self, grade: f64) -> crate::physio::performance::ClimbingWork {
        let economy = 1. - 0.04 * self.rank;
        let balance = if self.glacier { 0.37 } else { 0.09 };
        let calves = 0.16 * (grade / 0.4).clamp(0., 1.);
        let quads = 0.20 * (-grade / 0.4).clamp(0., 1.);
        let ankles =
            if self.across { 0.12 } else { 0.04 } * if self.tools.boots { 0.6 } else { 1. };
        let sink = match self.snow {
            Snow::Deep if self.tools.snowshoes => 0.15,
            Snow::Deep => 0.32,
            Snow::Wet | Snow::Fresh => 0.14,
            _ => 0.,
        };
        let sink = if self.tools.gaiters {
            sink * 0.85
        } else {
            sink
        };
        crate::physio::performance::ClimbingWork {
            legs: (balance + calves + quads + ankles + sink) * economy,
            arms: if self.axe { 0.10 * economy } else { 0. },
            mental: (0.06 + 0.22 * f64::from(self.glacier) + 0.06 * f64::from(self.across))
                * economy,
        }
    }
}

#[test]
fn alpine_loads_scale_with_exposure_and_practice() {
    let mut walk = Walk {
        snow: Snow::Hard,
        technique: "",
        speed: 1.,
        glacier: true,
        axe: true,
        rank: 0.,
        across: false,
        tools: Tools::default(),
    };
    let flat = walk.load(0.);
    assert!(flat.arms > 0. && flat.mental > 0.);
    assert!(walk.load(0.35).legs > flat.legs && walk.load(-0.35).legs > flat.legs);
    walk.snow = Snow::Deep;
    let deep = walk.load(0.);
    assert!(deep.legs > flat.legs);
    walk.rank = 4.;
    assert!(walk.load(0.).legs < deep.legs);
}
