//! Game storage profiles. Volumes are in ml and handling times in simulation seconds.
use super::*;
use serde_json::json;

#[derive(Clone, Copy, Serialize)]
pub(super) struct Zone {
    slot: Slot,
    label: &'static str,
    ml: u32,
    quick: bool,
}

impl Product {
    pub(super) fn can_split(&self) -> bool {
        self.kind == "food" && !self.powder()
    }

    pub(super) fn handling(&self) -> u32 {
        match self.id {
            "salomon-adv-skin-5" => 4,
            "salomon-adv-skin-12" => 5,
            "sac-rando-20" => 7,
            "sac-alpinisme-35" => 9,
            "sac-expedition-50" => 12,
            _ => 0,
        }
    }

    pub(super) fn zones(&self) -> Vec<Zone> {
        use Slot::*;
        let mut out = vec![];
        let mut add = |slot, label, ml, quick| {
            out.push(Zone {
                slot,
                label,
                ml,
                quick,
            })
        };
        match self.kind {
            "bag" => {
                let c = self.carrier();
                let belt = c.ml == 2000;
                add(
                    Bag,
                    if belt {
                        "Ceinture"
                    } else {
                        "Compartiment principal"
                    },
                    c.ml,
                    belt,
                );
                if c.reservoir {
                    add(Hose, "Tuyau", 3000, true);
                }
                if c.pockets > 0 {
                    add(
                        Pocket,
                        if belt { "Flasque" } else { "Bretelle gauche" },
                        500,
                        true,
                    );
                }
                if c.pockets > 1 {
                    add(FlaskRight, "Bretelle droite", 500, true);
                }
                let (rear, sides, waist) = match self.id {
                    "ceinture-trail-2" => (0, 0, 180),
                    "salomon-adv-skin-5" => (650, 0, 160),
                    "salomon-adv-skin-12" => (1200, 500, 240),
                    "sac-rando-20" => (2000, 850, 320),
                    "sac-alpinisme-35" => (3000, 1000, 250),
                    "sac-expedition-50" => (5000, 1500, 500),
                    _ => (0, 0, 0),
                };
                if waist > 0 {
                    add(Waist, "Ceinture avant", waist, true);
                }
                if rear > 0 {
                    add(Rear, "Poche arrière", rear, false);
                }
                if sides > 0 {
                    let direct = c.ml <= 20000;
                    add(SideLeft, "Côté gauche", sides, direct);
                    add(SideRight, "Côté droit", sides, direct);
                }
                if !c.straps.is_empty() {
                    add(Strap, "Fixations", 0, c.ml <= 12000);
                }
            }
            "jacket" => {
                add(Jacket, "Poitrine", self.snack_capacity() * 120, true);
                match self.id {
                    "arcteryx-beta-sl-jacket-homme"
                    | "kiprun-run-900-pluie-h"
                    | "kiprun-run-rain-900-f" => {
                        add(CoatLeft, "Veste gauche", 220, true);
                        add(CoatRight, "Veste droite", 220, true);
                    }
                    "kiprun-run-900-wind-h" | "kiprun-coupe-vent-trail-f" => {
                        add(CoatRight, "Veste droite", 140, true)
                    }
                    _ => {}
                }
            }
            "shorts" => {
                if self.id != "short-thermique" {
                    add(ShortLeft, "Short gauche", 150, true);
                    add(ShortRight, "Short droit", 150, true);
                }
                if self.id != "short-trail" {
                    add(ShortBack, "Dos du short", 200, true);
                }
            }
            _ => {}
        }
        out
    }
}

impl Slot {
    pub(super) fn owner(self) -> Option<&'static str> {
        use Slot::*;
        match self {
            Jacket | CoatLeft | CoatRight => Some("jacket"),
            ShortLeft | ShortRight | ShortBack => Some("shorts"),
            Bag | Hose | Pocket | FlaskRight | SideLeft | SideRight | Waist | Rear | Strap => {
                Some("bag")
            }
            _ => None,
        }
    }
    pub(super) fn small(self) -> bool {
        self.owner().is_some()
            && !matches!(
                self,
                Self::Bag | Self::Strap | Self::Pocket | Self::FlaskRight
            )
    }
}

impl Holding {
    pub(super) fn primary_qty(&self) -> u32 {
        self.extra
            .iter()
            .fold(self.carried, |n, (_, qty)| n.saturating_sub(*qty))
    }

