use super::*;

// Keep the saved titles and the carnet in sync.
macro_rules! badges {
    ($($group:literal => { $($id:ident: $title:literal),+ $(,)? }),+ $(,)?) => {
        $($(const $id: &str = $title;)+)+
        pub(super) const BADGES: &[(&str, &[&str])] = &[
            $(($group, &[$($id),+]),)+
        ];
    };
}

badges! {
    "Défis difficiles" => {
        HALF: "21 km sans dépasser Z2",
        VERTICAL: "2 500 m D+ en une sortie",
        TRAVERSE: "30 km et 2 000 m D+ en une sortie",
        PEAKS_20: "20 sommets",
        KM_1000: "1 000 km",
        GAIN_50000: "50 000 m D+",
    },
    "Distance cumulée" => {
        KM_1: "1 km",
        KM_3: "3 km",
        KM_5: "5 km",
        KM_10: "10 km",
        KM_50: "50 km",
        KM_100: "100 km",
        KM_250: "250 km",
        KM_500: "500 km",
    },
    "Dénivelé cumulé" => {
        GAIN_500: "500 m D+",
        GAIN_1000: "1 000 m D+",
        GAIN_5000: "5 000 m D+",
        GAIN_10000: "10 000 m D+",
        GAIN_25000: "25 000 m D+",
    },
    "Effort en une sortie" => {
        ZONE_5: "Entrer en Z5",
        QUARTER: "15 min en Z2",
        HOUR: "1 h en Z2 en une sortie",
        EASY_10: "10 km sans dépasser Z2",
        CLIMB: "1 000 m D+ en une sortie",
    },
    "Aptitudes" => {
        UPHILL: "Rang 5 en montée",
        ENDURANCE: "Rang 5 en endurance",
    },
    "Sommets" => {
        PEAK: "Premier sommet",
        HIGH: "Premier 3 000",
        LIGHT: "Sommet avec moins de 1 kg",
        PEAKS_3: "3 sommets",
        PEAKS_5: "5 sommets",
        PEAKS_10: "10 sommets",
    },
    "Découvertes" => {
        HUT: "Premier refuge",
        HUTS_3: "3 refuges",
        LAKE: "Premier lac",
        PASS: "Premier col",
        SPECIES: "Première espèce",
        SPECIES_3: "3 espèces",
        SPECIES_5: "5 espèces",
    },
    "Cordées" => {
        MEETING: "Première rencontre",
        ROPE: "Première cordée",
        TOGETHER: "Premier sommet en cordée",
    },
    "Exploration" => {
        LAKES_3: "Miroirs d’altitude",
        LAKES_10: "Dix lacs d’azur",
        PASSES_3: "Par-delà les cols",
        PASSES_10: "Dix passages",
        TOUR: "Tour d’horizon",
        GRAND_TOUR: "Grand tour du massif",
        LEGENDS_3: "Trio légendaire",
        LEGENDS_15: "Les quinze géants",
    },
    "Retours au refuge" => {
        RETURN: "Retour au bercail",
        RETURNS_5: "Le chemin du refuge",
    },
}

// Keep stage warnings and awards on the same thresholds. Cumulative badges
// and the immediate Z5 badge have no progress to lose at the end of a stage.
#[derive(Clone, Copy)]
enum StageGoal {
    Z2Time(u32),
    Z2Distance(u32),
    Ascent(u32),
    Traverse(u32, u32),
}

const STAGE_GOALS: &[(&str, StageGoal)] = &[
    (QUARTER, StageGoal::Z2Time(900)),
    (EASY_10, StageGoal::Z2Distance(10000)),
    (CLIMB, StageGoal::Ascent(1000)),
    (HOUR, StageGoal::Z2Time(3600)),
    (HALF, StageGoal::Z2Distance(21000)),
    (VERTICAL, StageGoal::Ascent(2500)),
    (TRAVERSE, StageGoal::Traverse(30000, 2000)),
];

impl StageGoal {
    fn eligible(self, outing: &Outing) -> bool {
        !matches!(self, Self::Z2Distance(_)) || outing.peak_zone <= 2
    }

