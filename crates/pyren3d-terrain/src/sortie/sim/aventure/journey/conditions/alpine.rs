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
}

impl Environment {
    pub(super) fn walk(self, run: &Sortie, sun: f64, rank: f64) -> Option<Walk> {
        let p = run.samples.last().or(run.origin.as_ref())?;
        let c = reference().control([p.x, p.y]);
        let snow = self.surface_at(c, sun)?;
        let glacier = c.glacier.is_some();
        let angle = f64::from(c.terrain & 127);
        let across = angle >= 18. && p.slope.abs() < 0.6 * angle.to_radians().tan();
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
        let technique = if p.slope < -0.15 {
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
        })
    }
}