    pub(super) fn portions(&self) -> impl Iterator<Item = (Slot, u32)> + '_ {
        std::iter::once((self.slot, self.primary_qty())).chain(self.extra.iter().copied())
    }

    pub(super) fn validate_portions(&self, p: &Product) -> Result<()> {
        if self.extra.is_empty() {
            return Ok(());
        }
        if !p.can_split() {
            return Err(INVALID);
        }
        let mut seen = Vec::new();
        for (slot, qty) in self.portions() {
            let held = slot == Slot::Hand && self.slot == Slot::Hand;
            if qty == 0
                || (!held && slot.owner().is_none())
                || !p.slots().contains(&slot)
                || seen.contains(&slot)
            {
                return Err(INVALID);
            }
            seen.push(slot);
        }
        Ok(())
    }

    pub(super) fn take_portion(&mut self) -> Result<()> {
        if !self.extra.is_empty() && self.primary_qty() == 1 {
            self.slot = self.extra.remove(0).0;
        }
        self.carried = self.carried.checked_sub(1).ok_or(NOT_CARRIED)?;
        Ok(())
    }

    pub(super) fn transfer(&mut self, from: Slot, to: Slot, qty: u32, bag: &[Zone]) -> Result<()> {
        let mut parts: Vec<_> = self.portions().collect();
        let (_, available) = parts
            .iter_mut()
            .find(|(slot, _)| *slot == from)
            .ok_or(NOT_CARRIED)?;
        *available = available.checked_sub(qty).ok_or(NOT_CARRIED)?;
        parts.retain(|(_, n)| *n > 0);
        if let Some((_, n)) = parts.iter_mut().find(|(slot, _)| *slot == to) {
            *n += qty;
        } else {
            parts.push((to, qty));
        }
        self.set_portions(parts, bag);
        Ok(())
    }

    fn set_portions(&mut self, mut parts: Vec<(Slot, u32)>, bag: &[Zone]) {
        // The primary slot determines both the grip and which portion is eaten first.
        parts.sort_by_key(|(slot, _)| {
            (
                *slot != Slot::Hand,
                bag.iter().any(|z| z.slot == *slot && !z.quick),
            )
        });
        self.slot = parts.remove(0).0;
        self.extra = parts;
    }
}

impl Pack {
    // A belt and a backpack share the "bag" slot but have different access times.
    // Reorder only validated stacks, without moving anything between pockets.
    pub(super) fn prioritize_portions(&mut self) {
        if self.stock.values().all(|h| h.extra.is_empty()) {
            return;
        }
        let bag = self.worn("bag").map(Product::zones).unwrap_or_default();
        for h in self.stock.values_mut().filter(|h| !h.extra.is_empty()) {
            h.set_portions(h.portions().collect(), &bag);
        }
    }

    pub(super) fn move_portion(&mut self, p: &Product, from: Slot, to: Slot) -> Result<()> {
        if !p.can_split()
            || from == to
            || (from != Slot::Hand && from.owner().is_none())
            || !p.slots().contains(&to)
            || (to != Slot::Hand && self.zone(to).is_none())
        {
            return Err(INVALID);
        }
        let bag = self.worn("bag").map(Product::zones).unwrap_or_default();
        self.stock
            .get_mut(p.id)
            .ok_or(NOT_CARRIED)?
            .transfer(from, to, 1, &bag)
    }

    pub(super) fn zone(&self, slot: Slot) -> Option<Zone> {
        self.worn(slot.owner()?)?
            .zones()
            .into_iter()
            .find(|z| z.slot == slot)
    }
    // Older kits used the same slot name on both shoulder straps.
    pub(super) fn split_legacy_flasks(&mut self) {
        if let Some(second) = self
            .stock
            .values_mut()
            .filter(|h| h.slot == Slot::Pocket)
            .nth(1)
        {
            second.slot = Slot::FlaskRight;
        }
    }

