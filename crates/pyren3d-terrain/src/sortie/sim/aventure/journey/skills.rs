use super::*;

// Store raw metres, grams, active seconds and cycles. Conversion happens
// only at display time, so 900 seconds unlock exactly 15 minutes.
struct Skill {
    unit: &'static str,
    scale: u32,
    thresholds: [u32; 4],
}

impl Skill {
    const fn new(unit: &'static str, scale: u32, thresholds: [u32; 4]) -> Self {
        Self {
            unit,
            scale,
            thresholds,
        }
    }

    fn rank(&self, value: f64) -> u8 {
        1 + self
            .thresholds
            .iter()
            .filter(|&&threshold| value >= f64::from(threshold * self.scale))
            .count() as u8
    }
}

// Order of Aptitudes::rows().
const SKILLS: [Skill; 9] = [
    Skill::new("m", 1, [500, 2500, 10000, 40000]),
    Skill::new("m", 1, [500, 2500, 10000, 40000]),
    Skill::new("km", 1000, [1, 5, 20, 80]),
    Skill::new("km", 1000, [2, 10, 40, 160]),
    Skill::new("g", 1, [30, 150, 600, 2400]),
    Skill::new("min", 60, [10, 45, 180, 720]),
    Skill::new("min", 60, [15, 60, 240, 960]),
    Skill::new("min", 60, [15, 60, 240, 960]),
    Skill::new("cycles", 1, [3, 15, 60, 240]),
];

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
pub(super) struct Experience([f64; 9]);

impl Experience {
    pub(super) fn valid(&self) -> bool {
        self.0.iter().all(|v| *v >= 0.)
    }
    pub(super) fn add(&mut self, delta: [f64; 9]) {
        for (sum, add) in self.0.iter_mut().zip(delta) {
            *sum += add;
        }
    }

    pub(super) fn rank(&self, i: usize) -> u8 {
        SKILLS[i].rank(self.0[i])
    }

    pub(super) fn applied(&self) -> Aptitudes {
        let mut skills = Aptitudes::default();
        for (i, (key, _, _, _)) in skills.rows().into_iter().enumerate() {
            skills.set(key, 25 * (self.rank(i) - 1));
        }
        skills
    }

    pub(super) fn ui(&self, active: Aptitudes) -> Vec<Value> {
        active
            .rows()
            .into_iter()
            .enumerate()
            .map(|(i, (key, name, detail, score))| {
                let skill = &SKILLS[i];
                let rank = self.rank(i);
                json!({"key":key,"name":name,"detail":detail,"rank":rank,"active":1+score/25,
                "value":self.0[i]/f64::from(skill.scale),
                "next":skill.thresholds.get(usize::from(rank-1)), "unit":skill.unit})
            })
            .collect()
    }
}

#[test]
fn every_rank_unlocks_at_its_exact_threshold() {
    for (i, skill) in SKILLS.iter().enumerate() {
        for (n, &threshold) in skill.thresholds.iter().enumerate() {
            let mut xp = Experience::default();
            xp.0[i] = f64::from(threshold * skill.scale) - 1.;
            assert_eq!(xp.rank(i), n as u8 + 1);
            xp.0[i] += 1.;
            assert_eq!(xp.rank(i), n as u8 + 2);
            assert_eq!(xp.applied().rows()[i].3, 25 * (n as u8 + 1));
        }
    }
}
