use super::*;

fn hand_index(side: &str) -> Result<usize> {
    match side {
        "left" => Ok(0),
        "right" => Ok(1),
        _ => Err(INVALID),
    }
}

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
            if p.kind == "poles"
                || (p.kind == "rope" && !self.legacy_rope_pair())
                || h.primary_qty() == 2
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

    pub(super) fn take_in_hand(
        &mut self,
        p: &Product,
        side: &str,
        from: Option<Slot>,
    ) -> Result<()> {
        let i = hand_index(side)?;
        let h = self
            .stock
            .get(p.id)
            .filter(|h| h.carried > 0)
            .ok_or(NOT_CARRIED)?;
        let mut hands = self.hands();
        if h.slot == Slot::Hand && from.is_none() {
            if hands[i] != Some(p.id) {
                hands.swap(0, 1);
            }
        } else {
            if hands[i].is_some() {
                return Err("Main occupée. Range d’abord le matériel tenu.");
            }
            // The final load check also covers tools that need both hands.
            if let Some(source) = from {
                self.move_portion(p, source, Slot::Hand)?;
            } else {
                self.relocate(p, Slot::Hand, false)?;
            }
            // Two identical servings fill both hands at completion. Until
            // then the original grip must keep the first one on its side.
            if hands[1 - i] != Some(p.id) {
                hands[i] = Some(p.id);
            }
        }
        self.grip = Some(hands.map(|id| id.unwrap_or_default().into()));
        Ok(())
    }

    pub(super) fn stow_serving(&mut self, p: &Product, side: &str, to: Slot) -> Result<()> {
        let i = hand_index(side)?;
        let mut hands = self.hands();
        if hands[i] != Some(p.id) {
            return Err(NOT_CARRIED);
        }
        self.move_portion(p, Slot::Hand, to)?;
        // Two identical servings share one holding. Keep the one that wasn't
        // dragged on its own side, including after a timed move or a reload.
        if hands[1 - i] == Some(p.id) {
            hands[i] = None;
            self.grip = Some(hands.map(|id| id.unwrap_or_default().into()));
        }
        Ok(())
    }
}

/// Only the viewer adds transient poses. Technical progress is shared with replay.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum HandContext {
    Walking,
    Shelter,
    Rope,
    Cable,
    Ice,
    Support,
    Optics,
}

impl super::super::Journey {
    pub fn hand_context(&self) -> HandContext {
        use super::super::{ClimbOrder, RockAction};
        match self.climb_order() {
            Some(ClimbOrder::Sacs(_)) => HandContext::Cable,
            None | Some(ClimbOrder::Rock(RockAction::Rest)) => HandContext::Walking,
            _ if self.handling_rope() => HandContext::Rope,
            _ => HandContext::Ice,
        }
    }
}

impl HandContext {
    pub fn activity(self) -> Option<&'static str> {
        match self {
            Self::Walking | Self::Shelter => None,
            Self::Cable => Some("Câble"),
            Self::Rope => Some("Corde"),
            Self::Ice => Some("Glace"),
            Self::Optics => Some("Jumelles"),
            Self::Support => Some("En appui"),
        }
    }
}

impl Pack {
    pub fn climb_hands_ready(&self, technique: Technique) -> bool {
        self.carried().all(|(p, h)| {
            h.slot != Slot::Hand || (matches!(technique, Technique::SteepIce) && p.kind == "axe")
        })
    }

    pub fn hand_check(&self, cmd: &Value, context: HandContext) -> Result<()> {
        let id = self.action_items(cmd)[0];
        let op = cmd["op"].as_str().unwrap_or_default();
        let op = if op == "eat" && !cmd["bottle"].is_null() {
            "mix"
        } else {
            op
        };
        self.check_gesture(op, id, context, self.hands())
    }