    pub(super) fn storage_check(&self) -> Result<()> {
        let mut occupied = Vec::new();
        for (p, h) in self.carried() {
            for (slot, qty) in h.portions() {
                if !slot.small() && slot != Slot::FlaskRight {
                    continue;
                }
                let z = self
                    .zone(slot)
                    .ok_or("Poche absente de la tenue actuelle.")?;
                if occupied.contains(&z.slot) {
                    return Err("Poche occupée. Range d’abord son contenu.");
                }
                occupied.push(z.slot);
                if p.ml.saturating_mul(qty) > z.ml || (slot == Slot::Jacket && qty > z.ml / 120) {
                    return Err("Cet article ou cette pile dépasse la capacité de la poche.");
                }
            }
        }
        Ok(())
    }
    pub(super) fn storage_view(&self, hut: bool) -> Value {
        let mut storage = vec![];
        for kind in ["bag", "jacket", "shorts"] {
            let Some(p) = self.worn(kind) else { continue };
            let mut zones = vec![];
            for z in p.zones() {
                let mut row = json!(z);
                row["seconds"] = json!(if hut || z.quick {
                    0
                } else {
                    self.access_seconds()
                });
                zones.push(row);
            }
            storage.push(json!({"id":p.id,"kind":kind,"zones":zones,"hose":p.carrier().reservoir}));
        }
        json!(storage)
    }
    pub(super) fn access_seconds(&self) -> u32 {
        self.worn("bag").map_or(0, |p| {
            if p.handling() == 0 {
                0
            } else {
                2 * p.handling() + 4
            }
        })
    }
    pub(super) fn buried(&self, slot: Slot) -> bool {
        slot.owner() == Some("bag") && self.zone(slot).is_some_and(|z| !z.quick)
    }
    // A transfer can change the quantity in a buried pocket while both
    // primary slots stay unchanged. Use the same delta for timing and animation.
    fn buried_change(&self, before: &Holding, after: &Holding) -> Option<(Slot, bool)> {
        if before.slot == after.slot
            && before.extra == after.extra
            && before.carried == after.carried
        {
            return None;
        }
        for (src, dst, stowing) in [(before, after, false), (after, before, true)] {
            for (slot, qty) in src.portions() {
                if self.buried(slot) && !dst.portions().any(|(other, n)| other == slot && n >= qty)
                {
                    return Some((slot, stowing));
                }
            }
        }
        None
    }
    pub(super) fn move_access(&self, next: &Self) -> u32 {
        if self.carried().any(|(p, h)| {
            next.stock
                .get(p.id)
                .is_some_and(|n| self.buried_change(h, n).is_some())
        }) {
            self.access_seconds()
        } else {
            0
        }
    }
    pub(super) fn quick_slots(&self) -> Vec<Slot> {
        self.carried()
            .filter(|(_, h)| h.slot == Slot::Worn)
            .flat_map(|(p, _)| p.zones())
            .filter(|z| z.quick)
            .map(|z| z.slot)
            .collect()
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Access {
    total: u32,
    pub(super) lamp_on: bool,
    pub(super) command: Option<Value>,
}

pub(super) fn valid_action(cmd: &Value) -> bool {
    matches!(cmd["op"].as_str(), Some("eat" | "drink" | "battery"))
}

impl Access {
    pub(super) fn new(total: u32, command: Option<Value>) -> Self {
        Self {
            total,
            command,
            lamp_on: false,
        }
    }
    pub(super) fn label(&self, remaining: u32, handling: u32) -> Option<&'static str> {
        if self.total.saturating_sub(remaining) < handling {
            Some("Retirer le sac")
        } else if remaining <= handling {
            Some("Remettre le sac")
        } else if self.total.saturating_sub(remaining) < handling + 4 {
            Some("Accéder au contenu du sac")
        } else {
            None
        }
    }
}

impl Pack {
    pub(super) fn action_items<'a>(&'a self, cmd: &'a Value) -> [&'a str; 2] {
        let mut id = cmd["id"].as_str().unwrap_or_default();
        if cmd["op"] == "drink" && id.is_empty() {
            id = self
                .mix_bottle
                .as_deref()
                .or_else(|| {
                    self.carried()
                        .find(|(p, h)| p.kind == "bottle" && h.water_ml > 0)
                        .map(|(p, _)| p.id)
                })
                .unwrap_or_default();
        }
        if cmd["op"] == "battery" && (id.is_empty() || Some(id) == self.worn("lamp").map(|p| p.id))
        {
            id = self.worn("lamp").and_then(|p| p.spare).unwrap_or_default();
        }
        [id, cmd["bottle"].as_str().unwrap_or_default()]
    }

    pub(super) fn needs_access(&self, cmd: &Value) -> bool {
        self.action_items(cmd)
            .into_iter()
            .any(|id| self.stock.get(id).is_some_and(|h| self.buried(h.slot)))
    }
}