    fn reached(self, outing: &Outing, run: &Sortie) -> bool {
        let session = &run.rt.session;
        match self {
            Self::Z2Time(s) => outing.z2_s >= s,
            Self::Z2Distance(m) => session.distance_m >= f64::from(m),
            Self::Ascent(h) => session.ascent_m >= f64::from(h),
            Self::Traverse(m, h) => {
                session.distance_m >= f64::from(m) && session.ascent_m >= f64::from(h)
            }
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Stamp {
    pub(super) id: String,
    name: String,
    pub(super) kind: String,
    at: f64,
    rarity: String,
    reward: u64,
    pub(super) visits: u32,
    #[serde(default)]
    last_paid_day: Option<i64>,
    last_visit: (u32, u32),
}

pub(super) fn game_day(at: f64) -> i64 {
    let c = crate::utc_to_madrid(at * 1000.);
    i64::from(c.year) * 10000 + i64::from(c.month) * 100 + i64::from(c.day)
}

// Stamps are keyed by site, so revisiting a place cannot advance the collection.
#[derive(Default)]
struct Passport {
    lakes: usize,
    passes: usize,
    peaks: usize,
    huts: usize,
    legendary: usize,
    returns: usize,
}

impl Passport {
    const LEGENDARY_PEAKS: usize = 15;

    // Both the simulation and the medal display use these same counters and goals.
    fn goals(&self) -> [(&'static str, &'static str, usize, usize); 10] {
        let tour = |n: usize| {
            [self.lakes, self.passes, self.peaks, self.huts]
                .into_iter()
                .map(|count| count.min(n))
                .sum()
        };
        [
            (LAKES_3, "lac", self.lakes, 3),
            (LAKES_10, "lac", self.lakes, 10),
            (PASSES_3, "col", self.passes, 3),
            (PASSES_10, "col", self.passes, 10),
            (TOUR, "tour", tour(1), 4),
            (GRAND_TOUR, "tour", tour(3), 12),
            (LEGENDS_3, "legendary", self.legendary, 3),
            (
                LEGENDS_15,
                "legendary",
                self.legendary,
                Self::LEGENDARY_PEAKS,
            ),
            (RETURN, "return", self.returns, 1),
            (RETURNS_5, "return", self.returns, 5),
        ]
    }
}

impl Journey {
    fn passport(&self) -> Passport {
        let mut counts = Passport {
            returns: self.autonomous_returns as usize,
            ..Passport::default()
        };
        for stamp in self.stamps.values() {
            match stamp.kind.as_str() {
                "lac" => counts.lakes += 1,
                "col" => counts.passes += 1,
                "refuge" => counts.huts += 1,
                "sommet" => {
                    counts.peaks += 1;
                    counts.legendary += usize::from(stamp.rarity == "Légendaire");
                }
                _ => {}
            }
        }
        counts
    }

    pub(super) fn passport_goals(&self) -> Value {
        self.passport()
            .goals()
            .into_iter()
            .map(|(title, kind, value, target)| (title.to_owned(), json!([kind, value, target])))
            .collect()
    }

    pub(super) fn passport_awards(&mut self) {
        let passport = self.passport();
        self.summit_awards(passport.peaks);
        for (title, _, value, target) in passport.goals() {
            self.award(value >= target, title);
        }
        self.cap |= passport.legendary >= Passport::LEGENDARY_PEAKS;
    }

    pub fn last_success(&self) -> &(u64, String) {
        &self.last_success
    }

    pub(super) fn complete_objective(&mut self) {
        self.last_success = (
            self.last_success.0.saturating_add(1),
            std::mem::take(&mut self.pin),
        );
    }

    pub fn objective(&self) -> &str {
        &self.pin
    }

    pub fn visited(&self, id: &str) -> bool {
        self.stamps.contains_key(id)
    }

    /// A site can be tracked again. Animal and ascent challenges stay unique.
    pub(crate) fn pin(&mut self, id: &str) -> bool {
        if self.animals.contains_key(id) || (id == "dplus1500" && self.ascent_paid) {
            return false;
        }
        if self.pin != id {
            self.expedition_start = (!matches!(id, "" | "isard" | "dplus1500"))
                .then_some((self.distance_m, self.ascent_m));
        }
        id.clone_into(&mut self.pin);
        true
    }

    pub fn paid_today(&self, id: &str, at: f64) -> bool {
        self.stamps
            .get(id)
            .is_some_and(|s| game_day(at) <= s.last_paid_day.unwrap_or_else(|| game_day(s.at)))
    }

    fn expedition_progress(&self) -> Option<(f64, f64)> {
        self.expedition_start
            .map(|(m, h)| ((self.distance_m - m).max(0.), (self.ascent_m - h).max(0.)))
    }

    /// Same scale for the outbound estimate and the validated arrival.
    pub fn expedition_bonus(
        &self,
        id: &str,
        remaining_m: f64,
        climb_m: f64,
        legendary: bool,
    ) -> (&'static str, u64) {
        let covered = if self.pin == id {
            self.expedition_progress().map_or(0., |(m, h)| m + 10. * h)
        } else {
            0.
        };
        let effort = covered + remaining_m + 10. * climb_m;
        if legendary && effort >= 15000. {
            ("Expédition légendaire", 185)
        } else if effort >= 10000. {
            ("Haute montagne", 120)
        } else if effort >= 5000. {
            ("Randonnée sportive", 75)
        } else if effort >= 2000. {
            ("Randonnée", 40)
        } else if effort >= 500. {
            ("Promenade", 15)
        } else {
            ("Trajet court", 0)
        }
    }

    /// The viewer snapshots these when joining, so a save never replays old badges.
    pub const GUIDE_TARGET: usize = 30;
    const LEVELS: [(usize, &'static str); 8] = [
        (0, "Novice"),
        (3, "Explorateur"),
        (6, "Aventurier"),
        (10, "Montagnard"),
        (15, "Confirmé"),
        (21, "Expert"),
        (26, "Vétéran"),
        (Self::GUIDE_TARGET, "Légende"),
    ];

    pub fn promotion(count: usize) -> Option<&'static str> {
        Self::LEVELS
            .iter()
            .find(|(min, _)| *min == count)
            .map(|(_, title)| *title)
    }

    pub fn status_title(&self) -> &'static str {
        let count = self.guide_progress();
        Self::LEVELS[Self::LEVELS.partition_point(|(min, _)| *min <= count) - 1].1
    }

    pub(super) fn level(&self) -> Value {
        let count = self.guide_progress();
        let index = Self::LEVELS.partition_point(|(min, _)| *min <= count);
        json!({"number":index,"title":Self::LEVELS[index-1].1,"next":Self::LEVELS.get(index)})
    }

    fn summit_return(&mut self, kind: &str, reward: u64) {
        if kind == "sommet" {
            self.pending_return += reward / 5;
        }
    }

    pub fn guide_progress(&self) -> usize {
        BADGES
            .iter()
            .flat_map(|(_, titles)| titles.iter())
            .filter(|title| self.achievements.contains(**title))
            .count()
    }

    pub fn sponsored(&self) -> bool {
        self.achievements.len() >= Self::GUIDE_TARGET && self.guide_progress() >= Self::GUIDE_TARGET
    }

    pub fn achievements(&self) -> &BTreeSet<String> {
        &self.achievements
    }

    pub fn ascent_reward(&self) -> u64 {
        if self.ascent_paid {
            rewards::ASCENT_GOAL
        } else {
            0
        }
    }

    /// One-time rewards need an immediate checkpoint, unlike ordinary steps.
    pub fn milestones(&self) -> usize {
        self.achievements.len() + usize::from(self.ascent_paid)
    }

    fn award(&mut self, condition: bool, name: &str) -> bool {
        if condition && !self.achievements.contains(name) {
            self.achievements.insert(name.to_owned())
        } else {
            false
        }
    }

    /// Only call on entry into a validated ground zone. The viewer owns the
    /// exit hysteresis. A second delivery of the same crossing is harmless.
    #[allow(clippy::too_many_arguments)]
    pub fn visit(
        &mut self,
        run: &Sortie,
        id: &str,
        name: &str,
        kind: &str,
        elevation_m: f64,
        legendary: bool,
        guarded: bool,
    ) -> u64 {
        if self.resting() || id.is_empty() || !self.may_visit(run, id) {
            return 0;
        }
        let Some((rarity, base)) = rewards::discovery(kind, elevation_m, legendary) else {
            return 0;
        };
        let visit = (self.rescues + self.completed + self.deaths, run.clock_s);
        if kind == "refuge" && guarded {
            self.last_hut = Some(id.to_owned());
        }
        if kind == "sommet" {
            self.award(run.rt.mods_now().carried_kg < 1., LIGHT);
            self.award(elevation_m >= 3000., HIGH);
        }
        let day = game_day(run.scene_unix_s());
        if self
            .stamps
            .get(id)
            .is_some_and(|stamp| stamp.last_visit == visit)
        {
            return 0;
        }
        let tracked = self.pin == id;
        let mut premium = 0;
        if tracked {
            premium = self.expedition_bonus(id, 0., 0., legendary).1;
            self.complete_objective();
            self.expedition_start = None;
        }
        let paid = self.paid_today(id, run.scene_unix_s());
        if let Some(stamp) = self.stamps.get_mut(id) {
            stamp.visits += 1;
            stamp.last_visit = visit;
            if paid {
                return 0;
            }
            stamp.last_paid_day = Some(day);
            let repeat = base / 5 + premium;
            self.summit_return(kind, repeat);
            self.credit(repeat * DROP);
            return repeat;
        }
        let mut reward = base + premium;
        if tracked {
            reward += rewards::bonus(kind, elevation_m);
        }
        self.summit_return(kind, reward);
        self.credit(reward * DROP);
        self.stamps.insert(
            id.to_owned(),
            Stamp {
                id: id.to_owned(),
                name: name.to_owned(),
                kind: kind.to_owned(),
                at: run.scene_unix_s(),
                rarity: rarity.to_owned(),
                reward,
                visits: 1,
                last_paid_day: Some(day),
                last_visit: visit,
            },
        );
        self.passport_awards();
        match kind {
            "refuge" => {
                let count = self.stamps.values().filter(|s| s.kind == kind).count();
                self.award(true, HUT);
                self.award(count >= 3, HUTS_3);
            }
            "lac" => {
                self.award(true, LAKE);
            }
            "col" => {
                self.award(true, PASS);
            }
            _ => {}
        }
        reward
    }

    /// A confirmed Aventure sighting, never a camera hover or a discovery
    /// imported from the shared fauna journal.
    pub fn observe(&mut self, run: &Sortie, id: &str, name: &str) -> u64 {
        if self.resting()
            || run.phase != Phase::Running
            || id.is_empty()
            || self.animals.contains_key(id)
        {
            return 0;
        }
        let mut reward = rewards::ANIMAL;
        if self.pin == id {
            if id.eq_ignore_ascii_case("isard") || name.eq_ignore_ascii_case("isard") {
                reward = rewards::ISARD_GOAL;
            }
            self.complete_objective();
        }
        self.credit(reward * DROP);
        self.animals.insert(
            id.to_owned(),
            Stamp {
                id: id.to_owned(),
                name: name.to_owned(),
                kind: "faune".into(),
                at: run.scene_unix_s(),
                rarity: "Commun".into(),
                reward,
                visits: 1,
                last_paid_day: None,
                last_visit: (self.rescues + self.completed + self.deaths, run.clock_s),
            },
        );
        self.award(true, SPECIES);
        self.award(self.animals.len() >= 3, SPECIES_3);
        self.award(self.animals.len() >= 5, SPECIES_5);
        reward
    }

    /// Reuse milestone thresholds without crediting the live journey.
    pub fn forecast_badges(&self, distance: f64, ascent: f64) -> Vec<String> {
        let mut trial = self.clone();
        trial.distance_m += distance;
        trial.ascent_m += ascent;
        trial.distance_awards();
        trial.ascent_awards();
        trial
            .achievements
            .difference(&self.achievements)
            .cloned()
            .collect()
    }

    const DISTANCE_AWARDS: &'static [(f64, &'static str)] = &[
        (1000., KM_1),
        (3000., KM_3),
        (5000., KM_5),
        (10000., KM_10),
        (50000., KM_50),
        (100000., KM_100),
        (250000., KM_250),
        (500000., KM_500),
        (1000000., KM_1000),
    ];

