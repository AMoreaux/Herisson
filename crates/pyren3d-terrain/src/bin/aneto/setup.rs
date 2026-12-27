//! Build the same athlete, kit and weather for a live bib and a draft.
use super::{
    protocol::{Entry, Plan},
    Runner,
};
use pyren3d_terrain::{
    catalogue::Catalogue,
    physio::{
        aptitudes::from_level,
        hydratation::Contenant,
        materiel::{MaterielSac, Winter},
        nutrition::Form,
        profile::Profile,
        sac::{Article, CarbKind, Sac},
        thermique::{Couche, TypeCouche},
    },
    race_events::{self, history::History, Engine},
    sortie::{
        route::RouteProfile,
        sim::{realiste_for_with, Setup, SimWeather, Sortie},
        vitals::Readings,
    },
    weather::{ScenarioId, Source, WeatherSeries},
};
use serde_json::{json, Value};

const LIMIT: u32 = 12 * 3600;

pub(super) fn catalogue() -> &'static Catalogue {
    pyren3d_terrain::catalogue::bundled()
}

impl Plan {
    // Indices follow the compact list in bag(), after the two base garments.
    pub(super) fn worn_shell(&self, s: &Sortie) -> bool {
        self.worn(s, 0) && self.waterproof(s)
    }
    pub(super) fn waterproof(&self, s: &Sortie) -> bool {
        self.layer(0)
            .and_then(|i| s.rt.thermal.as_ref()?.layers.get(i))
            .is_some_and(|l| l.impermeable)
    }
    pub(super) fn layer(&self, slot: usize) -> Option<usize> {
        let packed = [self.jacket, self.fleece, self.gloves, self.insulated];
        packed[slot].then(|| 2 + packed[..slot].iter().filter(|v| **v).count())
    }
    pub(super) fn worn(&self, s: &Sortie, slot: usize) -> bool {
        self.layer(slot)
            .and_then(|i| s.rt.thermal.as_ref()?.layers.get(i))
            .is_some_and(|l| l.worn)
    }
    pub(super) fn bag(&self, gear: &mut MaterielSac) -> Sac {
        let layer = |nom: &str, type_couche, masse_g, worn: bool| Couche {
            nom: nom.into(),
            type_couche,
            masse_g,
            impermeable: type_couche == TypeCouche::Veste,
            coupe_vent: type_couche == TypeCouche::Veste,
            portee_au_depart: worn,
            clo: None,
            copie: Default::default(),
        };
        let mut vetements = vec![
            layer("Maillot", TypeCouche::MaillotLong, 150., true),
            layer("Short", TypeCouche::Short, 100., true),
        ];
        if self.jacket {
            vetements.push(layer("Veste", TypeCouche::Veste, 200., false));
        }
        if self.fleece {
            vetements.push(layer("Polaire", TypeCouche::Polaire, 250., false));
        }
        if self.gloves {
            let mut gloves = layer("Gants", TypeCouche::Autre, 50., false);
            gloves.clo = Some(0.05);
            vetements.push(gloves);
        }
        if let Some(kit) = &self.kit {
            let cat = catalogue();
            let rev = &cat.revision;
            let mut bag = Sac::default();
            // The first three slots keep their legacy positions. Insulation is last.
            let mut insulation = None;
            for pick in kit {
                let Some(a) = cat.get(&pick.id) else { continue };
                if let Some(mut food) = a.to_article(rev) {
                    food.quantite = pick.qty;
                    bag.articles.push(food);
                } else if let Some(mut water) = a.to_contenant(rev) {
                    water.quantite = pick.qty;
                    bag.contenants.push(water);
                } else if let Some((item, row)) = a.to_item_sac(rev) {
                    *gear.get_mut(item) = row;
                } else if let (Some(mut garment), Some(info)) = (a.to_couche(rev), &a.vetement) {
                    garment.portee_au_depart = info.couche == "base";
                    match info.couche.as_str() {
                        "base" => vetements[0] = garment,
                        "isolante" => insulation = Some(garment),
                        other => {
                            let slot = usize::from(other == "intermediaire");
                            if let Some(i) = self.layer(slot) {
                                vetements[i] = garment;
                            }
                        }
                    }
                }
            }
            vetements.extend(insulation);
            bag.vetements = vetements;
            return bag;
        }
        let food = |name: &str, qty, grams, carbs| Article {
            nom: name.into(),
            quantite: qty,
            masse_g_par_portion: grams,
            glucides_g_par_portion: carbs,
            kind: CarbKind::GlucoseFructose,
            copie: Default::default(),
        };
        Sac {
            contenants: vec![Contenant {
                nom: "Flasque".into(),
                contenance_l: 0.5,
                quantite: self.flasks,
                masse_vide_g: Some(30.),
                plein_au_depart: true,
                filtre: false,
                copie: Default::default(),
            }],
            articles: vec![
                food("Gel", self.gels, 32., 25.),
                food("Barre", self.bars, 45., 30.),
                food("Compote", self.purees, 90., 15.),
            ],
            vetements,
            ..Sac::default()
        }
    }
}