/// A presentation cue, derived from an operation that has already succeeded.
/// It is never a command to execute or an extra field in the save.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StorageGesture {
    Drink,
    Eat,
    Mix,
    Battery,
    Light,
    Gps,
    Care,
    Fill,
    Move,
    Sight,
    Cup,
    Cook,
    Blanket,
}

/// Only the simulation owns the duration and effects of a validated action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StorageAction {
    pub id: &'static str,
    pub gesture: StorageGesture,
    /// Actual grip or free hand, left first. A connected hose needs neither.
    pub hand: Option<usize>,
    /// Compartment to reach or open. For stowing, this is the destination.
    pub slot: &'static str,
    pub source: &'static str,
    /// Destination slot for a move, chosen container for a mix, empty otherwise.
    pub target: &'static str,
    pub consuming: bool,
    pub stowing: bool,
    pub total: u32,
    pub handling: u32,
}

impl Pack {
    fn gesture(
        &self,
        gesture: StorageGesture,
        id: &'static str,
        slot: &'static str,
    ) -> StorageAction {
        use StorageGesture::*;
        let hands = self.hands();
        let hand = if gesture == Drink && slot == "hose" {
            None
        } else if let Some(i) = hands.iter().position(|held| *held == Some(id)) {
            Some(i)
        } else {
            // Prefer the hand on the same side as the pocket, unless it is
            // occupied. At a shelter a tool may be laid down temporarily.
            let i = usize::from(!matches!(
                slot,
                "pocket" | "coatleft" | "shortleft" | "sideleft" | "jacket"
            ));
            Some(if hands[i].is_some() && hands[1 - i].is_none() {
                1 - i
            } else {
                i
            })
        };
        StorageAction {
            id,
            gesture,
            hand,
            slot,
            source: slot,
            target: "",
            consuming: matches!(gesture, Drink | Eat | Cup),
            stowing: false,
            total: 0,
            handling: 0,
        }
    }

    fn moving_item(
        &self,
        p: &Product,
        from: Slot,
        to: Slot,
        requested: Option<usize>,
    ) -> StorageAction {
        let stowing = to.owner().is_some()
            && (matches!(from, Slot::Hand | Slot::Worn) || (!self.buried(from) && self.buried(to)));
        let slot = if stowing { to } else { from };
        let mut action = self.gesture(StorageGesture::Move, p.id, slot.name());
        action.source = from.name();
        action.target = to.name();
        action.stowing = stowing;
        if to == Slot::Hand && from != Slot::Hand {
            // A timed move preserves the chosen grip while its old layout is
            // still visible. Match hands() for a move without an explicit side.
            let grip = self
                .grip
                .as_ref()
                .and_then(|g| g.iter().position(|id| id == p.id));
            let preferred = usize::from(p.kind == "axe");
            let hands = self.hands();
            let free = if hands[preferred].is_none() {
                preferred
            } else {
                1 - preferred
            };
            action.hand = requested
                .or(grip.filter(|&side| hands[side].is_none()))
                .or(Some(free));
        } else if from == Slot::Hand && p.can_split() && self.hands() == [Some(p.id); 2] {
            // During a timed transfer grip identifies the serving that stays.
            let remaining = self
                .grip
                .as_ref()
                .and_then(|g| g.iter().position(|id| id == p.id));
            action.hand = requested.or(remaining.map(|i| 1 - i)).or(action.hand);
        }
        action
    }

