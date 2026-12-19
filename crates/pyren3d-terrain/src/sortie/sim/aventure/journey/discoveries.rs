use super::*;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Stamp {
    pub(super) id: String,
    name: String,
    pub(super) kind: String,
    at: f64,
    rarity: String,
    reward: u64,
    visits: u32,
    last_visit: (u32, u32),
}

impl Journey {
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
        let (rarity, base) = match kind {
            "refuge" | "cabane" | "gite" | "lac" => ("Commun", 50),
            "col" => ("Peu commun", 100),
            "sommet" if legendary => ("Légendaire", 1000),
            "sommet" if elevation_m >= 3000. => ("Épique", 500),
            "sommet" => ("Rare", 150),
            _ => return 0,
        };
        let visit = (self.rescues + self.completed, run.clock_s);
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
        if let Some(stamp) = self.stamps.get_mut(id) {
            // An optional summit may already have counted a solo entry
            // while waiting for the collective receipt. The receipt adds
            // the group to that visit instead of counting another arrival.
            let acknowledged = self
                .approval
                .as_ref()
                .is_some_and(|(peak, _, _)| peak == id)
                && self.environment.party >= 2
                && stamp.last_visit.0 == visit.0
                && !super::party::LOCKED.contains(&id);
            if stamp.last_visit != visit && !acknowledged {
                stamp.visits += 1;
                stamp.last_visit = visit;
            }
            return 0;
        }
        let mut reward = base;
        if self.pin == id {
            reward = reward.max(match kind {
                "refuge" => 150,
                "sommet" if elevation_m >= 3000. => 300,
                _ => 0,
            });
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
        let mut reward = 50;
        if self.pin == id {
            if id.eq_ignore_ascii_case("isard") || name.eq_ignore_ascii_case("isard") {
                reward = 75;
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
                last_visit: (self.rescues + self.completed, run.clock_s),
            },
        );
        self.award(true, "Première espèce");
        self.award(self.animals.len() >= 3, "3 espèces");
        self.award(self.animals.len() >= 5, "5 espèces");
        reward
    }

    pub(super) fn effort_awards(&mut self, run: &Sortie) {
        for (limit, title) in [
            (1000., "1 km"),
            (10000., "10 km"),
            (50000., "50 km"),
            (100000., "100 km"),
            (250000., "250 km"),
        ] {
            self.award(self.distance_m >= limit, title);
        }
        for (limit, title) in [
            (500., "500 m D+"),
            (1000., "1 000 m D+"),
            (5000., "5 000 m D+"),
            (10000., "10 000 m D+"),
        ] {
            self.award(self.ascent_m >= limit, title);
        }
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
