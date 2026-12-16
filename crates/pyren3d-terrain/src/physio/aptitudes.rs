//! Self-assessed trail skills. Score 50 is the reference for each ability.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Aptitudes {
    #[serde(with = "stored")]
    pub climb: u8,
    #[serde(with = "stored")]
    pub descent: u8,
    #[serde(with = "stored")]
    pub technique: u8,
    #[serde(with = "stored")]
    pub poles: u8,
    #[serde(with = "stored")]
    pub digestion: u8,
    #[serde(with = "stored")]
    pub heat: u8,
    #[serde(with = "stored")]
    pub altitude: u8,
    #[serde(with = "stored")]
    pub endurance: u8,
    #[serde(with = "stored")]
    pub recovery: u8,
}

impl Default for Aptitudes {
    fn default() -> Self {
        Self {
            climb: 50,
            descent: 50,
            technique: 50,
            poles: 50,
            digestion: 50,
            heat: 50,
            altitude: 50,
            endurance: 50,
            recovery: 50,
        }
    }
}

// Keep the existing profile and sports provider scale on the wire. One point
// is 0.04 there. Integer levels still serialize exactly as in old profiles.
pub fn from_level(level: f64) -> u8 {
    if (1.0..=5.0).contains(&level) {
        ((level - 1.) * 25.).round() as u8
    } else {
        50
    }
}

mod stored {
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(score: &u8, serializer: S) -> Result<S::Ok, S::Error> {
        if score.is_multiple_of(25) {
            serializer.serialize_u8(1 + score / 25)
        } else {
            serializer.serialize_f64((25. + f64::from(*score)) / 25.)
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<u8, D::Error> {
        f64::deserialize(deserializer).map(super::from_level)
    }
}

impl Aptitudes {
    /// Signed calibration in [-1,1], keeping neutral exactly zero.
    pub fn bias(level: u8) -> f64 {
        (f64::from(level.min(100)) - 50.) / 50.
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
        *field = if level <= 100 { level } else { 50 };
    }

    pub fn checked(mut self) -> Self {
        for (key, _, _, value) in self.rows() {
            self.set(key, value);
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scores_round_trip_and_keep_the_original_calibration() {
        for score in 0..=100 {
            let mut a = Aptitudes::default();
            for (key, _, _, _) in a.rows() {
                a.set(key, score);
            }
            let json = serde_json::to_string(&a).unwrap();
            assert_eq!(serde_json::from_str::<Aptitudes>(&json).unwrap(), a);
            assert_eq!(Aptitudes::bias(score), (f64::from(score) - 50.) / 50.);
        }
        for level in 1..=5 {
            let old = serde_json::json!({"endurance": level});
            let a = serde_json::from_value::<Aptitudes>(old).unwrap();
            assert_eq!(a.climb, 50);
            assert_eq!(Aptitudes::bias(a.endurance), (f64::from(level) - 3.) / 2.);
        }
    }
}
