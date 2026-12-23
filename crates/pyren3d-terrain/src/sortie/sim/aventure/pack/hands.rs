use super::*;

impl Pack {
    pub(super) fn legacy_rope_pair(&self) -> bool {
        let mut held = self.carried().filter(|(_, h)| h.slot == Slot::Hand);
        let (Some((a, x)), Some((b, y)), None) = (held.next(), held.next(), held.next()) else {
            return false;
        };
        [a.kind, b.kind].contains(&"rope")
            && ![a.kind, b.kind].contains(&"poles")
            && x.carried == 1
            && y.carried == 1
    }

    /// Resolve legacy saves and kits without changing stock or the shared slot schema.
    pub fn hands(&self) -> [Option<&'static str>; 2] {
        let mut hands = [None; 2];
        for (p, h) in self.carried().filter(|(_, h)| h.slot == Slot::Hand) {
            if p.kind == "poles" || (p.kind == "rope" && !self.legacy_rope_pair()) || h.carried == 2
            {
                return [Some(p.id); 2];
            }
            let side = self
                .grip
                .as_ref()
                .and_then(|g| g.iter().position(|id| id == p.id))
                .unwrap_or(usize::from(p.kind == "axe"));
            if let Some(other) = hands[side] {
                if self.grip.as_ref().is_none_or(|g| g[side] != p.id) {
                    hands[1 - side] = Some(p.id);
                    continue;
                }
                hands[1 - side] = Some(other);
            }
            hands[side] = Some(p.id);
        }
        hands
    }

    pub(super) fn take_in_hand(&mut self, id: &str, side: &str) -> Result<()> {
        let i = match side {
            "left" => 0,
            "right" => 1,
            _ => return Err(INVALID),
        };
        let p = product(id).ok_or(UNKNOWN)?;
        let h = self
            .stock
            .get(id)
            .filter(|h| h.carried > 0)
            .ok_or(NOT_CARRIED)?;
        let mut hands = self.hands();
        if h.slot == Slot::Hand {
            if hands[i] != Some(id) {
                hands.swap(0, 1);
            }
        } else {
            let both = matches!(p.kind, "poles" | "rope") || h.carried == 2;
            if h.carried > 2 {
                return Err("Il faut plus de deux mains.");
            }
            if hands[i].is_some() || (both && hands[1 - i].is_some()) {
                return Err("Main occupée. Range d’abord le matériel tenu.");
            }
            self.relocate(p, Slot::Hand, false)?;
            hands[i] = Some(p.id);
        }
        self.grip = Some(hands.map(|id| id.unwrap_or_default().into()));
        Ok(())
    }
}