    pub(super) fn next_badges(&self) -> Value {
        let next = |tiers: &[(f64, &str)]| {
            tiers
                .iter()
                .find(|(_, title)| !self.achievements.contains(*title))
                .map(|(limit, title)| json!({"limit":limit,"title":title}))
        };
        json!({"distance":next(Self::DISTANCE_AWARDS),"ascent":next(Self::ASCENT_AWARDS)})
    }

    pub(super) fn distance_awards(&mut self) {
        for &(limit, title) in Self::DISTANCE_AWARDS {
            self.award(self.distance_m >= limit, title);
        }
    }

    fn summit_awards(&mut self, count: usize) {
        self.award(count >= 1, PEAK);
        self.award(count >= 3, PEAKS_3);
        self.award(count >= 5, PEAKS_5);
        self.award(count >= 10, PEAKS_10);
        self.award(count >= 20, PEAKS_20);
    }

    const ASCENT_AWARDS: &'static [(f64, &'static str)] = &[
        (500., GAIN_500),
        (1000., GAIN_1000),
        (5000., GAIN_5000),
        (10000., GAIN_10000),
        (25000., GAIN_25000),
        (50000., GAIN_50000),
    ];

    pub(super) fn ascent_awards(&mut self) {
        for &(limit, title) in Self::ASCENT_AWARDS {
            self.award(self.ascent_m >= limit, title);
        }
    }

    pub(super) fn effort_awards(&mut self, run: &Sortie) {
        self.distance_awards();
        self.ascent_awards();
        self.award(self.outing.peak_zone == 5, ZONE_5);
        for &(title, goal) in STAGE_GOALS {
            self.award(
                goal.eligible(&self.outing) && goal.reached(&self.outing, run),
                title,
            );
        }
        self.award(self.experience.rank(0) == 5, UPHILL);
        self.award(self.experience.rank(7) == 5, ENDURANCE);
    }

    /// Full details for the private notebook only, never for a replay or a save.
    pub fn add_goal_progress(&self, journey: &mut Value) {
        journey["expeditionProgress"] = self
            .expedition_progress()
            .map_or(Value::Null, |(m, h)| json!({"distanceM":m, "ascentM":h}));
        journey["stageGoals"] = Value::Array(
            STAGE_GOALS
                .iter()
                .copied()
                .filter(|(title, goal)| goal.eligible(&self.outing) && !self.earned(title))
                .map(|(title, goal)| match goal {
                    StageGoal::Z2Time(s) => json!({"title":title,"z2S":s}),
                    StageGoal::Z2Distance(m) => json!({"title":title,"distanceM":m,"maxZone":2}),
                    StageGoal::Ascent(h) => json!({"title":title,"ascentM":h}),
                    StageGoal::Traverse(m, h) => json!({"title":title,"distanceM":m,"ascentM":h}),
                })
                .collect(),
        );
    }

    /// Only the next eligible targets are needed on the live HUD.
    pub fn add_z2_progress(&self, status: &mut Value) {
        status["z2S"] = json!(self.outing.z2_s);
        for &(title, goal) in STAGE_GOALS {
            let (field, target) = match goal {
                StageGoal::Z2Time(s) => ("z2TargetS", s),
                StageGoal::Z2Distance(m) => ("z2DistanceM", m),
                _ => continue,
            };
            if status.get(field).is_none() && goal.eligible(&self.outing) && !self.earned(title) {
                status[field] = json!(target);
            }
        }
    }

    /// Only a confirmed multiplayer event can award one of these.
    pub fn social(&mut self, kind: &str) -> bool {
        let title = match kind {
            "meeting" => MEETING,
            "rope" => ROPE,
            "summit" => TOGETHER,
            _ => return false,
        };
        self.award(true, title)
    }
}
