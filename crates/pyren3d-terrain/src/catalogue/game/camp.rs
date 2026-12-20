//! Fictional bivouac specifications for shelter setup, sleep and cooking.
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum CampGear {
    Tente {
        montage_min: u8,
        vent_kmh: u8,
        pluie_mm: u16,
    },
    Tarp {
        montage_min: u8,
        pluie_mm: u16,
    },
    Duvet {
        confort_c: i8,
    },
    Matelas {
        isolation_r: u8,
    },
    Ration {
        glucides_g: u8,
        cuisson_min: u8,
    },
    Rechaud {
        gaz_g_par_repas: u8,
    },
    Gaz {
        gaz_g: u16,
    },
    Allumettes {
        allumages: u16,
    },
    Briquet {
        allumages: u16,
    },
    Lanterne {
        autonomie_h: u16,
    },
}

impl CampGear {
    pub(crate) fn setup_seconds(&self) -> Option<u32> {
        match self {
            Self::Tente { montage_min, .. } | Self::Tarp { montage_min, .. } => {
                Some(u32::from(*montage_min) * 60)
            }
            _ => None,
        }
    }

    pub fn consumable(&self) -> bool {
        matches!(
            self,
            Self::Ration { .. } | Self::Gaz { .. } | Self::Allumettes { .. }
        )
    }

    pub(super) fn description(&self) -> String {
        match self {
            Self::Tente {
                montage_min,
                vent_kmh,
                pluie_mm,
            } => format!(
                "Montage {montage_min} min · Vent {vent_kmh} km/h · Imperméabilité {pluie_mm} mm"
            ),
            Self::Tarp {
                montage_min,
                pluie_mm,
            } => format!("Montage {montage_min} min · Imperméabilité {pluie_mm} mm"),
            Self::Duvet { confort_c } => format!("Confort {confort_c} °C"),
            Self::Matelas { isolation_r } => format!("Isolation R {isolation_r}"),
            Self::Ration {
                glucides_g,
                cuisson_min,
            } => format!("{glucides_g} g de glucides · Cuisson {cuisson_min} min de jeu"),
            Self::Rechaud { gaz_g_par_repas } => format!("{gaz_g_par_repas} g de gaz par repas"),
            Self::Gaz { gaz_g } => format!("{gaz_g} g de gaz · Pour les deux réchauds"),
            Self::Allumettes { allumages } | Self::Briquet { allumages } => {
                format!("{allumages} allumages")
            }
            Self::Lanterne { autonomie_h } => {
                format!("Autonomie {autonomie_h} h · Éclairage du camp")
            }
        }
    }
}
