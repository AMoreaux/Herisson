//! Coarse field replays and paired sensitivity runs. No observed times as input.
use pyren3d_terrain::{
    physio::{
        model::{Conditions, Engine, Surface},
        params::Params,
        profile::Profile,
        sac::CarbKind,
        session::{Realiste, StepInput},
        thermique::{Couche, Thermal, ThermalWeather},
    },
    weather::{conditions_at, m_tech_with_grip, physio_modifiers, MeteoParams, ScenarioId, Source},
    Difficulty,
};
use serde_json::json;

fn runner(vo2: f64, level: u8, insulation: f64, shell: bool) -> Realiste {
    let p: Profile =
        serde_json::from_value(json!({"mass_kg":76,"vo2max":vo2,"hr_max":190,"hr_rest":55}))
            .unwrap();
    let mut r = Realiste::new(Engine::new(p.athlete(Params::v1())));
    r.profile = Some(p);
    r.control.set_intensity(level);
    let kit: Couche = serde_json::from_value(json!({"nom":"Tenue","type":"maillot_long",
        "masse_g":500,"clo":insulation,"impermeable":shell}))
    .unwrap();
    let mut t = Thermal::new(1.9);
    t.load(&r.engine.params.vetements, &[kit]);
    r.thermal = Some(t);
    r
}

#[derive(Clone, Copy)]
struct Weather {
    temp: f64,
    rh: f64,
    rain: f64,
    wind: f64,
    bearing: f64,
    elevation: f64,
}

impl Weather {
    fn apply(
        self,
        r: &mut Realiste,
        z: f64,
        heading: f64,
        slope: f64,
        surface: Surface,
    ) -> Conditions {
        let id = ScenarioId::Chaud;
        let mut v = id.scenario().values;
        v.elevation_m = self.elevation;
        v.t_c = self.temp;
        v.rh_pct = self.rh;
        v.precip_mm_h = self.rain;
        v.rain_mm_h = self.rain;
        v.recent_precip_mm = self.rain * 3.;
        v.wind_kmh = self.wind * 3.6;
        v.wind_dir_deg = self.bearing;
        let mp = MeteoParams::v1();
        let c = conditions_at(mp, &v, Source::Scenario(id), z);
        r.mods = physio_modifiers(Default::default(), Some(&c));
        r.mods.wind_alignment = Some(c.wind_alignment(heading));
        r.thermal.as_mut().unwrap().weather = Some(ThermalWeather::of(&c));
        Conditions {
            slope,
            altitude_m: z,
            moving: true,
            m_tech: m_tech_with_grip(r.engine.params, mp, Some(Difficulty::T2), surface, c.grip()),
        }
    }
}

fn step(r: &mut Realiste, at: Conditions, x: &mut f64, seconds: usize) {
    if seconds > 0 && seconds.is_multiple_of(1200) {
        r.fuel.eat_grams(
            &r.engine.params.alimentation,
            20.,
            CarbKind::GlucoseFructose,
        );
    }
    let distance = r.speed(r.effort(false).0, at);
    *x += distance;
    r.step(StepInput {
        at,
        boost: false,
        dt: 1.,
        moved_m: distance,
        pos: [*x, 0., at.altitude_m],
    });
}

// OCC. Four idealized climbs and descents, same field and terrain in every edition.
fn occ(temp: f64, rh: f64, mm_day: f64) -> usize {
    let mut r = runner(55., 48, 0.26, false);
    let weather = Weather {
        temp,
        rh,
        rain: mm_day / 24.,
        wind: 0.,
        bearing: 0.,
        elevation: 1000.,
    };
    let mut x = 0_f64;
    let leg = 56300. / 8.;
    for s in 0..86400 {
        let index = (x / leg).floor();
        let up = index % 2. == 0.;
        let u = x / leg - index;
        let rise = 3460. / 4.;
        let z = 1000. + rise * (if up { u } else { 1. - u });
        let surface = if x % 1000. < 250. {
            Surface::Rock
        } else {
            Surface::Normal
        };
        let at = weather.apply(
            &mut r,
            z,
            index * 45.,
            if up { rise / leg } else { -rise / leg },
            surface,
        );
        step(&mut r, at, &mut x, s);
        if x >= 56300. {
            return s + 1;
        }
    }
    panic!("OCC replay stalled");
}