    fn check_gesture(
        &self,
        op: &str,
        id: &str,
        context: HandContext,
        hands: [Option<&str>; 2],
    ) -> Result<()> {
        let kind = if op == "move" {
            product(id).map(|p| p.kind)
        } else {
            None
        };
        let needed = match op {
            "sight" | "battery" | "blanket" | "pitch" | "cook" => 2,
            "care" => match id {
                "pansement" | "trousse" | "couverture" => 2,
                _ => 1,
            },
            "drink" | "eat" | "cup" | "fill" | "light" | "gps" | "mix" => 1,
            "move" if kind == Some("lamp") => 1,
            "move" if kind == Some("crampons") => 2,
            "move" if context.activity().is_some() => 1,
            _ => return Ok(()),
        };
        let held = self.stock.get(id).filter(|h| h.carried > 0).map(|h| h.slot);
        if op == "drink" && held == Some(Slot::Hose) {
            return Ok(());
        }
        if context.activity().is_some() {
            return Err(match context {
                HandContext::Optics => "Range les jumelles.",
                HandContext::Support => "Attends la fin du passage.",
                HandContext::Cable => "Termine la via ferrata.",
                _ => "Rejoins le relais.",
            });
        }
        // At a stop, tools can be laid down without modifying the saved loadout.
        if (context == HandContext::Shelter || self.camped())
            && matches!(op, "eat" | "drink" | "cup" | "fill" | "cook" | "mix")
        {
            return Ok(());
        }
        if held == Some(Slot::Hand) && matches!(op, "drink" | "eat") {
            return Ok(());
        }
        let available = hands
            .iter()
            .filter(|h| {
                h.is_none() || **h == Some(id) && matches!(op, "battery" | "care" | "blanket")
            })
            .count();
        if available >= needed {
            Ok(())
        } else if needed == 2 {
            Err("Libère tes deux mains.")
        } else {
            Err("Libère une main.")
        }
    }

    /// The HUD and inventory only present the decisions of the simulation.
    pub fn describe_hands(&self, view: &mut Value, context: HandContext) {
        use serde_json::json;
        let hands = self.hands();
        view["handActivity"] = json!(context.activity());
        let tool = match context {
            HandContext::Rope => Some("climbingRope"),
            HandContext::Optics => Some("binoculars"),
            HandContext::Ice => Some("axe"),
            _ => None,
        };
        if let Some(kind) = tool {
            view["handTool"] = json!(self
                .carried()
                .find(|(p, _)| p.kind == kind)
                .map(|(p, _)| p.id));
        }
        let mut errors = json!({});
        for op in ["fill", "cup", "sight", "pitch", "cook", "light", "gps"] {
            if let Err(message) = self.check_gesture(op, "", context, hands) {
                errors[op] = json!(message);
            }
        }
        view["handErrors"] = errors;
        if let Some(items) = view.get_mut("items").and_then(Value::as_array_mut) {
            for item in items {
                if item["qty"] == 0 {
                    continue;
                }
                let id = item["id"].as_str().unwrap_or_default();
                if let Err(message) = self.check_gesture("move", id, context, hands) {
                    item["moveError"] = json!(message);
                }
                let op = match item["kind"].as_str() {
                    Some("food") => "eat",
                    Some("bottle") => "drink",
                    Some("battery") => "battery",
                    Some("lamp" | "crampons") => "move",
                    Some("care") if item["id"] == "couverture" => "blanket",
                    _ => continue,
                };
                let id = item["id"].as_str().unwrap_or_default();
                let error = self.check_gesture(op, id, context, hands).err();
                item["accessible"] = json!(error.is_none());
                if let Some(message) = error {
                    item["handError"] = json!(message);
                }
            }
        }
    }
}

// Preview only. Each confirmed step still goes through the normal command and
// replay path, including its access time and current terrain constraints.
impl Pack {
    pub fn hand_plan(&self, run: &Sortie, cmd: &Value, context: HandContext) -> Option<Vec<Value>> {
        if context.activity().is_some() || self.hand_check(cmd, context).is_ok() {
            return None;
        }
        let mut best = None;
        for (p, _) in self.carried().filter(|(_, h)| h.slot == Slot::Hand) {
            for slot in [Slot::Strap, Slot::Pocket, Slot::FlaskRight, Slot::Bag] {
                let mut next = self.clone();
                if next
                    .relocate(p, slot, false)
                    .and_then(|_| next.check(run))
                    .is_err()
                {
                    continue;
                }
                let seconds = if context == HandContext::Shelter {
                    0
                } else {
                    self.duration(&next, run)
                };
                let step = serde_json::json!({"id": p.id, "slot": slot, "seconds":seconds});
                if next.hand_check(cmd, context).is_ok() {
                    return Some(vec![step]);
                }
                if best.is_none() {
                    if let Some(mut tail) = next.hand_plan(run, cmd, context) {
                        tail.insert(0, step);
                        best = Some(tail);
                    }
                }
            }
        }
        best
    }
}
