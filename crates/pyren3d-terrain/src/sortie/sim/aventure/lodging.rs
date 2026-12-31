//! Guarded hut choices. A forecast only spends a copy of the current balance.
use super::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum HutService {
    #[default]
    Sleep,
    HalfBoard,
}

impl HutService {
    pub fn cost(self) -> u64 {
        match self {
            Self::Sleep => 50,
            Self::HalfBoard => 100,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HutNight {
    pub service: HutService,
    pub hours: u8,
}

impl Default for HutNight {
    fn default() -> Self {
        Self {
            service: HutService::Sleep,
            hours: 8,
        }
    }
}

impl HutNight {
    pub fn valid(self) -> bool {
        (4..=8).contains(&self.hours)
    }

    pub(super) fn duration(hours: u8) -> f64 {
        f64::from(hours) * 3600. / super::SPEED
    }

    pub(crate) fn estimate(self, balance: &mut u64, hot: bool) -> HutEstimate {
        let cost = self.service.cost();
        let closed = self.service == HutService::HalfBoard && !hot;
        let missing = cost.saturating_sub(*balance);
        if !closed && missing == 0 {
            *balance -= cost;
        }
        HutEstimate {
            night: self,
            cost,
            remaining: *balance,
            missing,
            closed,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HutEstimate {
    pub night: HutNight,
    pub cost: u64,
    pub remaining: u64,
    pub missing: u64,
    pub closed: bool,
}

impl HutEstimate {
    pub fn available(self) -> bool {
        !self.closed && self.missing == 0
    }
}