// Lysa hora. Repeat a 764 m climb and descent, with a 10-minute stop per lap.
fn winter(vo2: f64) -> [f64; 2] {
    let mut r = runner(vo2, 48, 1.3, true);
    let weather = Weather {
        temp: -19.,
        rh: 88.5,
        rain: 0.,
        wind: 5.,
        bearing: 0.,
        elevation: 1323.,
    };
    let mut x = 0_f64;
    let mut stop = 0;
    for s in 0..86400 {
        let lap = (x / 11400.).floor();
        let d = x % 11400.;
        let z = 1323. - (5700. - d).abs() * 764. / 5700.;
        let (heading, sign) = if d < 5700. { (0., 1.) } else { (180., -1.) };
        let mut at = weather.apply(&mut r, z, heading, sign * 764. / 5700., Surface::Snow);
        if stop > 0 {
            at.moving = false;
            stop -= 1;
        }
        step(&mut r, at, &mut x, s);
        if (x / 11400.).floor() > lap {
            stop = 600;
        }
    }
    [(x / 11400.).floor() * 11.4, x / 1000.]
}

fn trial(w: Weather, shell: bool) -> [f64; 2] {
    let mut r = runner(55., 50, 0.45, shell);
    let mut x = 0.;
    let at = w.apply(&mut r, 1500., 0., 0.04, Surface::Normal);
    for s in 0..3600 {
        step(&mut r, at, &mut x, s);
    }
    [x, r.fatigue.thermal]
}

// Paired constant-pace test at 10 C (PMID 39225023). Only the direction of
// the effect is known. Air speed at the runner is 3 m/s, crosswind assumed.
fn chamber(wet: bool) -> [f64; 2] {
    let mut r = runner(55., 68, 0.2, false);
    let weather = Weather {
        temp: 10.,
        rh: 85.,
        wind: if wet { 3. / 0.67 } else { 0. },
        bearing: 90.,
        rain: if wet { 10. } else { 0. },
        elevation: 0.,
    };
    let at = weather.apply(&mut r, 0., 0., 0., Surface::Normal);
    let mut oxygen = 0.;
    let mut distance = 0.;
    let mut level = 68;
    for _ in 0..3600 {
        r.control.set_intensity(level);
        let speed = r.speed(r.effort(false).0, at);
        distance += speed;
        oxygen += r
            .step(StepInput {
                at,
                boost: false,
                dt: 1.,
                moved_m: speed,
                pos: [distance, 0., 0.],
            })
            .readout
            .vo2;
        if speed < 3. {
            level = (level + 1).min(100);
        } else {
            level = level.saturating_sub(1);
        }
    }
    [distance / 3600., oxygen / 3600.]
}

fn main() {
    let editions = [
        (14.2, 95., 16.3),
        (16.3, 76., 0.),
        (18.5, 78., 1.8),
        (17.1, 71., 0.),
    ]
    .map(|(temp, rh, mm)| occ(temp, rh, mm));
    let distance = [45., 50., 55.].map(winter);
    let w = Weather {
        temp: 5.,
        rh: 85.,
        wind: 6.,
        bearing: 0.,
        rain: 0.,
        elevation: 1500.,
    };
    let wind = [0., 90., 180.].map(|bearing| {
        trial(
            Weather {
                bearing,
                temp: 12.,
                ..w
            },
            false,
        )[0]
    });
    let wet = Weather { rain: 5., ..w };
    let exposure = [
        trial(w, false),
        trial(wet, false),
        trial(wet, true),
        trial(Weather { temp: -12., ..w }, false),
    ];
    println!(
        "{}",
        json!({"chamber":[chamber(false),chamber(true)],"occ":editions,"winter":distance,"wind":wind,"exposure":exposure})
    );
}
