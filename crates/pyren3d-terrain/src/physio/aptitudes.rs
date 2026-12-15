//! Self-assessed trail skills. Level 3 is the reference for each ability.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Aptitudes {
    pub climb: u8,
    pub descent: u8,
    pub technique: u8,
    pub poles: u8,
    pub digestion: u8,
    pub heat: u8,
    pub altitude: u8,
    pub endurance: u8,
    pub recovery: u8,
}

impl Default for Aptitudes {
    fn default() -> Self {
        Self {
            climb: 3,
            descent: 3,
            technique: 3,
            poles: 3,
            digestion: 3,
            heat: 3,
            altitude: 3,
            endurance: 3,
            recovery: 3,
        }
    }
}

impl Aptitudes {
    /// Signed calibration in [-1,1], keeping neutral exactly zero.
    pub fn bias(level: u8) -> f64 {
        (f64::from(level.clamp(1, 5)) - 3.) / 2.
    }

    pub fn rows(self) -> [(&'static str, &'static str, &'static str, u8); 9] {
        [
            (
                "climb",
                "Endurance en montée",
                "Améliore la vitesse en côte et retarde la fatigue des jambes.",
                self.climb,
            ),
            (
                "descent",
                "Endurance en descente",
                "Améliore la vitesse en descente et réduit l’usure au freinage.",
                self.descent,
            ),
            (
                "technique",
                "Technique de terrain",
                "Améliore la vitesse et la concentration sur sol difficile.",
                self.technique,
            ),
            (
                "poles",
                "Maîtrise des bâtons",
                "Améliore la progression en pente avec les bâtons et préserve les bras.",
                self.poles,
            ),
            (
                "digestion",
                "Tolérance digestive",
                "Limite le ralentissement après un ravitaillement important.",
                self.digestion,
            ),
            (
                "heat",
                "Adaptation à la chaleur",
                "Préserve l’allure et réduit la charge cardiaque par temps chaud.",
                self.heat,
            ),
            (
                "altitude",
                "Acclimatation à l’altitude",
                "Limite la perte de puissance et la fatigue en altitude.",
                self.altitude,
            ),
            (
                "endurance",
                "Endurance longue durée",
                "Aide à tenir l’allure et réduit la dérive cardiaque au fil des heures.",
                self.endurance,
            ),
            (
                "recovery",
                "Récupération",
                "Accélère le retour du souffle et la récupération à faible intensité.",
                self.recovery,
            ),
        ]
    }

    pub fn set(&mut self, key: &str, level: u8) {
        let field = match key {
            "climb" => &mut self.climb,
            "descent" => &mut self.descent,
            "technique" => &mut self.technique,
            "poles" => &mut self.poles,
            "digestion" => &mut self.digestion,
            "heat" => &mut self.heat,
            "altitude" => &mut self.altitude,
            "endurance" => &mut self.endurance,
            "recovery" => &mut self.recovery,
            _ => return,
        };
        *field = if (1..=5).contains(&level) { level } else { 3 };
    }

    pub fn checked(mut self) -> Self {
        for (key, _, _, value) in self.rows() {
            self.set(key, value);
        }
        self
    }
}
