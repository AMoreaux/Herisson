use super::*;
use crate::aventure::{
    pack::{
        night::{Night, Summary},
        Pack,
    },
    start_with_profile, HutNight, HutService, SPEED,
};
use crate::physio::{model::Surface, performance::Fatigue, session::Session};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Nap,
    Sleep,
    Recovery,
}

#[derive(PartialEq, Eq)]
enum Departure {
    Camp(u32),
    Sleep,
    Recovery,
}

pub(in crate::sortie::sim::aventure) enum ProjectedNight {
    Camp(u32, f64, Option<crate::physio::thermique::ThermalWeather>),
    Hut(HutNight),
}

impl Kind {
    fn duration(self) -> f64 {
        match self {
            Self::Nap => 20. * 60. / SPEED,
            Self::Sleep => HutNight::duration(8),
            Self::Recovery => 120.,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Rest {
    #[serde(default)]
    breakfast: bool,
    #[serde(default)]
    clock: bool,
    kind: Kind,
    remaining: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hours: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    camp: Option<Night>,
}

// Old checkpoints counted 15 real seconds per hour and 30 per nap. Preserve
// the time actually played (and the corresponding bivouac observations), not
// a percentage of the old timer. A second reload must not convert it again.
pub(super) fn restore_rest<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Rest>, D::Error> {
    let mut rest = Option::<Rest>::deserialize(deserializer)?;
    if let Some(r) = rest.as_mut().filter(|r| !r.clock) {
        let old = match r.kind {
            Kind::Sleep => 15. * f64::from(r.hours.unwrap_or(8)),
            Kind::Nap => 30.,
            Kind::Recovery => 120.,
        };
        if !(r.remaining > 0. && r.remaining <= old) {
            return Err(serde::de::Error::custom("Durée de repos invalide."));
        }
        r.remaining = r.duration() - (old - r.remaining);
        r.clock = true;
    }
    Ok(rest)
}

impl Rest {
    fn new(kind: Kind) -> Self {
        Self {
            kind,
            breakfast: false,
            clock: true,
            remaining: kind.duration(),
            hours: None,
            camp: None,
        }
    }
    fn duration(&self) -> f64 {
        self.hours.map_or(self.kind.duration(), HutNight::duration)
    }

    pub(super) fn valid(&self) -> bool {
        self.remaining > 0.
            && self.remaining <= self.duration()
            && self.hours.is_none_or(|h| {
                self.kind == Kind::Sleep && self.camp.is_none() && (4..=8).contains(&h)
            })
            && self.camp.as_ref().is_none_or(|night| {
                matches!(self.kind, Kind::Sleep | Kind::Nap)
                    && night.valid((self.kind.duration() - self.remaining) * SPEED)
            })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Report {
    // Only the immediate wake screen can confirm a meal was served. Keep the
    // checkpoint and historical reports independent of this notification.
    #[serde(skip)]
    hut_wake: Option<HutWake>,
    #[serde(default, skip_serializing_if = "disciplines::Disciplines::empty")]
    xp: disciplines::Disciplines,
    at: f64,
    distance_m: f64,
    ascent_m: f64,
    descent_m: f64,
    elapsed_s: u32,
    active_s: u64,
    earned: u64,
    #[serde(default)]
    return_paid: u64,
    #[serde(default)]
    return_lost: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    progress: Option<Progress>,
    fee: u64,
    cause: String,
    assisted: bool,
    #[serde(default)]
    died: bool,
    fatigue: Fatigue,
    water_deficit_l: f64,
    glycogen_g: f64,
    carried_kg: f64,
    #[serde(default)]
    incidents: Vec<events::Record>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    camp: Option<Summary>,
}

#[derive(Clone, Copy, Debug, Serialize)]
struct HutWake {
    hours: u8,
    breakfast: bool,
    dry: bool,
}

impl Report {
    // Derive the marker for old saves too, without changing replay payloads.
    // Stationary training can earn XP, and camps have their own rules.
    fn rest_only(&self) -> bool {
        !self.died
            && !self.assisted
            && self.camp.is_none()
            && self.active_s == 0
            && self.distance_m == 0.
            && self.xp.empty()
            && self.return_paid == 0
            && self.incidents.is_empty()
    }

    pub(super) fn view(&self) -> Value {
        let mut row = json!(self);
        if self.rest_only() {
            row["restOnly"] = json!(true);
        }
        if let Some(wake) = self.hut_wake {
            row["hutWake"] = json!(wake);
        }
        row
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    before: Aptitudes,
    after: Aptitudes,
    vo2_before: f64,
    vo2_after: f64,
}

fn position(run: &Sortie) -> [f64; 3] {
    let point = run
        .samples
        .last()
        .or(run.origin.as_ref())
        .expect("started adventure");
    [point.x, point.y, point.h]
}

pub(super) const SOS_SECONDS: f64 = 60.;

// The ordinary sleeping step already recovers arms and leg damage at twice
// the standing rate. Weight the sleep benefit by shelter quality as it occurs
// so an early wake and a completed night use the same muscle recovery.
struct SleepLoads {
    peripheral: f64,
    damage: f64,
    eccentric: f64,
    arms: crate::physio::performance::ArmLoads,
}

impl SleepLoads {
    fn before(run: &Sortie) -> Self {
        Self {
            peripheral: run.rt.endurance.peripheral,
            damage: run.rt.resilience.damage,
            eccentric: run.rt.state.ecc_m,
            arms: run.rt.arms,
        }
    }

    fn apply(self, run: &mut Sortie, quality: u32, dt: f64) {
        let rt = &mut run.rt;
        let q = f64::from(quality) / 100.;
        let hours = dt / 3600.;
        let rested = self.peripheral * (-hours * q / 4.).exp2();
        rt.endurance.peripheral = rt.endurance.peripheral.min(rested);
        if quality < 100 {
            rt.resilience.damage = self.damage;
            rt.state.ecc_m = self.eccentric;
            rt.recover_leg_damage(dt * (1. + q), false);
            rt.arms = self.arms;
            rt.arms.recover(hours * (1. + q));
        }
    }
}

impl Journey {
    pub fn distress(&self, run: &Sortie) -> Value {
        self.distress_cause(run).map_or(
            Value::Null,
            |cause| json!({"cause":cause,"remaining":self.distress_s.unwrap_or(SOS_SECONDS)}),
        )
    }

    /// Only foreground, unpaused seconds count. Never catch up on reload.
    pub fn advance_distress(&mut self, run: &Sortie, dt: f64) -> bool {
        if self.distress_cause(run).is_none() {
            return false;
        }
        let left = self.distress_s.get_or_insert(SOS_SECONDS);
        if dt.is_finite() && dt > 0. {
            *left = (*left - dt).max(0.);
        }
        *left == 0.
    }

    pub fn respawn(
        &mut self,
        run: &mut Sortie,
        pos: [f64; 3],
        pack: &mut Pack,
    ) -> Result<(), &'static str> {
        let cause = self
            .distress_cause(run)
            .filter(|_| self.distress_s == Some(0.))
            .ok_or("Délai des secours non écoulé.")?;
        let mut next = start_with_profile(
            pos,
            run.scene_unix_s(),
            run.setup.weather.clone(),
            run.rt.profile.as_ref().expect("Aventure profile"),
        );
        let mut saved = pack.clone();
        saved.after_death(&mut next)?;
        let lost = std::mem::take(&mut self.drops);
        self.fraction = 0;
        self.finish(run, Some(cause), lost, None);
        self.rest_fraction = 0.;
        self.rest = None;
        *run = next;
        *pack = saved;
        Ok(())
    }

    // Aventure alone spans successive outings. Transfer only absorbed,
    // unspent carbohydrate, never a second credit for the same portion.
    pub(super) fn replenish(run: &mut Sortie, seconds: f64) {
        let rt = &mut run.rt;
        let space = (rt.engine.athlete.glycogen0_g - rt.state.glycogen_g).max(0.);
        let rate = rt.engine.params.alimentation.plafond_glucose_g_h;
        let stored = rt
            .state
            .dietary
            .available_g
            .min(space)
            .min(rate * seconds / 3600.);
        rt.state.dietary.available_g -= stored;
        rt.state.glycogen_g += stored;
    }

    fn absorb_at_rest(run: &mut Sortie, seconds: f64) {
        let rt = &mut run.rt;
        let before = rt.fuel.absorbed_g;
        let transit = rt.nutrition.transit(0., 0.);
        rt.fuel
            .tick_transit(&rt.engine.params.alimentation, seconds, transit);
        rt.state.dietary.available_g += rt.fuel.absorbed_g - before;
        if let Some(h) = rt.hydration.as_mut() {
            h.absorb(&rt.engine.params.hydratation, 0., seconds, transit);
            rt.nutrition.balance_l = h.balance_l();
        }
    }

    /// Only unplayed wall time counts. Ignore brief reloads and network jitter.
    /// Keep even a months-old save bounded to eight simulated hours, in small
    /// steps because the stomach load controls the next absorption rate.
    pub fn recover_absence(&mut self, run: &mut Sortie, wall_s: f64, indoors: bool) -> bool {
        if !wall_s.is_finite()
            || wall_s < crate::aventure::MIN_ABSENCE_S
            || self.resting()
            || self.on_climb()
            || run.rt.mods.swimming
            || self.distress_cause(run).is_some()
            || run.phase != Phase::Running
        {
            return false;
        }
        let pos = position(run);
        let tolerance = run
            .rt
            .profile
            .as_ref()
            .map_or(0., |p| Aptitudes::bias(p.aptitudes.digestion));
        self.outing.z2_s = 0;
        self.outing.low_breath = false;
        let mut left = (wall_s * SPEED).min(8. * 3600.);
        while left > 0. {
            let dt = left.min(15.);
            Self::absorb_at_rest(run, dt);
            if indoors {
                Self::replenish(run, dt);
            }
            let rt = &mut run.rt;
            rt.nutrition
                .recover(&rt.fuel, rt.hydration.as_ref(), &rt.strategy, tolerance, dt);
            run.last_readout = Some(rt.recover_standing(pos, dt));
            left -= dt;
        }
        self.events.after_absence(run);
        true
    }

    pub(super) fn completed_outings(&self) -> u32 {
        let rests = self.history.iter().filter(|r| r.rest_only()).count();
        self.completed.saturating_sub(rests as u32)
    }

    /// Keep a recovery-only night on the wake screen and in the journal,
    /// without hiding the previous outing from the keeper.
    pub fn last_stage(&self) -> Option<Value> {
        self.history
            .iter()
            .rev()
            .find(|r| !r.rest_only())
            .map(Report::view)
    }

    /// Full bivouac nights only. The viewer can sample the current stage
    /// and elapsed rest seconds without running a second clock.
    pub fn camp_sleep(&self) -> Option<(u32, f64)> {
        let r = self.rest.as_ref()?;
        (r.kind == Kind::Sleep && r.camp.is_some())
            .then(|| (self.completed, r.kind.duration() - r.remaining))
    }

    pub fn rest_remaining(&self) -> Option<f64> {
        self.rest.as_ref().map(|r| r.remaining)
    }

    pub fn rest_duration(&self) -> Option<f64> {
        self.rest.as_ref().map(Rest::duration)
    }

    pub fn rest_info(&self) -> Value {
        // The verification protocol only exposes the timer.
        self.rest.as_ref().map_or(
            Value::Null,
            |r| json!({"kind":r.kind,"remaining":r.remaining}),
        )
    }

    pub fn recovery_cause(&self) -> Option<&str> {
        self.rest.as_ref().filter(|r| r.kind == Kind::Recovery)?;
        self.history.last().map(|r| r.cause.as_str())
    }

    pub fn sleeping(&self) -> bool {
        self.rest.as_ref().is_some_and(|r| r.kind == Kind::Sleep)
    }

    pub fn resting(&self) -> bool {
        self.rest.is_some()
    }

    pub(in crate::sortie::sim::aventure) const CAMP_WALK_S: u64 = 30 * 60;

    // Count only movement recorded by the simulation. The civil clock is
    // shared, and advancing it (or rebuilding the camp) cannot earn a night.
    pub(in crate::sortie::sim::aventure) fn walk_before_camp_sleep(&self) -> u64 {
        if self.completed == 0 {
            return 0;
        }
        Self::CAMP_WALK_S.saturating_sub(self.outing.active_s)
    }

    fn walk_before_camp_nap(&self) -> Option<u64> {
        (!self.outing.camp_nap_taken).then(|| (5_u64 * 60).saturating_sub(self.outing.active_s))
    }

    pub fn camp_rest_options(&self) -> Value {
        json!({
            "stage": u64::from(self.completed) + 1,
            "sleepWalkS": self.walk_before_camp_sleep(),
            "napWalkS": self.walk_before_camp_nap(),
        })
    }

    pub fn begin_camp_sleep(&mut self, pack: &Pack, id: &str) -> Result<(), &'static str> {
        if self.walk_before_camp_sleep() > 0 {
            return Err("Marche 30 minutes entre deux nuits au bivouac.");
        }
        self.begin_camp_rest(pack, id, Kind::Sleep)
    }

    pub fn begin_camp_nap(&mut self, pack: &Pack, id: &str) -> Result<(), &'static str> {
        match self.walk_before_camp_nap() {
            None => Err("Tu as déjà fait une sieste au bivouac pendant cette étape."),
            Some(0) => self.begin_camp_rest(pack, id, Kind::Nap),
            Some(_) => Err("Marche 5 minutes avant la sieste au bivouac."),
        }
    }

    fn begin_camp_rest(&mut self, pack: &Pack, id: &str, kind: Kind) -> Result<(), &'static str> {
        if pack.pitched_shelter() != Some(id) || pack.busy_s() != 0 {
            return Err("Termine le montage de ton abri avant de dormir.");
        }
        let mut rest = Rest::new(kind);
        rest.camp = Some(pack.night().ok_or("Abri indisponible.")?);
        self.start_rest(rest)
    }

    pub fn rest_matches(&self, pack: &Pack) -> bool {
        self.rest.as_ref().is_none_or(|r| match &r.camp {
            Some(night) => {
                // Older saves can have a full night already in progress.
                // Naps were added with the movement requirement.
                (r.kind != Kind::Nap || self.walk_before_camp_nap() == Some(0))
                    && pack.busy_s() == 0
                    && night.matches(pack)
            }
            None => !pack.camped(),
        })
    }

    pub(super) fn sleeping_outside(&self) -> bool {
        self.rest.as_ref().is_some_and(|r| r.camp.is_some())
    }

    fn start_rest(&mut self, rest: Rest) -> Result<(), &'static str> {
        if self.waiting() {
            return Err("Choisissez une réaction avant le repos.");
        }
        if self.resting() {
            return Err("Repos déjà en cours.");
        }
        self.rest = Some(rest);
        self.outing.z2_s = 0;
        self.outing.low_breath = false;
        self.outing.last_move = None;
        Ok(())
    }

    pub(super) fn can_request_meal(&self, run: &Sortie) -> bool {
        self.drops == 0
            && !self.sponsored()
            && self
                .solidarity_day
                .is_none_or(|day| day < super::discoveries::game_day(run.scene_unix_s()))
    }

    /// The local player and the verified replay use the same service transaction.
    pub fn hut_service(
        &mut self,
        run: &mut Sortie,
        op: &str,
        guarded: Option<bool>,
        hot: bool,
        hours: &Value,
    ) -> Result<(), &'static str> {
        let staffed = guarded.ok_or("Rejoins un refuge.")?;
        if self.resting() || self.waiting() {
            return Err("Action en cours.");
        }
        if op == "solidarity" {
            if !staffed || !self.can_request_meal(run) {
                return Err("Repas solidaire indisponible.");
            }
            self.solidarity_day = Some(super::discoveries::game_day(run.scene_unix_s()));
            Pack::serve_meal(run, 25);
            return Ok(());
        }
        let cost = match op {
            "nap" => 0,
            "sleep" if !staffed => 0,
            "sleep" => HutService::Sleep.cost(),
            "half-board" if staffed && hot => HutService::HalfBoard.cost(),
            _ => return Err("Demi-pension disponible pendant le service chaud."),
        };
        let balance = self
            .drops
            .checked_sub(if self.sponsored() { 0 } else { cost })
            .ok_or("Gouttes insuffisantes.")?;
        let mut rest = Rest::new(if op == "nap" { Kind::Nap } else { Kind::Sleep });
        if rest.kind == Kind::Sleep && !hours.is_null() {
            let h = hours
                .as_u64()
                .filter(|h| (4..=8).contains(h))
                .ok_or("Choisis entre 4 et 8 h de sommeil.")?;
            rest.hours = Some(h as u8);
            rest.remaining = rest.duration();
        }
        rest.breakfast = op == "half-board";
        self.start_rest(rest)?;
        self.drops = balance;
        if op == "half-board" {
            Pack::serve_menu(run, "menu-montagnard");
        }
        Ok(())
    }

