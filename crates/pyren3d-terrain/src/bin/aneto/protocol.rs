//! Private newline-delimited JSON contract. Entry and decision names also
//! occur in saved MessagePack checkpoints and must remain replay compatible.
use pyren3d_terrain::race_events::{self, Choice, InjuryChoice, WeatherChoice};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub(super) const ENGINE: u32 = 180;
pub(super) const VERSION: u32 = 1;

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Effort {
    pub(super) m: u32,
    pub(super) pace: u8,
}

#[derive(Deserialize, PartialEq, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
    Drink,
    Eat,
    Bar,
    Puree,
    Portion,
    InsulatedOn,
    InsulatedOff,
    FleeceOn,
    FleeceOff,
    GlovesOn,
    GlovesOff,
    LampOn,
    LampEcoOn,
    LampStandardOn,
    LampPowerOn,
    LampOff,
    PolesOn,
    PolesOff,
    JacketOn,
    JacketOff,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Scheduled {
    pub(super) m: u32,
    pub(super) kind: Kind,
    #[serde(default)]
    pub(super) index: usize,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Timeline {
    pub(super) efforts: Vec<Effort>,
    pub(super) events: Vec<Scheduled>,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Pick {
    pub(super) id: String,
    pub(super) qty: u32,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Plan {
    #[serde(default, rename = "manualDecisions")]
    pub(super) manual_decisions: bool,
    pub(super) light: Option<race_events::LightPlan>,
    #[serde(rename = "weatherPolicy")]
    pub(super) weather_policy: Option<race_events::WeatherPolicy>,
    #[serde(rename = "injuryPolicy")]
    pub(super) injury_policy: Option<InjuryChoice>,
    #[serde(rename = "crampPolicy")]
    pub(super) cramp_policy: Option<race_events::CrampChoice>,
    #[serde(rename = "blisterPolicy")]
    pub(super) blister_policy: Option<InjuryChoice>,
    #[serde(rename = "digestPolicy")]
    pub(super) digest_policy: Option<Choice>,
    #[serde(rename = "heightCm")]
    pub(super) height_cm: Option<f64>,
    pub(super) kit: Option<Vec<Pick>>,
    #[serde(default)]
    pub(super) insulated: bool,
    pub(super) timeline: Option<Timeline>,
    pub(super) flasks: u32,
    pub(super) gels: u32,
    #[serde(default)]
    pub(super) bars: u32,
    #[serde(default)]
    pub(super) purees: u32,
    #[serde(default)]
    pub(super) fleece: bool,
    #[serde(default)]
    pub(super) gloves: bool,
    #[serde(default)]
    pub(super) lamp: bool,
    #[serde(default)]
    pub(super) cup: bool,
    #[serde(default)]
    pub(super) banana: bool,
    #[serde(default)]
    pub(super) rest: bool,
    pub(super) poles: bool,
    pub(super) jacket: bool,
    pub(super) climb: u8,
    pub(super) descent: u8,
    pub(super) refill: bool,
    #[serde(default)]
    pub(super) finish: u8,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Ability {
    pub(super) vo2: f64,
    pub(super) climb: f64,
    pub(super) descent: f64,
    pub(super) technique: f64,
    pub(super) endurance: f64,
}
#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Entry {
    pub(super) id: String,
    #[serde(default, rename = "legacySlowWalk")]
    pub(super) legacy_slow_walk: bool,
    #[serde(default, rename = "driftRecovery")]
    pub(super) drift_recovery: bool,
    #[serde(default, rename = "legRecovery")]
    pub(super) leg_recovery: bool,
    #[serde(default, rename = "armRecovery")]
    pub(super) arm_recovery: bool,
    #[serde(default, rename = "uphillPoles")]
    pub(super) uphill_poles: bool,
    pub(super) route: Option<String>,
    pub(super) limit_s: Option<u32>,
    pub(super) weather: Option<String>,
    #[serde(rename = "eventConfig")]
    pub(super) event_config: Option<race_events::Config>,
    pub(super) aid: Option<u32>,
    pub(super) summit: Option<u32>,
    #[serde(rename = "sectorEnds", default)]
    pub(super) sector_ends: Vec<u32>,
    #[serde(default)]
    pub(super) dark: Vec<[u32; 2]>,
    pub(super) plan: Plan,
    pub(super) ability: Option<Ability>,
    #[serde(default)]
    pub(super) evolving: bool,
}

#[derive(Deserialize, PartialEq, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Action {
    Cramp,
    Injury,
    Weather,
    Digestion,
    LampMode,
    SwapBattery,
    Lamp,
    Pace,
    Refill,
    Cup,
    Rest,
    Banana,
    Drink,
    Portion,
    Eat,
    Bar,
    Puree,
    Jacket,
    Fleece,
    Gloves,
    Insulated,
    Poles,
    // Preserve the full index of an unsupported journal action in the reply.
    #[serde(other)]
    Unknown,
}

#[derive(Deserialize, PartialEq, Clone, Serialize)]
pub(super) struct Decision {
    pub(super) at: u32,
    pub(super) action: Action,
    pub(super) value: u8,
    pub(super) episode: Option<usize>,
    pub(super) choice: Option<Choice>,
    #[serde(rename = "weatherChoice")]
    pub(super) weather_choice: Option<WeatherChoice>,
    #[serde(rename = "injuryChoice")]
    pub(super) injury_choice: Option<InjuryChoice>,
    #[serde(rename = "crampChoice")]
    pub(super) cramp_choice: Option<race_events::CrampChoice>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    #[serde(rename = "protocolVersion")]
    pub(super) protocol_version: Option<u32>,
    #[serde(default)]
    pub(super) briefing: bool,
    #[serde(default)]
    pub(super) forecast: bool,
    #[serde(default, rename = "saveCheckpoint")]
    pub(super) save_checkpoint: bool,
    #[serde(default, rename = "reportWork")]
    pub(super) report_work: bool,
    #[serde(default, rename = "checkpointAt")]
    pub(super) checkpoint_at: u32,
    pub(super) checkpoint: Option<Value>,
    #[serde(rename = "profileKey")]
    pub(super) profile_key: Option<String>,
    pub(super) profile: Option<Vec<[i32; 5]>>,
    pub(super) entry: Entry,
    pub(super) elapsed: u32,
    pub(super) commands: Vec<Decision>,
}

impl Request {
    // Check the whole envelope before selecting a profile or taking a warm runner.
    // Standalone calibration scripts omit the protocol version.
    pub(super) fn valid(&self) -> bool {
        if self.protocol_version.is_some_and(|v| v != VERSION) || (self.forecast && self.briefing) {
            return false;
        }
        if self.briefing || self.forecast {
            return self.commands.is_empty()
                && self.checkpoint.is_none()
                && self.checkpoint_at == 0
                && !self.save_checkpoint
                && !self.report_work;
        }
        self.checkpoint_at <= self.elapsed
            && (self.checkpoint_at == 0 || self.checkpoint.is_none())
            && self.commands.last().is_none_or(|d| d.at <= self.elapsed)
            && self
                .commands
                .windows(2)
                .all(|pair| pair[0].at <= pair[1].at)
    }
}