    /// Read the pre-transaction pack, as the last serving or battery may disappear.
    pub fn quick_action(&self, cmd: &Value) -> Option<StorageAction> {
        use StorageGesture::*;
        let (gesture, id) = match cmd["op"].as_str()? {
            "cup" => return Some(self.gesture(Cup, "", "cup")),
            "fill" => (
                Fill,
                self.carried()
                    .find(|(p, h)| p.kind == "bottle" && h.water_ml < p.capacity)?
                    .0
                    .id,
            ),
            "light" => (Light, self.worn("lamp")?.id),
            "gps" | "plan-guide" => (Gps, self.worn("gps")?.id),
            "sight" => (Sight, self.worn("binoculars")?.id),
            "drink" => (Drink, self.action_items(cmd)[0]),
            "battery" => (Battery, self.action_items(cmd)[0]),
            "blanket" => (Blanket, "couverture"),
            "care" => (Care, cmd["id"].as_str()?),
            "cook" => (Cook, cmd["id"].as_str()?),
            "eat" if cmd["id"] == "pastille-eau" => {
                let bottle = product(cmd["bottle"].as_str()?)?;
                if self.tablets() == 0 || bottle.kind != "bottle" || self.count(bottle.id) == 0 {
                    return None;
                }
                // Tablets are counted separately without a physical compartment.
                let mut item = self.gesture(Mix, "pastille-eau", "waist");
                item.target = bottle.id;
                return Some(item);
            }
            "eat" if !cmd["bottle"].is_null() || product(cmd["id"].as_str()?)?.powder() => {
                (Mix, cmd["id"].as_str()?)
            }
            "eat" => (Eat, cmd["id"].as_str()?),
            "move" => (Move, cmd["id"].as_str()?),
            _ => return None,
        };
        let p = product(id)?;
        let h = self.stock.get(id).filter(|h| h.carried > 0)?;
        if gesture == Move {
            let from = match cmd.get("fromSlot") {
                Some(s) => serde_json::from_value(s.clone()).ok()?,
                None => h.slot,
            };
            let to = selected(cmd).ok()?;
            if to == Slot::Reserve {
                return None;
            }
            let side = match cmd["side"].as_str() {
                Some("left") => Some(0),
                Some("right") => Some(1),
                _ => None,
            };
            return Some(self.moving_item(p, from, to, side));
        }
        let mut item = self.gesture(gesture, p.id, h.slot.name());
        if gesture == Mix {
            if let Some(bottle) = cmd["bottle"].as_str() {
                item.target = product(bottle)?.id;
            }
        }
        Some(item)
    }

    /// Use the same water and existing-drink checks as the pending simulation.
    pub fn resolve_mix(&self, action: &mut StorageAction, run: &Sortie) {
        if action.gesture != StorageGesture::Mix || !action.target.is_empty() {
            return;
        }
        let Some(required) =
            product(action.id).and_then(|p| p.entry?.alimentation.as_ref()?.dilution_ml)
        else {
            return;
        };
        if let Some(bottle) = self.best_bottle(run, required).as_deref().and_then(product) {
            action.target = bottle.id;
        }
    }

    /// An incident command carries only a choice, not the item it actually used.
    pub fn care_action(&self, after: &Self) -> Option<StorageAction> {
        let (p, h) = self
            .carried()
            .find(|(p, h)| p.kind == "care" && h.carried > after.count(p.id))?;
        let gesture = if p.id == "couverture" {
            StorageGesture::Blanket
        } else {
            StorageGesture::Care
        };
        Some(self.gesture(gesture, p.id, h.slot.name()))
    }

    /// Reconstruct the compartment from the pending command or layout, even
    /// after resuming halfway through a clothing or equipment change.
    pub fn access_action(&self) -> Option<StorageAction> {
        let access = self.access.as_ref()?;
        let mut item = if let Some(cmd) = &access.command {
            let mut item = self.quick_action(cmd)?;
            // A mix can involve a powder in a quick pocket and a buried bottle.
            item.slot = self
                .action_items(cmd)
                .into_iter()
                .filter_map(|id| self.stock.get(id))
                .find(|h| self.buried(h.slot))?
                .slot
                .name();
            item
        } else {
            let layout = self.target.as_ref()?;
            self.carried()
                .filter_map(|(p, h)| {
                    let dest = layout.get(p.id)?;
                    let after = Holding {
                        slot: dest.0,
                        carried: dest.1,
                        extra: dest.2.clone(),
                        ..Default::default()
                    };
                    let (slot, stowing) = self.buried_change(h, &after)?;
                    // A stack can move one serving without changing either
                    // primary slot. Follow the actual loss and gain in each zone.
                    let changed = |a: &Holding, b: &Holding| {
                        a.portions()
                            .find(|(s, n)| !b.portions().any(|(t, m)| s == &t && m >= *n))
                            .map(|(s, _)| s)
                    };
                    let mut item =
                        self.moving_item(p, changed(h, &after)?, changed(&after, h)?, None);
                    item.slot = slot.name();
                    item.stowing = stowing;
                    Some(item)
                })
                // Removing clothing also sends every pocket's contents into
                // the bag. Show the garment rather than an incidental snack.
                .max_by_key(|item| item.source == "worn")?
        };
        item.total = access.total;
        item.handling = self.worn("bag")?.handling();
        Some(item)
    }
}