fn race_weather(entry: &Entry) -> SimWeather {
    let id = match entry.weather.as_deref() {
        Some("heat") => ScenarioId::Chaud,
        _ => ScenarioId::BeauFroid,
    };

    // Shift the actual archive for every bib and for the briefing. Historical
    // races keep the original 11:15 start in the archived scenario.
    if entry.evolving {
        let delay = if entry.weather.as_deref() == Some("variable") {
            entry
                .event_config
                .map_or(0, race_events::Config::shower_delay)
        } else {
            0
        };
        SimWeather::Series(
            WeatherSeries::scenario(ScenarioId::AverseOrageuse, -40500 + delay).into(),
        )
    } else {
        SimWeather::Fixed {
            values: id.scenario().values,
            source: Source::Scenario(id),
        }
    }
}

pub(super) fn briefing(route: &RouteProfile, entry: &Entry) -> Value {
    use pyren3d_terrain::physio::materiel::{route_need, Need, RoutePoint};
    let pts = route
        .pts
        .iter()
        .map(|p| RoutePoint {
            ground: p.ground,
            h: p.h,
        })
        .collect::<Vec<_>>();
    let wx = race_weather(entry).values_at(0.);
    let need = route_need(&pts, wx.as_ref().map(|w| &w.0)).max();
    json!({"crampons":need.requires(),"piolet":need==Need::Piolet})
}

impl Entry {
    pub(super) fn setup(&self) -> Setup {
        Setup {
            weather: race_weather(self),
            ghost: true,
            ..Setup::default()
        }
    }
}

impl Runner {
    pub(super) fn new(route: &RouteProfile, entry: Entry) -> Self {
        let mut profile: Profile = serde_json::from_value(json!({
            "mass_kg":70., "vo2max":50., "hr_max":190., "hr_rest":50.
        }))
        .unwrap();
        if let Some(a) = &entry.ability {
            profile.vo2max = a.vo2;
            profile.aptitudes.climb = from_level(a.climb);
            profile.aptitudes.descent = from_level(a.descent);
            profile.aptitudes.technique = from_level(a.technique);
            profile.aptitudes.endurance = from_level(a.endurance);
        }
        let plan = &entry.plan;
        let mut gear = MaterielSac::default();
        gear.batons.emporte = plan.poles;
        let bag = plan.bag(&mut gear);
        gear.batons.taille_cm = plan.height_cm;
        // Legacy plans have no technical equipment selector. Include the mass
        // and timed gestures of standard equipment on winter routes only.
        if plan.kit.is_none() && route.pts.iter().any(|p| p.ground.winter != Winter::None) {
            gear.crampons.emporte = true;
            gear.piolet.emporte = true;
        }
        let rt = realiste_for_with(&profile, &bag, &gear);
        let mut run = Sortie::new(rt, Some(route.clone()), entry.setup());
        run.legacy_slow_walk = entry.legacy_slow_walk;
        run.rt.legacy_legs = !entry.leg_recovery;
        run.rt.legacy_arms = !entry.arm_recovery;
        run.rt.legacy_poles = !entry.uphill_poles;
        run.rt.legacy_support = true;
        if !entry.drift_recovery {
            run.rt.drift_rest = pyren3d_terrain::physio::model::DriftRest::Legacy;
        }
        run.lamp_kg = match plan.light {
            Some(light) => f64::from(light.grams) / 1000.,
            None if plan.lamp => 0.09,
            None => 0.,
        };
        if plan.kit.is_none() {
            for (item, form) in
                run.rt
                    .fuel
                    .stock
                    .iter_mut()
                    .zip([Form::Gel, Form::Solid, Form::Puree])
            {
                item.portion.form = form;
            }
        }
        // On multi-day circuits the normal hydration policy supplements
        // manual sips. Short races remain entirely marker-driven.
        if !route.circuit {
            run.drink_interval_s = Some(0);
        }
        run.manual_layers = true;
        if let Some(t) = &mut run.rt.thermal {
            t.shell_cooling = plan.weather_policy.is_some_and(|p| p.clearing.is_some());
        }
        run.scripted_pace = true;
        run.planned_poles = Some(false);
        run.start(true, [0., 0., route.pts[0].h]);
        run.trace.set_sector_ends(entry.sector_ends.clone());
        run.rt.control.set_intensity(plan.climb);
        let mut runner = Self {
            limit: entry.limit_s.unwrap_or(LIMIT).clamp(LIMIT, 150 * 3600),
            refill: plan.refill,
            cup: plan.cup,
            banana: plan.banana,
            rest: plan.rest,
            run,
            commands: vec![],
            trace: vec![0],
            measurements: Vec::new(),
            readings: Readings::default(),
            aid: None,
            summit: None,
            summit_m: entry.summit.map(f64::from).unwrap_or_else(|| {
                route
                    .pts
                    .iter()
                    .max_by(|a, b| a.h.total_cmp(&b.h))
                    .unwrap()
                    .d
            }),
            battery: plan.light.map(race_events::Headlamp::new),
            incidents: entry
                .event_config
                .map(|config| Engine::new(config).with_manual_decisions(plan.manual_decisions)),
            entry,
            final_km: route.pts.last().unwrap().d - 1000.,
            next_effort: 0,
            next_event: 0,
            pending_layers: [None; 4],
            lamp: false,
            lamp_changes: Vec::new(),
            history: History::default(),
            banana_at: None,
            missed: 0,
            stop: 0,
        };
        runner.follow_plan();
        runner
    }
}
