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

#[derive(Clone, Copy)]
pub(in crate::sortie::sim::aventure) struct Exposure {
    altitude_m: f64,
    technical: bool,
    souffle: f64,
}

impl Exposure {
    pub(in crate::sortie::sim::aventure) fn new(
        altitude_m: f64,
        readout: &super::super::Readout,
    ) -> Self {
        Self {
            altitude_m,
            technical: readout.m_tech > 1.,
            souffle: readout.souffle,
        }
    }
}

impl Experience {
    pub(super) fn walk(
        &mut self,
        run: &Sortie,
        low_breath: &mut bool,
        before: Totals,
        exposure: Exposure,
        dt: f64,
        outing_s: f64,
    ) {
        let rt = &run.rt;
        let s = &rt.session;
        let meters = s.distance_m - before.meters;
        let souffle = exposure.souffle;
        let critical_heat = rt.resilience.retired.is_some() || rt.fatigue.thermal >= 1.;
        let hot = !critical_heat
            && rt
                .thermal
                .as_ref()
                .is_some_and(|t| t.state() == ThermalState::Chaud);
        let cycle = *low_breath && souffle > 0.9;
        *low_breath = !cycle && (*low_breath || souffle < 0.5);
        self.add([
            (s.ascent_m - before.up).max(0.),
            (s.descent_m - before.down).max(0.),
            if exposure.technical { meters } else { 0. },
            if rt.last_load.using_poles { meters } else { 0. },
            (rt.fuel.absorbed_g - before.absorbed_g).max(0.),
            f64::from(hot) * dt,
            f64::from(exposure.altitude_m > 2000.) * dt,
            (outing_s - 900.).clamp(0., dt),
            f64::from(cycle),
        ]);
    }

    pub(super) fn apply(&self, profile: &mut crate::physio::profile::Profile, active_s: u64) {
        profile.aptitudes = self.applied();
        profile.vo2max = f64::from(Journey::vo2max_at(active_s));
    }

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

pub(super) struct Totals {
    seconds: f64,
    pub(super) meters: f64,
    pub(super) up: f64,
    pub(super) down: f64,
    absorbed_g: f64,
}

impl Totals {
    pub(super) fn read(run: &Sortie) -> Self {
        let s = &run.rt.session;
        Self {
            seconds: s.moving_s,
            meters: s.distance_m,
            up: s.ascent_m,
            down: s.descent_m,
            absorbed_g: run.rt.fuel.absorbed_g,
        }
    }
}

// Only carry the counters that determine the next departure profile.
// The GPS runner already integrates the filtered elevation and digestion.
pub(in crate::sortie::sim::aventure) struct ProjectedProgress {
    experience: Experience,
    active_s: f64,
    outing_s: f64,
    low_breath: bool,
    last: Totals,
}

impl ProjectedProgress {
    pub(in crate::sortie::sim::aventure) fn new(journey: &Journey, run: &Sortie) -> Self {
        Self {
            experience: journey.experience.clone(),
            active_s: journey.active_s as f64,
            outing_s: journey.outing.active_s as f64,
            low_breath: journey.outing.low_breath,
            last: Totals::read(run),
        }
    }

    pub(in crate::sortie::sim::aventure) fn sample(&mut self, run: &Sortie, exposure: Exposure) {
        let previous = std::mem::replace(&mut self.last, Totals::read(run));
        let dt = self.last.seconds - previous.seconds;
        if dt <= 0. || self.last.meters <= previous.meters {
            return;
        }
        self.active_s += dt;
        self.outing_s += dt;
        self.experience.walk(
            run,
            &mut self.low_breath,
            previous,
            exposure,
            dt,
            self.outing_s,
        );
    }

    pub(super) fn apply(&self, profile: &mut crate::physio::profile::Profile) {
        self.experience.apply(profile, self.active_s as u64);
    }

    pub(super) fn wake(&mut self, run: &Sortie) {
        self.outing_s = 0.;
        self.stop(run);
    }

    pub(in crate::sortie::sim::aventure) fn stop(&mut self, run: &Sortie) {
        self.low_breath = false;
        self.last = Totals::read(run);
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

#[test]
fn projected_steps_resume_fractional_effort_and_ignore_stationary_digestion() {
    let mut run = crate::aventure::start(
        [0., 0., 2100.],
        1780000000.,
        crate::sortie::sim::SimWeather::None,
    );
    let mut j = Journey {
        active_s: 3599,
        ..Journey::default()
    };
    j.outing.active_s = 899;
    j.outing.low_breath = true;
    j.experience
        .add([499., 0., 998., 0., 29., 0., 899., 899., 2.]);
    let mut progress = ProjectedProgress::new(&j, &run);
    let exposure = Exposure {
        altitude_m: 2100.,
        technical: true,
        souffle: 1.,
    };
    for _ in 0..4 {
        run.rt.session.moving_s += 0.5;
        run.rt.session.distance_m += 0.5;
        run.rt.session.ascent_m += 0.25;
        progress.sample(&run, exposure);
        progress.sample(&run, exposure);
    }
    run.rt.fuel.absorbed_g += 10.;
    progress.sample(&run, exposure);
    progress.wake(&run);
    run.rt.session.moving_s += 1.;
    run.rt.session.distance_m += 1.;
    progress.sample(&run, exposure);
    assert_eq!(
        progress.experience.0,
        [500., 0., 1001., 0., 29., 0., 902., 900., 3.]
    );
    assert_eq!(progress.outing_s, 1.);
    let profile = run.rt.profile.as_mut().unwrap();
    progress.apply(profile);
    assert_eq!(profile.vo2max, 41.);
    assert_eq!(profile.aptitudes.climb, 25);
    assert_eq!(profile.aptitudes.digestion, 0);
    assert_eq!(j.vo2max(), 40);
}
