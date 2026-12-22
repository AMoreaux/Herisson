use super::*;

impl Pack {
    /// Resolve legacy saves and kits without changing stock or the shared slot schema.
    pub fn hands(&self) -> [Option<&'static str>; 2] {
        let mut hands = [None; 2];
        for (p, h) in self.carried().filter(|(_, h)| h.slot == Slot::Hand) {
            if p.kind == "poles" || h.carried == 2 {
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

    /// Check the final load, including the space freed by the incoming item.
    fn stow(&self, run: &Sortie, ids: &[&str]) -> Result<Self> {
        let Some((id, rest)) = ids.split_first() else {
            self.check(run)?;
            return Ok(self.clone());
        };
        let p = product(id).ok_or(UNKNOWN)?;
        for slot in [Slot::Strap, Slot::Pocket, Slot::Bag] {
            if !p.slots().contains(&slot) {
                continue;
            }
            let mut next = self.clone();
            next.relocate(p, slot, false)?;
            if let Ok(valid) = next.stow(run, rest) {
                return Ok(valid);
            }
        }
        Err("Pas de place pour ranger le matériel.")
    }

    pub(super) fn take_in_hand(&mut self, run: &Sortie, id: &str, side: &str) -> Result<()> {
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
            let both = p.kind == "poles" || h.carried == 2;
            if h.carried > 2 {
                return Err("Il faut plus de deux mains.");
            }
            self.relocate(p, Slot::Hand, false)?;
            let mut stash = Vec::new();
            for (index, item) in hands.iter().enumerate() {
                if let Some(old) = item {
                    if (both || index == i) && !stash.contains(old) {
                        stash.push(*old);
                    }
                }
            }
            *self = self.stow(run, &stash)?;
            if both || hands[0] == hands[1] {
                hands = [None; 2];
            }
            hands[i] = Some(p.id);
        }
        self.grip = Some(hands.map(|id| id.unwrap_or_default().into()));
        Ok(())
    }
}