    #[cfg(test)]
    pub fn begin_rest(&mut self, kind: &str, guarded: bool) -> Result<(), &'static str> {
        if !guarded {
            return Err("Rejoignez un refuge gardé pour vous reposer.");
        }
        let kind = match kind {
            "nap" => Kind::Nap,
            "sleep" => Kind::Sleep,
            _ => return Err("Repos inconnu."),
        };
        self.start_rest(Rest::new(kind))
    }

    /// Includes the final seconds of sleep even when a fresh outing
    /// resets the simulation clock to zero in the same frame.
    pub fn rest_ticks(&self) -> u32 {
        self.rest_ticks
    }

    /// Advance only the wall seconds not yet accounted for, including absences.
    /// The timer and the simulated sleep end together, even after a long gap.
    pub fn rest_frame(&mut self, run: &mut Sortie, dt: f64) -> bool {
        self.rest_frame_observed(run, dt, |_| {})
    }

    /// A frame may cover several simulated seconds. Sample each before its step.
    pub fn rest_frame_observed(
        &mut self,
        run: &mut Sortie,
        dt: f64,
        mut observe: impl FnMut(&Sortie),
    ) -> bool {
        self.rest_ticks = 0;
        let Some(rest) = &mut self.rest else {
            return false;
        };
        if !dt.is_finite() || dt <= 0. || run.phase != Phase::Running {
            return false;
        }
        // Older checkpoints can still contain a timed rescue at the hut.
        if rest.kind == Kind::Recovery {
            rest.remaining = 0.;
        }
        // Timestamps and repeated fractional frames can differ by less than
        // a microsecond at the alarm. Do not lose the last simulated second.
        let dt = if dt + 1e-6 >= rest.remaining {
            rest.remaining
        } else {
            dt
        };
        rest.remaining -= dt;
        run.real_played_s += dt;
        self.rest_fraction += dt * SPEED;
        if rest.remaining == 0. && self.rest_fraction.ceil() - self.rest_fraction < SPEED * 1e-6 {
            self.rest_fraction = self.rest_fraction.ceil();
        }
        let pos = position(run);
        while self.rest_fraction >= 1. - 1e-9 {
            self.rest_fraction = (self.rest_fraction - 1.).max(0.);
            self.rest_ticks += 1;
            run.rt.thermal_loads.sheltered = true;
            let quality = if let Some(night) = &mut rest.camp {
                let (cold, weather, quality) = night.observe(run);
                run.rt.thermal_loads.shelter_cold = cold;
                run.rt.thermal_loads.shelter_weather = weather;
                quality
            } else {
                run.rt.thermal_loads.shelter_weather = Some(HUT_AIR);
                100
            };
            let loads = SleepLoads::before(run);
            observe(run);
            use crate::physio::model::DriftRest;
            let previous = run.rt.drift_rest;
            run.rt.drift_rest = match rest.kind {
                Kind::Sleep | Kind::Nap => DriftRest::Sleep,
                Kind::Recovery => DriftRest::Shelter,
            };
            run.step(Motion::Manual(ManualInput {
                pos,
                moved_m: 0.,
                slope: 0.,
                surface: Surface::Normal,
                difficulty: None,
                boost: false,
            }));
            run.rt.drift_rest = previous;
            run.rt.thermal_loads.shelter_cold = 0.;
            run.rt.thermal_loads.shelter_weather = None;
            if rest.camp.is_some() {
                Self::check_cold(run);
            } else {
                Self::balance_in_hut(run);
            }
            if run.phase == Phase::Ended {
                self.rest = None;
                self.rest_fraction = 0.;
                return true;
            }
            loads.apply(run, quality, 1.);
            if rest.camp.is_none() || rest.kind == Kind::Sleep {
                Self::replenish(run, 1.);
            }
            if rest.camp.is_none() {
                Self::prepare_cold(run);
            }
        }
        if rest.remaining > 1e-9 {
            return false;
        }
        let hours = rest.hours.unwrap_or(8);
        let kind = rest.kind;
        let breakfast = rest.breakfast;
        let camp = rest.camp.take();
        self.rest = None;
        match kind {
            Kind::Nap => self.end_short_rest(run, camp, kind.duration(), true),
            Kind::Sleep => {
                let camp = camp.as_ref().map(Night::summary);
                let recovery = camp.as_ref().map(|n| n.quality_pct);
                self.finish(run, None, 0, camp);
                self.new_outing(run, pos, recovery.map_or(Departure::Sleep, Departure::Camp));
                if breakfast {
                    Pack::serve_menu(run, "petit-dejeuner");
                }
                if let Some(report) = self.history.last_mut().filter(|_| recovery.is_none()) {
                    report.hut_wake =
                        Some(HutWake {
                            hours,
                            breakfast,
                            dry: run.rt.thermal.as_ref().is_some_and(|t| {
                                t.layers.iter().all(|l| !l.worn || l.wetness < 0.005)
                            }),
                        });
                }
            }
            Kind::Recovery => self.new_outing(run, pos, Departure::Recovery),
        }
        true
    }

    /// Waking early preserves this outing. Only a completed night closes it,
    /// applies levels, serves breakfast and dries the equipment.
    pub fn wake(&mut self, run: &mut Sortie) -> Result<(), &'static str> {
        let rest = self.rest.as_ref().ok_or("Aucun sommeil en cours.")?;
        if rest.kind == Kind::Recovery || run.phase != Phase::Running {
            return Err("Réveil indisponible.");
        }
        let rest = self.rest.take().expect("checked above");
        let elapsed = rest.duration() - rest.remaining;
        self.rest_ticks = 0;
        self.end_short_rest(run, rest.camp, elapsed, rest.kind == Kind::Nap);
        Ok(())
    }

    fn end_short_rest(&mut self, run: &mut Sortie, camp: Option<Night>, elapsed: f64, nap: bool) {
        if elapsed <= 0. {
            return;
        }
        let quality = camp.map_or(1., |night| {
            if nap {
                self.outing.camp_nap_taken = true;
            }
            f64::from(night.summary().quality_pct) / 100.
        });
        let fraction = (elapsed / Kind::Nap.duration()).min(1.);
        run.rt.fatigue.mental *= 1. - 0.5 * quality * fraction;
        // Vigilance models the short-term relief of at most one nap.
        // Count all elapsed sleep against the longer-term waking pressure.
        let seconds = elapsed * SPEED;
        let bout = seconds.min(Kind::Nap.duration() * SPEED);
        run.rt.sleep.complete_nap(f64::from(run.clock_s), bout);
        run.rt.sleep.slept_s += seconds - bout;
    }

    pub fn rescue_cost(&self, run: &Sortie) -> u64 {
        if self.sponsored() {
            return 0;
        }
        self.drops.min(if self.distress_cause(run).is_some() {
            250
        } else {
            100
        })
    }

    pub fn destination(&self) -> Option<&str> {
        self.last_hut.as_deref()
    }

    /// A rescue can reach the first hut before the player has earned a visit.
    pub fn rescue_destination(&self) -> &str {
        self.destination()
            .unwrap_or(crate::aventure_atlas::FIRST_HUT)
    }

    /// Commit the fee, summary and emergency aid in the same transfer.
    pub fn rescue(&mut self, run: &mut Sortie, pos: [f64; 3], forced: bool) -> bool {
        self.return_to_base(run, pos, forced, false)
    }

    pub fn rescue_free(&mut self, run: &mut Sortie, pos: [f64; 3]) -> bool {
        self.return_to_base(run, pos, false, true)
    }

    fn return_to_base(
        &mut self,
        run: &mut Sortie,
        pos: [f64; 3],
        forced: bool,
        free: bool,
    ) -> bool {
        if self.distress_s == Some(0.)
            || self.resting()
            || (run.clock_s == 0
                && self.history.last().is_some_and(|r| r.assisted)
                && self.distress_cause(run).is_none())
            || (forced && run.rt.resilience.retired.is_none())
        {
            return false;
        }
        let cause = self.distress_cause(run).unwrap_or(if free {
            "Cordée interrompue · repli impossible"
        } else {
            "Secours demandé"
        });
        let fee = if free { 0 } else { self.rescue_cost(run) };
        self.drops -= fee;
        self.finish(run, Some(cause), fee, None);
        self.new_outing(run, pos, Departure::Recovery);
        true
    }

    fn finish(&mut self, run: &Sortie, reason: Option<&str>, fee: u64, camp: Option<Summary>) {
        let rt = &run.rt;
        let s = &rt.session;
        let died = self.distress_s.take() == Some(0.);
        if (reason.is_some() || died) && self.expedition_start.take().is_some() {
            self.pin.clear();
        }
        if died {
            self.deaths += 1;
        } else if reason.is_some() {
            self.rescues += 1;
        } else {
            self.completed += 1;
            self.longest_m = self.longest_m.max(s.distance_m);
        }
        let interrupted = reason.is_some() || died;
        if interrupted {
            self.events.wall_rescue();
        }
        self.activity.close(
            if interrupted { "Secours" } else { "Nuit" },
            run.scene_unix_s(),
        );
        let progress = rt.profile.as_ref().filter(|_| !interrupted).map(|profile| {
            let mut next = profile.clone();
            self.experience.apply(&mut next, self.active_s);
            Progress {
                before: profile.aptitudes,
                after: next.aptitudes,
                vo2_before: profile.vo2max,
                vo2_after: next.vo2max,
            }
        });
        self.history.push(Report {
            hut_wake: None,
            xp: self.outing.xp.clone(),
            progress,
            return_paid: self.outing.return_paid,
            return_lost: if interrupted {
                std::mem::take(&mut self.pending_return)
            } else {
                0
            },
            at: run.scene_unix_s(),
            distance_m: s.distance_m,
            ascent_m: s.ascent_m,
            descent_m: s.descent_m,
            elapsed_s: run.clock_s,
            active_s: self.outing.active_s,
            earned: self.outing.earned_units / DROP,
            fee,
            cause: reason
                .unwrap_or(if camp.is_some() {
                    "Sommeil en bivouac"
                } else {
                    "Sommeil au refuge"
                })
                .into(),
            camp,
            assisted: reason.is_some() && !died,
            died,
            fatigue: rt.visible_fatigue(),
            carried_kg: rt.mods_now().carried_kg,
            incidents: std::mem::take(&mut self.events.log),
            water_deficit_l: rt
                .hydration
                .as_ref()
                .map_or(0., |h| (-h.balance_l()).max(0.)),
            glycogen_g: rt.state.glycogen_g,
        });
        self.climb_log.interrupt();
        self.sacs = None;
        self.rock = None;
        if interrupted {
            self.school_kit = false;
        }
        self.outing = Outing::default();
        self.events = events::Events::default();
        self.approval = None;
        self.backtrack.clear();
        self.crossing = Default::default();
    }

    fn stationary(pos: [f64; 3]) -> crate::physio::session::StepInput {
        crate::physio::session::StepInput {
            at: crate::physio::model::Conditions {
                altitude_m: pos[2],
                slope: 0.,
                moving: false,
                m_tech: 1.,
            },
            boost: false,
            pos,
            moved_m: 0.,
            dt: 1.,
        }
    }

    // Setup and cooking take time before the meal enters the stomach.
    // These ticks never contribute to GPS walking times or experience.
    pub(in crate::sortie::sim::aventure) fn project_stop(
        run: &mut Sortie,
        pos: [f64; 3],
        seconds: u32,
    ) {
        run.rt.drift_rest = crate::physio::model::DriftRest::Standing;
        let input = Self::stationary(pos);
        for _ in 0..seconds {
            run.rt.step(input);
        }
    }

    /// Simulate the five length choices in one pass per available service.
    /// Only the physiology is copied, never the walker's track or history.
    /// Weather, darkness and recovery all follow the same clock.
    pub fn hut_nights(
        &self,
        run: &Sortie,
        hot: bool,
        now_s: f64,
        daylight_s: impl Fn(f64) -> Option<f64>,
    ) -> Value {
        use crate::aventure::climate;
        use crate::sortie::vitals::Readings;
        use crate::weather::{conditions_at, MeteoParams};

        if self.resting() || self.waiting() || run.phase != Phase::Running {
            return json!([]);
        }
        let pos = position(run);
        let profile = run.rt.profile.as_ref().expect("Aventure profile");
        let mut sleeper =
            start_with_profile(pos, run.scene_unix_s(), run.setup.weather.clone(), profile);
        sleeper.rt.clone_from(&run.rt);
        sleeper.lamp_kg = run.lamp_kg;
        // The abbreviated step bypasses Sortie::step, which normally
        // overrides the outdoor weather with the air inside the hut.
        if let Some(t) = &mut sleeper.rt.thermal {
            t.weather = Some(HUT_AIR);
        }
        let mut board = hot.then(|| {
            let mut guest = sleeper.clone();
            Pack::serve_menu(&mut guest, "menu-montagnard");
            guest
        });
        let mut morning_profile = profile.clone();
        self.experience.apply(&mut morning_profile, self.active_s);
        let mut elapsed = 0;
        let mut rows = Vec::with_capacity(5);
        for hours in 4..=8 {
            let seconds = HutNight::duration(hours);
            let ticks = (self.rest_fraction + seconds * SPEED + 1e-9) as u32;
            let wake = |guest: &mut Sortie, breakfast| {
                Self::project_sleep_ticks(
                    guest,
                    pos,
                    &Departure::Sleep,
                    0.,
                    Some(HUT_AIR),
                    ticks - elapsed,
                );
                let mut next = guest.clone();
                Self::depart(&mut next, pos, Departure::Sleep, &morning_profile);
                if breakfast {
                    Pack::serve_menu(&mut next, "petit-dejeuner");
                }
                let mut vitals = Readings::default().snapshot(&next);
                json!({
                    "current": vitals["current"].take(),
                    "balanceMl": vitals["balanceMl"],
                    "digestingG": vitals["digestingG"],
                    "absorbingMl": vitals["absorbingMl"],
                })
            };
            let scene = climate::game_time(now_s + seconds);
            let wx = climate::weather(scene);
            let local = conditions_at(MeteoParams::v1(), &wx.values, wx.source, pos[2]);
            rows.push(json!({
                "hours": hours, "seconds": seconds, "scene": scene,
                "daylightS": daylight_s(scene * 1000.),
                "weather": {"label": local.label(), "temp": local.t_c, "wind": local.wind_kmh()},
                "sleep": wake(&mut sleeper, false),
                "halfBoard": board.as_mut().map(|guest| wake(guest, true)),
            }));
            elapsed = ticks;
        }
        Value::Array(rows)
    }

    // A forecast has no world clock, journal, progress awards or race events.
    // Use the ordinary rest metabolism and departure rules on its private runner.
    pub(in crate::sortie::sim::aventure) fn project_sleep(
        run: &mut Sortie,
        pos: [f64; 3],
        night: ProjectedNight,
        progress: &mut ProjectedProgress,
    ) -> f64 {
        let board = matches!(
            night,
            ProjectedNight::Hut(HutNight {
                service: HutService::HalfBoard,
                ..
            })
        );
        let (departure, cold, weather, duration) = match night {
            ProjectedNight::Camp(quality, cold, weather) => (
                Departure::Camp(quality),
                cold,
                weather,
                Kind::Sleep.duration(),
            ),
            ProjectedNight::Hut(stay) => {
                Self::balance_in_hut(run);
                if board {
                    Pack::serve_menu(run, "menu-montagnard");
                }
                (
                    Departure::Sleep,
                    0.,
                    Some(HUT_AIR),
                    HutNight::duration(stay.hours),
                )
            }
        };
        Self::project_sleep_ticks(
            run,
            pos,
            &departure,
            cold,
            weather,
            (duration * SPEED).round() as u32,
        );
        let mut profile = run.rt.profile.clone().expect("Aventure profile");
        progress.apply(&mut profile);
        let (unlit, cap) = (run.unlit, run.light_cap_mps);
        Self::depart(run, pos, departure, &profile);
        progress.wake(run);
        run.unlit = unlit;
        run.light_cap_mps = cap;
        if board {
            Pack::serve_menu(run, "petit-dejeuner");
        }
        duration
    }

    fn project_sleep_ticks(
        run: &mut Sortie,
        pos: [f64; 3],
        departure: &Departure,
        cold: f64,
        weather: Option<crate::physio::thermique::ThermalWeather>,
        ticks: u32,
    ) {
        let quality = match *departure {
            Departure::Camp(q) => q,
            _ => 100,
        };
        let mut input = Self::stationary(pos);
        run.rt.drift_rest = crate::physio::model::DriftRest::Sleep;
        // Bound preview work even when comparing a full night on a phone.
        for start in (0..ticks).step_by(15) {
            input.dt = f64::from((ticks - start).min(15));
            let before = SleepLoads::before(run);
            let loads = &mut run.rt.thermal_loads;
            loads.sheltered = true;
            loads.shelter_cold = cold;
            loads.shelter_weather = weather;
            run.rt.step(input);
            if matches!(departure, Departure::Sleep) {
                Self::balance_in_hut(run);
            }
            before.apply(run, quality, input.dt);
            Self::replenish(run, input.dt);
        }
        run.rt.thermal_loads.shelter_cold = 0.;
        run.rt.thermal_loads.shelter_weather = None;
    }

    fn new_outing(&mut self, run: &mut Sortie, pos: [f64; 3], kind: Departure) {
        let mut profile = run.rt.profile.clone().expect("Aventure profile");
        if matches!(kind, Departure::Sleep | Departure::Camp(_)) {
            self.experience.apply(&mut profile, self.active_s);
        }
        Self::depart(run, pos, kind, &profile);
        self.rest_fraction = 0.;
    }

    fn depart(
        run: &mut Sortie,
        pos: [f64; 3],
        kind: Departure,
        profile: &crate::physio::profile::Profile,
    ) {
        let mut next =
            start_with_profile(pos, run.scene_unix_s(), run.setup.weather.clone(), profile);
        let rt = &mut next.rt;
        rt.control = run.rt.control;
        rt.state.glycogen_g = run.rt.state.glycogen_g;
        rt.state.dietary = run.rt.state.dietary;
        rt.nutrition = run.rt.nutrition;
        rt.fuel = std::mem::take(&mut run.rt.fuel);
        rt.hydration = run.rt.hydration.take();
        rt.gear = run.rt.gear.take();
        rt.thermal = run.rt.thermal.take();
        next.lamp_kg = run.lamp_kg;
        if let Some(g) = rt.gear.as_mut() {
            g.clock_s = 0.;
            g.log.clear();
            g.crampons_s = 0.;
            g.precarious_s = 0.;
        }
        match kind {
            Departure::Camp(quality) => {
                // A sleep bonus on top of ordinary idle recovery. Heat, cold,
                // wet clothes and digestion carry over without a refuge reset.
                let left = 1. - f64::from(quality) / 100.;
                let f = run.rt.fatigue;
                rt.fatigue = Fatigue {
                    legs: f.legs * left,
                    arms: f.arms * left,
                    cardio: f.cardio * left,
                    mental: f.mental * left,
                    ..f
                };
                rt.thermal_loads = run.rt.thermal_loads;
                rt.thermal_loads.sheltered = false;
            }
            Departure::Sleep => {
                if let Some(t) = &mut rt.thermal {
                    t.dry_for_departure();
                }
            }
            Departure::Recovery => {
                // Personal emergency aid, not inventory. Restore a reserve
                // floor and offset the water deficit without filling bottles.
                rt.state.glycogen_g = rt.state.glycogen_g.max(rt.engine.athlete.glycogen0_g * 0.5);
            }
        }
        // Hut water is drunk during the night. Count pending sips before
        // topping up and leave the player's containers untouched.
        if matches!(kind, Departure::Sleep | Departure::Recovery) {
            if let Some(h) = &mut rt.hydration {
                let pending = if matches!(kind, Departure::Sleep) {
                    h.gastric_l
                } else {
                    0.
                };
                let aid = (-h.balance_l() - pending).max(0.);
                h.absorbed_l += aid;
                h.drunk_l += aid;
                rt.nutrition.balance_l = h.balance_l();
            }
        }
        // Recovery has already been applied during each second of sleep.
        rt.endurance.peripheral = run.rt.endurance.peripheral;
        rt.state.ecc_m = run.rt.state.ecc_m;
        rt.resilience.damage = run.rt.resilience.damage;
        rt.arms = run.rt.arms;
        rt.session = Session::new(rt.state.glycogen_g);
        if let Some(origin) = &mut next.origin {
            origin.glycogen_frac = rt.state.glycogen_g / rt.engine.athlete.glycogen0_g;
        }
        next.watch.drink_mark_l = rt.hydration.as_ref().map_or(0., |h| h.lost_l);
        *run = next;
    }
}
