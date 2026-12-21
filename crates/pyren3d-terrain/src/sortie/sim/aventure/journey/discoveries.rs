use super::*;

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

impl Journey {
    pub fn objective(&self) -> &str {
        &self.pin
    }

    pub fn visited(&self, id: &str) -> bool {
        self.stamps.contains_key(id)
    }

    /// The empty target abandons the current expedition. A paid target
    /// stays closed even if it is later offered by a different hut.
    pub fn pin(&mut self, id: &str) -> bool {
        if self.visited(id)
            || self.animals.contains_key(id)
            || (id == "dplus1500" && self.ascent_paid)
        {
            return false;
        }
        id.clone_into(&mut self.pin);
        true
    }

    /// The viewer snapshots these when joining, so a save never replays old badges.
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
            self.award(
                run.rt.mods_now().carried_kg < 1.,
                "Sommet avec moins de 1 kg",
            );
            self.award(elevation_m >= 3000., "Premier 3 000");
        }
        let day = game_day(run.scene_unix_s());
        if let Some(stamp) = self.stamps.get_mut(id) {
            if stamp.last_visit != visit {
                stamp.visits += 1;
                stamp.last_visit = visit;
                if day > stamp.last_paid_day.unwrap_or_else(|| game_day(stamp.at)) {
                    stamp.last_paid_day = Some(day);
                    let repeat = base / 5;
                    self.credit(repeat * DROP);
                    return repeat;
                }
            }
            return 0;
        }
        let mut reward = base;
        if self.pin == id {
            reward += rewards::bonus(kind, elevation_m);
            self.pin.clear();
        }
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
        let count = self.stamps.values().filter(|s| s.kind == kind).count();
        match kind {
            "sommet" => {
                self.award(count >= 1, "Premier sommet");
                self.award(count >= 3, "3 sommets");
                self.award(count >= 5, "5 sommets");
                self.cap |= self
                    .stamps
                    .values()
                    .filter(|s| s.rarity == "Légendaire")
                    .count()
                    >= 15;
            }
            "refuge" => {
                self.award(count >= 1, "Premier refuge");
                self.award(count >= 3, "3 refuges");
            }
            "lac" => {
                self.award(true, "Premier lac");
            }
            "col" => {
                self.award(true, "Premier col");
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
            self.pin.clear();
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
        self.award(true, "Première espèce");
        self.award(self.animals.len() >= 3, "3 espèces");
        self.award(self.animals.len() >= 5, "5 espèces");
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

    pub(super) fn distance_awards(&mut self) {
        for (limit, title) in [
            (1000., "1 km"),
            (3000., "3 km"),
            (5000., "5 km"),
            (10000., "10 km"),
            (50000., "50 km"),
            (100000., "100 km"),
            (250000., "250 km"),
        ] {
            self.award(self.distance_m >= limit, title);
        }
    }

    fn ascent_awards(&mut self) {
        for (limit, title) in [
            (500., "500 m D+"),
            (1000., "1 000 m D+"),
            (5000., "5 000 m D+"),
            (10000., "10 000 m D+"),
        ] {
            self.award(self.ascent_m >= limit, title);
        }
    }

    pub(super) fn effort_awards(&mut self, run: &Sortie) {
        self.distance_awards();
        self.ascent_awards();
        self.award(self.outing.peak_zone == 5, "Entrer en Z5");
        self.award(self.outing.z2_s >= 900, "15 min en Z2");
        self.award(
            run.rt.session.distance_m >= 10000. && self.outing.peak_zone <= 2,
            "10 km sans dépasser Z2",
        );
        self.award(run.rt.session.ascent_m >= 1000., "1 000 m D+ en une sortie");
        self.award(self.experience.rank(0) == 5, "Rang 5 en montée");
        self.award(self.experience.rank(7) == 5, "Rang 5 en endurance");
    }

    /// Only a confirmed multiplayer event can award one of these.
    pub fn social(&mut self, kind: &str) -> bool {
        let title = match kind {
            "meeting" => "Première rencontre",
            "rope" => "Première cordée",
            "summit" => "Premier sommet en cordée",
            _ => return false,
        };
        self.award(true, title)
    }
}
