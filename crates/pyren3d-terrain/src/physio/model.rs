//! The US-25 engine: for an intensity, a slope, an altitude, a technicity
//! and an elapsed time, a speed, a heart rate, a zone and the state of the
//! glycogen. Pure, SI units, no allocation in [`Engine::step`].
//!
//! Formulas (sources in `modele-physio.v1.json`, `notes`):
//! * cost of transport, J·kg⁻¹·m⁻¹: Minetti et al. 2002,
//!   `Cr(i) = 155,4 i⁵ − 30,4 i⁴ − 43,3 i³ + 46,3 i² + 19,5 i + 3,6`,
//!   `Cw(i) = 280,5 i⁵ − 58,7 i⁴ − 76,8 i³ + 51,9 i² + 19,6 i + 2,5`;
//! * `VO2_cible = VO2_repos + f × (VO2max_alt − VO2_repos)`, VO2_repos 3,5;
//! * `VO2max_alt = VO2max × (1 − 0,063 × h / 1 000)` (Wehrlin and Hallén 2006);
//! * `Ė = VO2_cible × 20,9 / 60` (W/kg), `v = Ė / (C(i) × m_tech)`;
//! * `FC = FC_repos + %VO2R × (FCmax − FC_repos)` (Swain and Leutholtz 1997).
//!
//! **Passe réalisme** (parameters `fc_cinetique`, `fc_chaleur`,
//! `fatigue_musculaire`, `drift.poids_*`; every update is an exact
//! exponential or a linear accumulation, so the result does not depend on
//! the step `dt`, and nothing is random):
//! * the formula above is the **target** HR ([`Readout::hr_target`], with
//!   the drift, the direct heat effect and a transient terrain offset); the
//!   displayed HR follows it in two compartments (60 % fast, 40 % slow)
//!   rising together with τ = 40 s and recovering with τ = 25 s and 6 min
//!   (bi-exponential recovery), plus a ±1,5 bpm deterministic
//!   micro-variability while moving, bounded to `[FC_repos, FCmax]`;
//! * standing, the VO2 returns to rest exponentially (τ = 30 s);
//! * the drift clock accumulates weighted effort and decays during active rest;
//! * a muscular fatigue gauge (equivalent eccentric D−) adds an energy
//!   surcharge on climbs and the flat and lowers the descent cap.

use super::params::{Params, Poly5};
use crate::trails::Difficulty;

/// Walk or run (Minetti's two polynomials).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum GaitKind {
    Walk,
    Run,
}

impl GaitKind {
    pub fn label(self) -> &'static str {
        match self {
            GaitKind::Walk => "marche",
            GaitKind::Run => "course",
        }
    }
}

/// Horner, coefficients highest degree first.
pub fn poly(c: &Poly5, i: f64) -> f64 {
    c.iter().fold(0.0, |acc, &a| acc * i + a)
}

/// Derivative of [`poly`].
pub fn poly_slope(c: &Poly5, i: f64) -> f64 {
    let mut acc = 0.0;
    for (k, &a) in c.iter().take(5).enumerate() {
        acc = acc * i + a * (5 - k) as f64;
    }
    acc
}

/// A cost of transport and whether the slope left Minetti's domain.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cost {
    /// J·kg⁻¹·m⁻¹.
    pub c: f64,
    pub out_of_domain: bool,
}

/// Cost at slope `i` (fraction). Out of [−0,45 ; +0,45] (hypothesis):
/// linear extrapolation along the tangent above, `C(−0,45)` below.
pub fn cost(p: &Params, gait: GaitKind, i: f64) -> Cost {
    let c = match gait {
        GaitKind::Run => &p.minetti.run,
        GaitKind::Walk => &p.minetti.walk,
    };
    let [lo, hi] = p.minetti.domain;
    let (value, out) = if i > hi {
        (poly(c, hi) + poly_slope(c, hi) * (i - hi), true)
    } else if i < lo {
        (poly(c, lo), true)
    } else {
        (poly(c, i), false)
    };
    Cost {
        c: value.max(0.1),
        out_of_domain: out,
    }
}

/// VO2max at altitude `h` (m), and whether `h` is beyond the validated
/// range (2 800 m): `VO2max × (1 − 0,063 × h / 1 000)`, no acclimatisation.
pub fn vo2max_at(p: &Params, vo2max: f64, h: f64) -> (f64, bool) {
    let h = h.max(0.0);
    let ratio = (1.0 - p.altitude.decline_per_1000_m * h / 1_000.0).max(0.05);
    (vo2max * ratio, h > p.altitude.validated_max_m)
}

/// Only the altitude loss is modulated. The sea-level ceiling never changes.
pub(super) fn adapted_vo2max(p: &Params, max: f64, h: f64, relief: f64) -> (f64, bool) {
    let (base, flag) = vo2max_at(p, max, h);
    ((base + (max - base) * relief).max(0.05 * max), flag)
}

/// `VO2_repos + f × (VO2max_alt − VO2_repos)`, ml·kg⁻¹·min⁻¹.
pub fn vo2_target(p: &Params, f: f64, vo2max_alt: f64) -> f64 {
    p.vo2_rest_ml_kg_min + f * (vo2max_alt - p.vo2_rest_ml_kg_min)
}

/// Metabolic power per kg of body mass, W/kg: `VO2 × 20,9 / 60`.
pub fn power_w_per_kg(p: &Params, vo2: f64) -> f64 {
    vo2 * p.o2_energy_kj_per_l / 60.0
}

/// Minetti et al. (2002) used oxygen above rest per metre along the belt.
/// World positions and speeds are horizontal. Total power is kept for heat and fuel.
fn locomotion_w(p: &Params, vo2: f64, slope: f64) -> f64 {
    power_w_per_kg(p, (vo2 - p.vo2_rest_ml_kg_min).max(0.)) / (1. + slope * slope).sqrt()
}

/// Inverse of [`locomotion_w`] and [`vo2_target`] on the flat at sea
/// level, running: the share of VO2R that holds `v` m/s. Converts a
/// threshold pace into a Z3 / Z4 boundary.
pub fn vo2r_for_flat_speed(p: &Params, vo2max: f64, v: f64) -> f64 {
    let c = cost(p, GaitKind::Run, 0.0).c;
    let vo2 = v * c * 60.0 / p.o2_energy_kj_per_l;
    vo2 / (vo2max - p.vo2_rest_ml_kg_min).max(1e-6)
}

/// Gait from the walking speed (hypothesis): walk at most 2,0 m/s, else
/// run; with a previous gait, ±0,1 m/s of hysteresis.
pub fn choose_gait(p: &Params, v_walk: f64, previous: Option<GaitKind>) -> GaitKind {
    let (lim, h) = (p.gait.walk_max_mps, p.gait.hysteresis_mps);
    let walk = match previous {
        Some(GaitKind::Walk) => v_walk <= lim + h,
        Some(GaitKind::Run) => v_walk < lim - h,
        None => v_walk <= lim,
    };
    if walk {
        GaitKind::Walk
    } else {
        GaitKind::Run
    }
}

/// Speed for a metabolic power.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Speed {
    pub v: f64,
    pub gait: GaitKind,
    pub out_of_domain: bool,
    /// Held by the descent cap `5 m/s / m_tech`.
    pub capped: bool,
}

/// `v = Ė / (C(i) × m_tech)`, the gait rule, the descent cap.
/// `e` is the power per kg carried (body + load), W/kg.
pub fn speed_for_power(
    p: &Params,
    e: f64,
    slope: f64,
    m_tech: f64,
    previous: Option<GaitKind>,
) -> Speed {
    speed_for_power_with(p, e, slope, m_tech, previous, false, None)
}

/// [`speed_for_power`] with the US-34 gear limits: `walk_only` forces the
/// walking gait (« pas de course en crampons ») and `v_max` replaces the
/// descent cap `5 m/s / m_tech` (1,2 m/s in crampons, 0,6 m/s without the
/// gear), uphill as downhill. `(false, None)`: exactly [`speed_for_power`].
pub fn speed_for_power_with(
    p: &Params,
    e: f64,
    slope: f64,
    m_tech: f64,
    previous: Option<GaitKind>,
    walk_only: bool,
    v_max: Option<f64>,
) -> Speed {
    speed_for_power_fatigued(p, e, slope, m_tech, previous, walk_only, v_max, 0.0, 0.0)
}

/// [`speed_for_power_with`] with the passe réalisme muscular fatigue: the
/// cost multiplied by `1 + economy` and the descent cap `5 m/s / m_tech`
/// multiplied by `1 − cap_cut` (a gear cap `v_max` replaces it unchanged).
/// `(0, 0)`: exactly [`speed_for_power_with`].
#[allow(clippy::too_many_arguments)]
pub fn speed_for_power_fatigued(
    p: &Params,
    e: f64,
    slope: f64,
    m_tech: f64,
    previous: Option<GaitKind>,
    walk_only: bool,
    v_max: Option<f64>,
    economy: f64,
    cap_cut: f64,
) -> Speed {
    let m_tech = m_tech.max(0.5);
    let k = 1.0 + economy.max(0.0);
    let walk = cost(p, GaitKind::Walk, slope);
    let gait = if walk_only {
        GaitKind::Walk
    } else {
        choose_gait(p, e / (walk.c * m_tech * k), previous)
    };
    let c = match gait {
        GaitKind::Walk => walk,
        GaitKind::Run => cost(p, GaitKind::Run, slope),
    };
    let v = e / (c.c * m_tech * k);
    let cap = v_max
        .unwrap_or(f64::INFINITY)
        .min(p.descent_cap_mps * (1.0 - cap_cut.clamp(0.0, 1.0)) / m_tech);
    Speed {
        v: v.min(cap),
        gait,
        out_of_domain: c.out_of_domain,
        capped: v > cap,
    }
}

// A bounded hypothesis for the preferred transition, with a lower
// speed uphill. The animation keeps its state within the same band.
fn gait_band(p: &Params, slope: f64, mods: &Modifiers) -> (f64, f64) {
    let uphill = mods.personal.bounded().climb * (slope / 0.1).clamp(0., 1.);
    let centre =
        p.gait.walk_max_mps * (1. + 0.3 * uphill) * (1. - 0.35 * (slope / 0.30).clamp(0., 1.));
    (
        centre - p.gait.hysteresis_mps,
        centre + p.gait.hysteresis_mps,
    )
}

/// Reference transition in horizontal m/s before skill or equipment effects.
pub fn preferred_transition(p: &Params, slope: f64) -> f64 {
    let (lo, hi) = gait_band(p, slope, &Modifiers::default());
    (lo + hi) / 2.
}

// Invert the continuous walk/run bridge at the speed actually attainable.
// Below a cap this path is never evaluated on a normal frame.
fn required_power(p: &Params, at: Conditions, mods: &Modifiers, economy: f64, speed: Speed) -> f64 {
    let cost_factor = at.m_tech.max(0.5) * (1. + economy.max(0.));
    if !mods.continuous_gait {
        return speed.v * cost(p, speed.gait, at.slope).c * cost_factor;
    }
    let v = speed.v / (1. + mods.stride_delta).max(0.5) / mods.pace_factor.unwrap_or(1.);
    let (lo, hi) = gait_band(p, at.slope, mods);
    let walk = cost(p, GaitKind::Walk, at.slope).c;
    let run = cost(p, GaitKind::Run, at.slope).c;
    let e = if mods.walk_only || v <= lo {
        v * walk
    } else if v >= hi {
        v * run
    } else {
        lo * walk + (hi * run - lo * walk) * (v - lo) / (hi - lo)
    };
    e * cost_factor
}

/// Bridge the two cost curves in power space. A direct switch at 2 m/s
/// otherwise makes an efficient runner slower when running costs more.
/// The animation keeps its hysteresis without changing the speed curve.
fn continuous_speed(
    p: &Params,
    power: f64,
    at: Conditions,
    previous: Option<GaitKind>,
    economy: f64,
    mods: &Modifiers,
    cap: f64,
) -> Speed {
    let walk = cost(p, GaitKind::Walk, at.slope);
    let e = power / (at.m_tech.max(0.5) * (1. + economy.max(0.)));
    let (lo, hi) = gait_band(p, at.slope, mods);
    let a = lo * walk.c;
    let base = if mods.walk_only || e <= a {
        e / walk.c
    } else {
        let run = cost(p, GaitKind::Run, at.slope);
        let b = hi * run.c;
        if e >= b {
            e / run.c
        } else {
            lo + (hi - lo) * (e - a) / (b - a)
        }
    };
    // Distance covered per stride acts after the gait transition, before
    // applying any upper bound. Even an expert respects the equipment cap.
    let v = base * (1. + mods.stride_delta) * mods.pace_factor.unwrap_or(1.);
    Speed {
        v: v.min(cap),
        gait: if mods.walk_only {
            GaitKind::Walk
        } else {
            choose_gait(p, v + p.gait.walk_max_mps - 0.5 * (lo + hi), previous)
        },
        out_of_domain: walk.out_of_domain,
        capped: v > cap,
    }
}

/// Surface under the runner (malus added to `m_tech`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Surface {
    #[default]
    Normal,
    Gravel,
    Rock,
    Scree,
    Snow,
    Glacier,
    Water,
}

impl Surface {
    pub fn key(self) -> Option<&'static str> {
        match self {
            Surface::Normal => None,
            Surface::Gravel => Some("gravel"),
            Surface::Rock => Some("rock"),
            Surface::Scree => Some("scree"),
            Surface::Snow => Some("snow"),
            Surface::Glacier => Some("glacier"),
            Surface::Water => Some("water"),
        }
    }

    /// French label for the HUD.
    pub fn label(self) -> Option<&'static str> {
        match self {
            Surface::Normal => None,
            Surface::Gravel => Some("gravier"),
            Surface::Rock => Some("rocher"),
            Surface::Scree => Some("éboulis"),
            Surface::Snow => Some("neige"),
            Surface::Water => Some("nage"),
            Surface::Glacier => Some("glacier"),
        }
    }
}

/// `m_tech` (hypothesis): the sac_scale factor of the trail (`None` off
/// trail) plus the surface malus.
pub fn m_tech(p: &Params, trail: Option<Difficulty>, surface: Surface) -> f64 {
    let t = &p.technicity;
    let base = match trail {
        None => t.off_trail,
        Some(d) => d
            .grade()
            .and_then(|g| t.sac.get(g).copied())
            .unwrap_or(t.unrated),
    };
    base + surface
        .key()
        .and_then(|k| t.surface.get(k).copied())
        .unwrap_or(0.0)
}

/// The five heart-rate zones, bounds as shares of the HR reserve.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Zones {
    pub bounds: [f64; 6],
}

impl Zones {
    /// 10 % slices of the reserve (`zones_fcr`); a threshold replaces the
    /// Z3 / Z4 boundary, bounded to keep five zones.
    pub fn new(p: &Params, threshold_fcr: Option<f64>) -> Self {
        let mut bounds = p.zones_fcr;
        if let Some(t) = threshold_fcr.filter(|t| t.is_finite()) {
            let [lo, hi] = p.threshold_bounds_fcr;
            bounds[3] = t.clamp(lo, hi);
        }
        Self { bounds }
    }

    /// 1 … 5, 0 under Z1.
    pub fn zone(&self, fcr: f64) -> u8 {
        if fcr < self.bounds[0] {
            return 0;
        }
        (1..=5)
            .find(|&z| fcr < self.bounds[z])
            .map_or(5, |z| z as u8)
    }

    pub fn middle(&self, zone: usize) -> f64 {
        let z = zone.clamp(1, 5);
        0.5 * (self.bounds[z - 1] + self.bounds[z])
    }
}

/// HR drift factor after `t` s of exercise (hypothesis): 0 before 15 min,
/// then +5 % per 100 min. Passe réalisme: `t` is the intensity-weighted
/// drift clock ([`PhysioState::drift_load_s`]; equal to the moving time at
/// the middle of Z2).
pub fn drift(p: &Params, t: f64) -> f64 {
    ((t - p.drift.delay_s).max(0.0) / 6_000.0) * p.drift.per_100_min
}

/// Gameplay half-lives in simulated time. Historical competitions keep
/// their original clock, including after a checkpoint restore.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DriftRest {
    Legacy,
    #[default]
    Standing,
    Shelter,
    Sleep,
}

impl DriftRest {
    fn recover(self, p: &Params, load: f64, dt: f64, mods: &Modifiers) -> f64 {
        if load <= 0. {
            return 0.;
        }
        let minutes = match self {
            Self::Legacy => return load,
            Self::Standing => 60.,
            Self::Shelter => 15.,
            Self::Sleep => 10.,
        };
        // At their respective limits each stressor halves the recovery rate.
        // Keep the normal weather and hydration factors on the readout.
        let deficit = mods.fluid_deficit.unwrap_or(0.) / p.hydratation.seuil_deshydratation;
        let heat = mods.thermal_bpm(p) / p.fc_chaleur.plafond_bpm;
        let penalty = (1. + deficit.clamp(0., 1.)) * (1. + heat.clamp(0., 1.));
        load * (-dt / (minutes * 60. * penalty)).exp2()
    }
}

/// Weight of one second of exercise in the drift clock at share `f` of
/// VO2R (passe réalisme): 1 at the middle of Z2, more in Z3 / Z4.
pub fn drift_weight(p: &Params, f: f64) -> f64 {
    super::hydratation::piecewise(&p.drift.poids_vo2r, &p.drift.poids_intensite, f).max(0.0)
}

/// `1 − exp(−dt / τ)`: the share of a gap closed in `dt` by a first-order
/// response (exact whatever `dt`).
pub fn approach(dt: f64, tau: f64) -> f64 {
    if tau <= 0.0 {
        1.0
    } else {
        1.0 - (-dt / tau).exp()
    }
}

/// Direct heat effect on the HR, bpm (passe réalisme, `fc_chaleur`):
/// `bpm_par_c` per °C of apparent temperature above the threshold, plus
/// the « Chaud » bonus, capped. 0 without weather.
pub fn thermal_hr_bpm(p: &Params, apparent_c: Option<f64>, chaud: bool) -> f64 {
    let c = &p.fc_chaleur;
    let heat = apparent_c
        .filter(|t| t.is_finite())
        .map_or(0.0, |t| (t - c.seuil_ressenti_c).max(0.0) * c.bpm_par_c);
    let bonus = if chaud { c.bonus_chaud_bpm } else { 0.0 };
    (heat + bonus).clamp(0.0, c.plafond_bpm)
}

/// Deterministic micro-variability of the HR at session time `t`, bpm:
/// a sum of incommensurate sinusoids (0 at `t` = 0), within
/// ±`variabilite_bpm`.
pub fn hr_variability(p: &Params, t: f64) -> f64 {
    let k = &p.fc_cinetique;
    let total: f64 = k.variabilite_poids.iter().map(|w| w.abs()).sum();
    if total <= 0.0 {
        return 0.0;
    }
    let sum: f64 = k
        .variabilite_periodes_s
        .iter()
        .zip(&k.variabilite_poids)
        .map(|(&per, &w)| w * (std::f64::consts::TAU * t / per.max(1.0)).sin())
        .sum();
    k.variabilite_bpm * sum / total
}

/// Muscular fatigue 0 … 1 from the equivalent eccentric D− `ecc_m`
/// (passe réalisme): 0 below the threshold, then `1 − exp(−excess / scale)`.
pub fn muscle_fatigue(p: &Params, ecc_m: f64) -> f64 {
    let m = &p.fatigue_musculaire;
    let excess = (ecc_m - m.seuil_m).max(0.0);
    if excess <= 0.0 {
        0.0
    } else {
        (1.0 - (-excess / m.echelle_m.max(1.0)).exp()).clamp(0.0, 1.0)
    }
}

/// Energy surcharge of the fatigue at slope `slope` (share): full on climbs
/// and the flat, ramping to 0 in descents.
pub fn economy_penalty(p: &Params, fatigue: f64, slope: f64) -> f64 {
    let m = &p.fatigue_musculaire;
    let span = (m.pente_plat - m.pente_descente).max(1e-6);
    let w = ((slope - m.pente_descente) / span).clamp(0.0, 1.0);
    fatigue.clamp(0.0, 1.0) * m.penalite_economie_max * w
}

/// Weight of one metre of descent (eccentric work): walking lighter,
/// steeper heavier.
pub fn eccentric_weight(p: &Params, gait: GaitKind, slope: f64) -> f64 {
    let m = &p.fatigue_musculaire;
    let g = match gait {
        GaitKind::Run => 1.0,
        GaitKind::Walk => m.poids_marche,
    };
    let steep = (1.0 + (slope.abs() - m.pente_raide).max(0.0) * m.poids_raide_par_pente)
        .min(m.poids_raide_max.max(1.0));
    g * steep
}

/// Braking dose per vertical metre, with a floor for slow braking.
/// The speed term is a bounded gameplay proxy for impacts, not a measured
/// force. The persistent load and the transient leg strain use the same pace.
pub(super) fn braking_dose(speed_mps: f64, carried_kg: f64, body_kg: f64) -> f64 {
    let relative = (speed_mps / 3.2).clamp(0., 1.5);
    let load = (carried_kg / body_kg.max(1.)).clamp(0., 0.4);
    (0.60 + 0.45 * relative * relative) * (1. + load)
}

/// Share of carbohydrates at `x` = VO2 / VO2max_alt (crossover, hypothesis
/// to confirm): linear interpolation between the anchors.
pub fn f_cho(p: &Params, x: f64) -> f64 {
    let a = &p.glycogen.crossover.anchors_vo2max;
    let f = &p.glycogen.crossover.f_cho;
    if x <= a[0] {
        return f[0];
    }
    for k in 1..a.len() {
        if x <= a[k] {
            let t = (x - a[k - 1]) / (a[k] - a[k - 1]);
            return f[k - 1] + t * (f[k] - f[k - 1]);
        }
    }
    f[f.len() - 1]
}

/// Intensity cap from the reserves (hypothesis): none above 25 % of G₀,
/// then linear down to 50 % VO2R at 0 %.
pub fn low_reserve_cap(p: &Params, g_frac: f64) -> f64 {
    let from = p.glycogen.low_reserve_from;
    if g_frac >= from {
        return 1.0;
    }
    let low = p.glycogen.low_reserve_cap_vo2r;
    low + (1.0 - low) * (g_frac.max(0.0) / from)
}

/// Intensity cap from the fluid deficit (US-29, hypothesis): none up to
/// 2 % of body mass (`seuil_deshydratation`), then 3 % of VO2R less per
/// extra point (`plafond_par_point_vo2r`), linear (−3 % → 0,97; −4 % →
/// 0,94). `deficit` is a share of body mass (0,024 = −2,4 %).
pub fn dehydration_cap(p: &Params, deficit: f64) -> f64 {
    let h = &p.hydratation;
    let extra_points = ((deficit - h.seuil_deshydratation) * 100.0).max(0.0);
    (1.0 - h.plafond_par_point_vo2r * extra_points).clamp(0.0, 1.0)
}

/// The profile as the engine needs it.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Athlete {
    pub mass_kg: f64,
    /// Measured on the plain (0 m), ml·kg⁻¹·min⁻¹.
    pub vo2max: f64,
    pub hr_max: f64,
    pub hr_rest: f64,
    /// Z3 / Z4 boundary from the threshold, share of the HR reserve.
    pub threshold_fcr: Option<f64>,
    pub hr_zones: super::profile::HrZones,
    /// Starting glycogen G₀, g.
    pub glycogen0_g: f64,
}

/// Effort asked (US-26 hook). In US-25 it is always [`Effort::reference`],
/// the middle of Z2; US-26 will drive it with J / K and Maj.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Effort {
    /// Share of VO2R.
    pub vo2r: f64,
}

/// External modifiers: extension points for US-28 to US-31. All neutral in
/// US-25; nothing reads `ambient_c` or `wind_mps` yet. US-29 fills
/// `fluid_deficit` (the dehydration cap) and `carried_kg` (the Sac's live
/// mass) from [`super::session::Realiste::mods_now`].
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Modifiers {
    /// Proximity to a known finish in automatic pacing, 0..1. Only the
    /// reversible part of central fatigue can be mobilised.
    pub finish_drive: f64,
    pub evening_alertness: f64,
    /// Fraction of trail-related stride loss avoided by automatic pacing.
    pub trail_rhythm: f64,
    /// Dry ground classification, independent of rain or equipment.
    pub trail: Option<bool>,
    pub pace_factor: Option<f64>,
    pub personal: super::calibration::Personal,
    /// Manual lake crossing. Uses water resistance instead of a walking gait.
    pub swimming: bool,
    /// Additional fractional movement cost and eccentric load avoided.
    pub cost_delta: f64,
    pub continuous_gait: bool,
    /// Fractional distance per stride at a given power. Applied before caps.
    pub stride_delta: f64,
    /// Loss of controllable downhill speed relative to the terrain limit.
    pub braking: f64,
    pub eccentric_relief: f64,
    /// Signed individual adjustments, zero for reference simulations.
    pub altitude_relief: f64,
    pub heat_relief: f64,
    pub recovery_bonus: f64,
    pub endurance_relief: f64,
    /// Carbohydrates entering circulation after gut absorption, g/h.
    pub carb_intake_g_per_h: f64,
    /// Physical mass, including footwear. Used for inventory and bulk.
    pub carried_kg: f64,
    /// Optional pair included in carried_kg. None uses the implicit reference.
    pub shoe_pair_kg: Option<f64>,
    /// US-29: fluid deficit, share of body mass (`None`: no hydration
    /// model, no cap; `Some(d)`: [`dehydration_cap`]).
    pub fluid_deficit: Option<f64>,
    /// US-30: ambient temperature, °C (none for now).
    pub ambient_c: Option<f64>,
    /// US-30: wind, m/s (none for now; no aerodynamic effect in v1).
    pub wind_mps: Option<f64>,
    /// Cosine between travel heading and meteorological wind origin.
    /// None when stopped, indoors or when the bearing is unknown.
    pub wind_alignment: Option<f64>,
    /// US-29 / US-30: multiplies the drift term (none = × 1).
    pub drift_scale: Option<f64>,
    #[serde(skip)]
    pub drift_rest: DriftRest,
    /// US-31: multiplies the Souffle's recharge rate (none = × 1). Set to
    /// `1 − souffle_recharge_froid` (0,70) in the thermal state « Froid »
    /// by [`super::session::Realiste::mods_now`]; HR and the intensity cap
    /// are untouched (page US-31).
    pub souffle_refill_scale: Option<f64>,
    /// Combined strain, normalized to 0..1.
    pub strain: f64,
    /// Slow loss of recruitable power during long efforts.
    pub power_loss: f64,
    /// US-34: speed cap of the gear matrix, m/s (`None`: the US-25 descent
    /// cap). Replaces the descent cap when set.
    pub v_max_mps: Option<f64>,
    /// US-34: the walking gait is forced (crampons on).
    pub walk_only: bool,
    /// Passe réalisme: apparent temperature at the runner (US-30), °C, for
    /// the direct heat effect on the HR (`None`: no weather, no effect).
    pub apparent_c: Option<f64>,
    /// Passe réalisme: the US-31 thermal state is « Chaud » (HR bonus).
    pub chaud: bool,
    pub clothing_heat: Option<f64>,
}

impl Modifiers {
    const REFERENCE_PAIR_KG: f64 = 0.56;

    /// Braking and long-duration load are relative to the same shod runner
    /// as economy. Choosing the reference pair must not create extra fatigue.
    pub(super) fn additional_kg(&self) -> f64 {
        let baseline = if self.continuous_gait && !self.swimming {
            self.shoe_pair_kg
                .unwrap_or(0.)
                .clamp(0., Self::REFERENCE_PAIR_KG)
        } else {
            0.
        };
        (self.carried_kg - baseline).max(0.)
    }

    /// Fractional net locomotion cost. The treadmill measurements are gross,
    /// so the offline benchmark adds resting VO2 back before comparing.
    pub(super) fn equipment_cost(&self, body_kg: f64) -> f64 {
        let total = self.carried_kg.max(0.);
        let body = body_kg.max(1.);
        if self.swimming || !self.continuous_gait {
            return total / body;
        }
        let pair = self.shoe_pair_kg.unwrap_or(0.).clamp(0., total);
        let x = (total - pair) / body;
        // PMC7523889, table 2. Piecewise linear through the low and high
        // loads (1.6 and 3.2 kg / 65.7 kg). Hold the middle load out.
        // Return to the ordinary marginal cost beyond the observed range.
        let pack = 1.06 * x.min(0.024) + 0.70 * (x - 0.024).clamp(0., 0.025) + (x - 0.049).max(0.);
        // PMID 27327023. Reference already implicit in the pace model.
        // 100 g on each foot = 200 g per pair. Bound the extrapolation.
        let shoes = if self.shoe_pair_kg.is_some() {
            let extra = pair - Self::REFERENCE_PAIR_KG;
            0.061 * extra.min(0.60) + (extra - 0.60).max(0.) / body
        } else {
            0.
        };
        pack + shoes
    }

    pub fn thermal_bpm(&self, p: &Params) -> f64 {
        let hot = thermal_hr_bpm(p, self.apparent_c, self.chaud);
        let ambient = thermal_hr_bpm(p, self.apparent_c, false);
        ambient + (hot - ambient) * self.clothing_heat.unwrap_or(1.)
    }
}

/// Where the runner is, this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Conditions {
    /// tan of the slope along the movement.
    pub slope: f64,
    pub altitude_m: f64,
    pub m_tech: f64,
    /// Direction keys held (false: the runner stands and recovers).
    pub moving: bool,
}

/// What limits the intensity.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub enum Limit {
    Endurance,
    LowReserve,
    /// US-29: fluid deficit beyond −2 % of body mass.
    Dehydration,
    Souffle,
}

/// Simplified post-absorption pool. The time constant and fraction are
/// simulation assumptions, not measured individual oxidation kinetics.
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct DietaryFuel {
    pub available_g: f64,
    pub oxidized_g: f64,
}

impl DietaryFuel {
    const TAU_S: f64 = 50. * 60.;
    const MAX_SHARE: f64 = 0.70;

    pub(super) fn step(&mut self, absorbed_g: f64, demand_g: f64, dt: f64) -> f64 {
        if dt <= 0. {
            return 0.;
        }
        // Shared effective lag for uptake into working muscle. See
        // scripts/validation for the two running tracer protocols.
        // Exact solution with a constant inflow over this interval.
        let release = -(-dt / Self::TAU_S).exp_m1();
        let potential = self.available_g * release + absorbed_g * (1. - release * Self::TAU_S / dt);
        self.available_g += absorbed_g;
        let used = potential
            .clamp(0., self.available_g)
            .min(demand_g.max(0.) * Self::MAX_SHARE);
        self.available_g -= used;
        self.oxidized_g += used;
        used
    }
}

/// As the last part of the reserve runs out, compress the upper range
/// of the dial. Keep easy work unchanged and preserve a positive slope
/// even at exhaustion. At zero reserve, full effort is sustainable power.
fn reserve_power(demand: f64, threshold: f64, reserve: f64, band: f64) -> f64 {
    let knee = 0.82 * threshold;
    if reserve >= band || demand <= knee {
        return demand;
    }
    let fraction = (reserve / band).sqrt();
    let ceiling = threshold + (1. - threshold) * fraction;
    knee + (demand - knee) * (ceiling - knee) / (1. - knee)
}

/// Physiological state carried from frame to frame.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct PhysioState {
    pub elapsed_s: f64,
    /// Exercise time (drift).
    pub moving_s: f64,
    pub glycogen_g: f64,
    /// Fat oxidation including substitution for scarce carbohydrate.
    pub fat_used_g: f64,
    /// Preferred carbohydrate use before substrate substitution.
    pub carb_demand_g: f64,
    /// Actual carbohydrate use from muscle/liver stores and dietary oxidation.
    pub carbs_used_g: f64,
    pub dietary: DietaryFuel,
    /// Souffle, 0 … 1.
    pub souffle: f64,
    /// Slow carry-over of hard work. This outlasts the acute reserve.
    pub overload: f64,
    /// Exhaustion alert and lock on the optional boost until `release_at`.
    pub souffle_empty: bool,
    pub gait: Option<GaitKind>,
    /// Intensity of the last step, share of VO2R.
    pub vo2r: f64,
    /// Standing: intensity when it stopped, and seconds since.
    pub stopped: Option<(f64, f64)>,
    /// Passe réalisme: HR elevation above rest, fast and slow compartments,
    /// bpm (the displayed HR is `rest + fast + slow` ± variability).
    pub hr_fast_bpm: f64,
    pub hr_slow_bpm: f64,
    /// Running mean of the slope (terrain coupling of the HR).
    pub slope_mean: f64,
    /// Intensity-weighted drift clock, s.
    pub drift_load_s: f64,
    /// Vertical descent while moving, m, and its eccentric-weighted
    /// equivalent (plus the long-duration term), m.
    pub descent_m: f64,
    pub ecc_m: f64,
}

/// One instant of the engine. `Copy`, built without allocation.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Readout {
    /// 0 when standing.
    pub speed_mps: f64,
    pub gait: GaitKind,
    /// Effective intensity, share of VO2R.
    pub vo2r: f64,
    pub vo2: f64,
    pub vo2max_alt: f64,
    /// VO2max_alt / VO2max.
    pub vo2max_ratio: f64,
    pub altitude_extrapolated: bool,
    pub slope_out_of_domain: bool,
    pub descent_capped: bool,
    /// HR of the model, without drift.
    pub hr_model: f64,
    /// Displayed HR (kinetics, variability), within `[HRrest, HRmax]`.
    pub hr: f64,
    /// Passe réalisme: the HR the kinetics head for (drift, heat, terrain;
    /// HRrest when standing), at most HRmax.
    pub hr_target: f64,
    pub personal_hr_bpm: f64,
    pub exercise_hr_bpm: f64,
    /// Passe réalisme: direct heat effect in the target, bpm.
    pub thermal_hr_bpm: f64,
    pub drift: f64,
    pub zone: u8,
    pub glycogen_g: f64,
    pub glycogen_frac: f64,
    pub refuel_needed: bool,
    pub souffle: f64,
    pub sustainable: f64,
    pub limit: Option<Limit>,
    pub m_tech: f64,
    /// Whole-body metabolic power, W.
    pub power_w: f64,
    /// Passe réalisme: muscular fatigue 0 … 1, the energy surcharge of this
    /// slope (share) and the descent cap in use, m/s.
    pub muscle_fatigue: f64,
    pub economy_penalty: f64,
    pub descent_cap_mps: f64,
}

/// The engine for one athlete.
#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize)]
pub struct Engine {
    #[serde(skip, default = "Params::v1")]
    pub params: &'static Params,
    pub athlete: Athlete,
    pub zones: Zones,
}

impl Engine {
    pub fn new(athlete: Athlete) -> Self {
        Self::with_params(Params::v1(), athlete)
    }

    pub fn with_params(params: &'static Params, athlete: Athlete) -> Self {
        Self {
            params,
            athlete,
            zones: Zones::new(params, athlete.threshold_fcr),
        }
    }

    /// Classify the displayed (rounded) pulse without changing the metabolic
    /// thresholds used for effort, fatigue or recovery.
    pub fn cardiac_zone(&self, hr: f64) -> u8 {
        let a = &self.athlete;
        if let Some(starts) = a.hr_zones.starts(a.hr_max) {
            return starts.partition_point(|&bpm| f64::from(bpm) <= hr.round()) as u8;
        }
        self.zones
            .zone((hr - a.hr_rest) / (a.hr_max - a.hr_rest).max(1.0) + 1e-9)
    }

    /// Gauge ticks use the same reserve scale as the continuous effort bar.
    pub fn cardiac_ticks(&self) -> [f64; 6] {
        let a = &self.athlete;
        let mut ticks = self.zones.bounds;
        if let Some(starts) = a.hr_zones.starts(a.hr_max) {
            for (tick, bpm) in ticks.iter_mut().zip(starts) {
                *tick = ((f64::from(bpm) - 0.5 - a.hr_rest) / (a.hr_max - a.hr_rest).max(1.))
                    .clamp(0., 1.);
            }
        }
        ticks
    }

    /// Middle of Z2 (0,65 VO2R).
    pub fn reference_effort(&self) -> Effort {
        Effort {
            vo2r: self.zones.middle(self.params.reference_zone),
        }
    }

    pub fn start(&self) -> PhysioState {
        PhysioState {
            elapsed_s: 0.0,
            moving_s: 0.0,
            glycogen_g: self.athlete.glycogen0_g,
            fat_used_g: 0.,
            carb_demand_g: 0.,
            carbs_used_g: 0.,
            dietary: DietaryFuel::default(),
            souffle: 1.0,
            overload: 0.,
            souffle_empty: false,
            gait: None,
            vo2r: 0.0,
            stopped: None,
            hr_fast_bpm: 0.0,
            hr_slow_bpm: 0.0,
            slope_mean: 0.0,
            drift_load_s: 0.0,
            descent_m: 0.0,
            ecc_m: 0.0,
        }
    }

    /// Passe réalisme: the HR compartments of `state` put at the steady
    /// state of this instant (the displayed HR equals the target, up to the
    /// variability). For previews and tests: a run always starts at rest.
    pub fn settle(
        &self,
        state: &mut PhysioState,
        effort: Effort,
        at: Conditions,
        mods: &Modifiers,
    ) {
        state.slope_mean = at.slope;
        let r = self.instant(state, effort, at, mods);
        let e = (r.hr_target - self.athlete.hr_rest).max(0.0);
        let share = self.params.fc_cinetique.part_rapide.clamp(0.0, 1.0);
        state.hr_fast_bpm = share * e;
        state.hr_slow_bpm = (1.0 - share) * e;
    }

    /// Speed for an absolute VO2 target (ml·kg⁻¹·min⁻¹), body mass only.
    pub fn speed_for_vo2(
        &self,
        vo2: f64,
        slope: f64,
        m_tech: f64,
        previous: Option<GaitKind>,
    ) -> Speed {
        speed_for_power(
            self.params,
            locomotion_w(self.params, vo2, slope),
            slope,
            m_tech,
            previous,
        )
    }

    /// Speed at share `f` of VO2R, at altitude `h`.
    pub fn speed_at(&self, f: f64, slope: f64, h: f64, m_tech: f64) -> Speed {
        let (alt, _) = vo2max_at(self.params, self.athlete.vo2max, h);
        self.speed_for_vo2(vo2_target(self.params, f, alt), slope, m_tech, None)
    }

    /// Displayed HR at share `fcr` of the reserve, with a drift factor.
    pub fn hr(&self, fcr: f64, drift: f64) -> (f64, f64) {
        let a = &self.athlete;
        let model = a.hr_rest + fcr * (a.hr_max - a.hr_rest);
        (model, (model * (1.0 + drift)).min(a.hr_max))
    }

    /// Glycogen used per second at share `f` of VO2R and altitude `h`, g/s.
    pub fn glycogen_rate(&self, f: f64, h: f64) -> f64 {
        let p = self.params;
        let (alt, _) = vo2max_at(p, self.athlete.vo2max, h);
        let vo2 = vo2_target(p, f, alt);
        let watts = power_w_per_kg(p, vo2) * self.athlete.mass_kg;
        watts * f_cho(p, vo2 / alt) / (p.glycogen.carb_energy_kj_per_g * 1_000.0)
    }

    /// Time at constant `f` until « Ravitaillement nécessaire », s.
    pub fn reserve_s(&self, f: f64, h: f64) -> f64 {
        let usable = self.athlete.glycogen0_g * (1.0 - self.params.glycogen.refuel_at);
        usable / self.glycogen_rate(f, h).max(1e-9)
    }

    /// The same physiological threshold anchors pacing and hard-effort
    /// capacity. Display zones have no effect on either.
    pub(super) fn threshold_reserve(&self) -> f64 {
        self.athlete
            .threshold_fcr
            .filter(|t| t.is_finite())
            .unwrap_or(self.params.souffle.drain_above_vo2r)
            .clamp(0.72, 0.88)
    }

    fn sustainable(&self, state: &PhysioState, mods: &Modifiers) -> f64 {
        let base = self.threshold_reserve();
        let drift_load = drift(self.params, state.drift_load_s) * mods.drift_scale.unwrap_or(1.);
        let fuel = state.glycogen_g / self.athlete.glycogen0_g.max(1.);
        (base
            - 0.06 * state.overload
            - 0.17 * mods.strain
            - 0.55 * drift_load.min(0.16)
            - 0.18 * (0.4 - fuel).max(0.))
        .clamp(0.54, 0.88)
    }

    /// Gross aerobic power that can be sustained from lipids alone.
    pub fn fat_capacity_w(&self) -> f64 {
        power_w_per_kg(self.params, self.athlete.vo2max)
            * self.athlete.mass_kg
            * self.params.glycogen.fat_power_fraction
    }

    /// Power available from fat, endogenous stores and the already absorbed
    /// pool. Do not spend a planned feeding in a movement probe. Use a
    /// conservative release rate valid for steps up to 60 s. The dietary
    /// share bound uses the lowest crossover in the constrained range.
    fn substrate_cap(&self, state: &PhysioState, alt: f64) -> f64 {
        let p = self.params;
        let g = &p.glycogen;
        let a = &self.athlete;
        let watts_per_vo2 = power_w_per_kg(p, 1.) * a.mass_kg;
        let fat_vo2 = g.fat_power_fraction * a.vo2max;
        let grams_to_vo2 = g.carb_energy_kj_per_g * 1000. / watts_per_vo2;
        let stores = state.glycogen_g / g.glycogen_release_s * grams_to_vo2;
        let base = fat_vo2 + stores;
        if base >= alt {
            return 1.;
        }
        let release = state.dietary.available_g / (DietaryFuel::TAU_S + 60.) * grams_to_vo2;
        let share = DietaryFuel::MAX_SHARE * f_cho(p, base / alt);
        let supplied = (base + release).min(base / (1. - share));
        ((supplied - p.vo2_rest_ml_kg_min) / (alt - p.vo2_rest_ml_kg_min).max(1e-9)).clamp(0., 1.)
    }

    /// The instant for `state` (pure: nothing advances).
    pub fn instant(
        &self,
        state: &PhysioState,
        effort: Effort,
        at: Conditions,
        mods: &Modifiers,
    ) -> Readout {
        let p = self.params;
        let a = &self.athlete;
        let (alt, extrapolated) = adapted_vo2max(p, a.vo2max, at.altitude_m, mods.altitude_relief);
        let g_frac = if a.glycogen0_g > 0.0 {
            (state.glycogen_g / a.glycogen0_g).clamp(0.0, 1.0)
        } else {
            0.0
        };
        // The sustainable fraction cannot exceed the remaining recruitment
        // ceiling, even after the acute fatigue eased at a long stop.
        let available = 1. - mods.power_loss.clamp(0., 0.32);
        let threshold = self.sustainable(state, mods).min(available);
        let mut limit = None;
        let f = if at.moving {
            let mut f = effort.vo2r.clamp(0.0, 1.0);
            if mods.continuous_gait && !mods.swimming {
                let governed = reserve_power(f, threshold, state.souffle, p.souffle.release_at);
                if governed < f {
                    limit = Some(Limit::Souffle);
                    f = governed;
                }
            }
            if f > available {
                f = available;
                limit = Some(Limit::Endurance);
            }
            let cap = low_reserve_cap(p, g_frac).min(self.substrate_cap(state, alt));
            if f > cap {
                f = cap;
                limit = Some(Limit::LowReserve);
            }
            if let Some(deficit) = mods.fluid_deficit {
                let cap = dehydration_cap(p, deficit);
                if f > cap {
                    f = cap;
                    limit = Some(Limit::Dehydration);
                }
            }
            if (!mods.continuous_gait || mods.swimming) && state.souffle_empty && f > threshold {
                f = threshold;
                limit = Some(Limit::Souffle);
            }
            f
        } else {
            // Passe réalisme: exponential return to rest (τ = 30 s).
            match state.stopped {
                Some((f0, t)) => f0 * (-t / p.fc_cinetique.tau_vo2_arret_s.max(1e-6)).exp(),
                None => state.vo2r,
            }
        };
        let requested_vo2 = vo2_target(p, f, alt);
        let net = locomotion_w(p, requested_vo2, at.slope);
        let body = a.mass_kg.max(1.);
        let load = 1. / (1. + mods.equipment_cost(body));
        let mut efficiency = load / (1. + mods.cost_delta).max(0.5);
        // Fixed-zone ghosts use a linear power to speed conversion.
        if !mods.continuous_gait && !mods.swimming {
            efficiency *= mods.pace_factor.unwrap_or(1.);
        }
        let fatigue = muscle_fatigue(p, state.ecc_m);
        let economy = economy_penalty(p, fatigue, at.slope);
        let cap_cut = fatigue * p.fatigue_musculaire.reduction_descente_max;
        let descent_cap = mods.v_max_mps.unwrap_or(f64::INFINITY).min(
            p.descent_cap_mps * (1.0 - cap_cut.clamp(0.0, 1.0)) * (1. - mods.braking)
                / at.m_tech.max(0.5),
        );
        let speed = if at.moving {
            let power = if mods.swimming {
                power_w_per_kg(p, requested_vo2)
            } else {
                net
            } * efficiency;
            if mods.swimming {
                // Gameplay calibration: 10 W/kg sustains 1 m/s. Drag grows
                // with velocity squared, so required power is cubic.
                let v = (power.max(0.) / 10.).cbrt();
                Speed {
                    v: v.min(1.65),
                    gait: state.gait.unwrap_or(GaitKind::Walk),
                    out_of_domain: false,
                    capped: v > 1.65,
                }
            } else if mods.continuous_gait {
                continuous_speed(p, power, at, state.gait, economy, mods, descent_cap)
            } else {
                speed_for_power_fatigued(
                    p,
                    power,
                    at.slope,
                    at.m_tech,
                    state.gait,
                    mods.walk_only,
                    mods.v_max_mps,
                    economy,
                    cap_cut,
                )
            }
        } else {
            Speed {
                v: 0.0,
                gait: state.gait.unwrap_or(GaitKind::Walk),
                out_of_domain: false,
                capped: false,
            }
        };
        // A terrain or gear ceiling limits realized aerobic demand too.
        // Eccentric work still accumulates on the descent, even at low HR.
        let f = if speed.capped && !mods.swimming && net > 0. {
            let ratio = required_power(p, at, mods, economy, speed) / (net * efficiency);
            if ratio < 1. {
                limit = None;
            }
            f * ratio.clamp(0., 1.)
        } else {
            f
        };
        let vo2 = vo2_target(p, f, alt);
        let e = power_w_per_kg(p, vo2);
        // A linear extrapolation over an ultra would drive even a walk to
        // HRmax. Keep short-run kinetics, smoothly saturate the base drift
        // before applying separate fluid and weather effects.
        let raw = drift(p, state.drift_load_s);
        let base_drift = if mods.continuous_gait && raw > 0.05 {
            0.05 + 0.07 * ((raw - 0.05) / 0.07).tanh()
        } else {
            raw
        };
        let d = base_drift * mods.drift_scale.unwrap_or(1.0);
        let (hr_model, hr_steady) = self.hr(f, d);
        // Conditional treadmill response above a linear reserve model.
        // Personal offsets were fitted against that linear model and replace
        // this population prior. Taper at both ends, including stopped gait.
        let exercise_hr_bpm = if at.moving
            && mods.continuous_gait
            && !mods.swimming
            && mods.personal.bounded().hr == 0.
        {
            ((70. - a.hr_rest).clamp(0., 12.) * (f / 0.45).clamp(0., 1.) * (1. - f).clamp(0., 1.))
                .min(a.hr_max - hr_steady)
        } else {
            0.
        };
        // Passe réalisme: the target (heat, terrain) and the kinetics.
        let k = &p.fc_cinetique;
        let (thermal, hr_target, personal_hr_bpm) = if at.moving {
            let thermal =
                (mods.thermal_bpm(p) * (1. - mods.heat_relief)).min(p.fc_chaleur.plafond_bpm);
            let terrain = (k.terrain_bpm_par_pente * (at.slope - state.slope_mean))
                .clamp(-k.terrain_max_bpm, k.terrain_max_bpm);
            let base = (hr_steady + exercise_hr_bpm + thermal + terrain).clamp(a.hr_rest, a.hr_max);
            let bias = if mods.continuous_gait && !mods.swimming {
                mods.personal.bounded().hr
                    * (f / 0.45).clamp(0., 1.)
                    * ((1. - f) / 0.22).clamp(0., 1.)
            } else {
                0.
            };
            let target = (base + bias).clamp(a.hr_rest, a.hr_max);
            (thermal, target, target - base)
        } else {
            (0.0, a.hr_rest, 0.)
        };
        let wobble = if at.moving {
            hr_variability(p, state.elapsed_s)
        } else {
            0.0
        };
        let hr = (a.hr_rest + state.hr_fast_bpm + state.hr_slow_bpm + wobble)
            .clamp(a.hr_rest, a.hr_max.max(a.hr_rest));
        Readout {
            speed_mps: speed.v,
            gait: speed.gait,
            vo2r: f,
            vo2,
            vo2max_alt: alt,
            vo2max_ratio: alt / a.vo2max.max(1e-9),
            altitude_extrapolated: extrapolated,
            slope_out_of_domain: speed.out_of_domain,
            descent_capped: speed.capped,
            hr_model,
            hr,
            hr_target,
            personal_hr_bpm,
            exercise_hr_bpm,
            thermal_hr_bpm: thermal,
            drift: d,
            zone: self.cardiac_zone(hr),
            glycogen_g: state.glycogen_g,
            glycogen_frac: g_frac,
            refuel_needed: g_frac <= p.glycogen.refuel_at,
            souffle: state.souffle,
            sustainable: threshold,
            limit,
            m_tech: at.m_tech,
            power_w: e * a.mass_kg,
            muscle_fatigue: fatigue,
            economy_penalty: if at.moving { economy } else { 0.0 },
            descent_cap_mps: descent_cap,
        }
    }

    /// Advances `state` by `dt` s after `r` (glycogen, Souffle, clocks,
    /// recovery).
    pub fn advance(
        &self,
        state: &mut PhysioState,
        r: &Readout,
        at: Conditions,
        mods: &Modifiers,
        dt: f64,
    ) {
        if !(dt > 0.0 && dt.is_finite()) {
            return;
        }
        let p = self.params;
        state.elapsed_s += dt;
        // Passe réalisme: HR kinetics, two compartments, exact updates.
        let k = &p.fc_cinetique;
        let elevation = (r.hr_target - self.athlete.hr_rest).max(0.0);
        let share = k.part_rapide.clamp(0.0, 1.0);
        let follow = |x: &mut f64, target: f64, tau_down: f64| {
            let tau = if target > *x {
                k.tau_montee_s
            } else {
                tau_down / (1. + mods.recovery_bonus)
            };
            *x += (target - *x) * approach(dt, tau);
        };
        follow(
            &mut state.hr_fast_bpm,
            share * elevation,
            k.tau_recuperation_rapide_s,
        );
        follow(
            &mut state.hr_slow_bpm,
            (1.0 - share) * elevation,
            k.tau_recuperation_lente_s,
        );
        if at.moving {
            state.slope_mean += (at.slope - state.slope_mean) * approach(dt, k.terrain_tau_s);
            state.drift_load_s += dt * drift_weight(p, r.vo2r) * (1. - mods.endurance_relief);
            // Muscular fatigue: eccentric D− (horizontal speed × slope)
            // and the long duration under load.
            let m = &p.fatigue_musculaire;
            if at.slope < 0.0 && !mods.swimming {
                let drop = r.speed_mps * -at.slope * dt;
                state.descent_m += drop;
                let dose = if mods.continuous_gait {
                    braking_dose(r.speed_mps, mods.additional_kg(), self.athlete.mass_kg)
                } else {
                    1.
                };
                state.ecc_m += drop
                    * dose
                    * eccentric_weight(p, r.gait, at.slope)
                    * (1. - mods.eccentric_relief.clamp(-0.4, 1.));
            }
            let long = (state.moving_s + dt - m.duree_debut_s.max(state.moving_s)).max(0.0);
            if long > 0.0 {
                let load = 1.0 + mods.additional_kg() / m.charge_ref_kg.max(1e-6);
                state.ecc_m +=
                    long / 3_600.0 * m.duree_m_par_h * load * (1. - mods.endurance_relief);
            }
        }
        if at.moving {
            state.moving_s += dt;
            state.stopped = None;
            state.gait = Some(r.gait);
        } else {
            state.drift_load_s = mods.drift_rest.recover(p, state.drift_load_s, dt, mods);
            let (f0, t) = state.stopped.unwrap_or((state.vo2r, 0.0));
            state.stopped = Some((f0, t + dt));
        }
        state.vo2r = r.vo2r;
        // Allocate the realized work once. As the mobilizable glycogen
        // flow falls, fat supplies the remainder within the power envelope
        // used by instant(). No dietary gram is credited before oxidation.
        let energy_kj = r.power_w * dt / 1000.;
        let g = &p.glycogen;
        let preferred =
            energy_kj * f_cho(p, r.vo2 / r.vo2max_alt.max(1e-9)) / g.carb_energy_kj_per_g;
        let dietary =
            state
                .dietary
                .step(mods.carb_intake_g_per_h.max(0.) * dt / 3600., preferred, dt);
        let mobilizable = state.glycogen_g * (dt / g.glycogen_release_s).min(1.);
        let endogenous = (preferred - dietary).max(0.).min(mobilizable);
        let carbs = endogenous + dietary;
        state.glycogen_g -= endogenous;
        state.carb_demand_g += preferred;
        state.carbs_used_g += carbs;
        state.fat_used_g +=
            (energy_kj - carbs * g.carb_energy_kj_per_g).max(0.) / g.fat_energy_kj_per_g;
        // W′-like balance in equivalent full-power seconds. Above the
        // sustainable fraction, integrate only excess demand. At the cap
        // there is no free recharge while the slider stays pinned.
        let s = &p.souffle;
        let intensity = if at.moving { r.vo2r } else { 0. };
        let margin = r.sustainable - intensity;
        if mods.continuous_gait && !mods.swimming {
            // Only realised work contributes, never a request blocked by terrain.
            // A hard surge costs more than the same work just above threshold.
            let excess = ((intensity - r.sustainable) / (1. - r.sustainable)).clamp(0., 1.);
            // Do not count ordinary aerobic work twice when accumulated
            // fatigue has already lowered sustainable power.
            let heavy = ((intensity - 0.65) / 0.15).clamp(0., 1.);
            let depleted = (1. - state.souffle).powi(3);
            let load =
                (excess.powi(2) / 1800. + heavy * depleted / 12000.) * (1. - mods.endurance_relief);
            let relief = (margin / r.sustainable).clamp(0., 1.);
            let recovery = relief * (1. + mods.recovery_bonus) * (1. - 0.65 * mods.strain) / 5400.;
            let rate = load + recovery;
            if rate > 0. {
                state.overload += (load / rate - state.overload) * approach(dt, 1. / rate);
            }
        }
        if margin < 0. {
            let capacity = (1. - s.drain_above_vo2r) * s.full_effort_s;
            state.souffle += margin * dt / capacity.max(1.);
        } else {
            let recovery = mods.souffle_refill_scale.unwrap_or(1.).max(0.)
                * (1. - 0.65 * mods.strain)
                * margin
                / r.sustainable;
            state.souffle += (1. - state.souffle) * -(-dt * recovery / s.refill_s).exp_m1();
        }
        state.souffle = state.souffle.clamp(0.0, 1.0);
        if state.souffle <= 0.0 {
            state.souffle_empty = true;
        } else if state.souffle_empty && state.souffle >= s.release_at {
            state.souffle_empty = false;
        }
    }

    /// One frame: the instant, then the state advanced by `dt`.
    pub fn step(
        &self,
        state: &mut PhysioState,
        effort: Effort,
        at: Conditions,
        mods: &Modifiers,
        dt: f64,
    ) -> Readout {
        let r = self.instant(state, effort, at, mods);
        self.advance(state, &r, at, mods, dt);
        r
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn athlete() -> Athlete {
        Athlete {
            mass_kg: 70.0,
            vo2max: 50.0,
            hr_max: 190.0,
            hr_rest: 50.0,
            threshold_fcr: None,
            hr_zones: Default::default(),
            glycogen0_g: 540.0,
        }
    }

    fn p() -> &'static Params {
        Params::v1()
    }

    fn flat(alt: f64, moving: bool) -> Conditions {
        Conditions {
            slope: 0.0,
            altitude_m: alt,
            m_tech: 1.0,
            moving,
        }
    }

    #[test]
    fn minetti_at_zero_3_6_run_2_5_walk() {
        assert!((cost(p(), GaitKind::Run, 0.0).c - 3.6).abs() < 1e-12);
        assert!((cost(p(), GaitKind::Walk, 0.0).c - 2.5).abs() < 1e-12);
        // Cw(0,2) = 7,877 ; Cr(0,1) = 5,968.
        assert!((cost(p(), GaitKind::Walk, 0.2).c - 7.8774).abs() < 1e-3);
        assert!((cost(p(), GaitKind::Run, 0.1).c - 5.9682).abs() < 1e-3);
    }

    #[test]
    fn minetti_domain_edges_extrapolate_up_and_clamp_down() {
        for gait in [GaitKind::Run, GaitKind::Walk] {
            let edge = cost(p(), gait, 0.45);
            assert!(!edge.out_of_domain);
            let c = match gait {
                GaitKind::Run => &p().minetti.run,
                GaitKind::Walk => &p().minetti.walk,
            };
            let up = cost(p(), gait, 0.55);
            assert!(up.out_of_domain);
            let expected = poly(c, 0.45) + poly_slope(c, 0.45) * 0.10;
            assert!((up.c - expected).abs() < 1e-9, "{gait:?}");
            assert!(up.c > edge.c);
            // Continuous at the edge.
            assert!((cost(p(), gait, 0.450_001).c - edge.c).abs() < 1e-3);
            let down = cost(p(), gait, -0.7);
            assert!(down.out_of_domain);
            assert!((down.c - poly(c, -0.45)).abs() < 1e-12);
            assert!(!cost(p(), gait, -0.45).out_of_domain);
            // Numerical derivative check.
            let h = 1e-6;
            let num = (poly(c, 0.3 + h) - poly(c, 0.3 - h)) / (2.0 * h);
            assert!((num - poly_slope(c, 0.3)).abs() < 1e-4);
        }
        // Cr(−0,45) ≈ 4,03 J/kg/m.
        assert!((cost(p(), GaitKind::Run, -0.9).c - 4.032).abs() < 0.01);
    }

    /// Page control values: VO2max 50 at 2 000 m, VO2_cible = 0,70 ×
    /// VO2max_alt (30,59) → 2,96 m/s running on the flat, 1,35 m/s walking
    /// at +20 %.
    #[test]
    fn net_power_on_flat_and_incline() {
        let e = Engine::new(athlete());
        let (alt, extrapolated) = vo2max_at(p(), 50.0, 2_000.0);
        assert!((alt - 43.7).abs() < 1e-9 && !extrapolated);
        let vo2 = 0.70 * alt;
        let flat = e.speed_for_vo2(vo2, 0.0, 1.0, None);
        assert_eq!(flat.gait, GaitKind::Run);
        assert!((flat.v - 2.62).abs() < 0.01, "flat {:.3} m/s", flat.v);
        let up = e.speed_for_vo2(vo2, 0.20, 1.0, None);
        assert_eq!(up.gait, GaitKind::Walk);
        assert!((up.v - 1.17).abs() < 0.01, "+20 % {:.3} m/s", up.v);
        // With the VO2R formula, f = 0,70 gives VO2 31,64 → 2,72 m/s.
        assert_eq!(e.speed_for_vo2(p().vo2_rest_ml_kg_min, 0., 1., None).v, 0.);
        let v = e.speed_at(0.65, 0., 0., 1.).v;
        assert!((v * 3.6 - 10.528375).abs() < 0.001);
        assert!((vo2r_for_flat_speed(p(), 50., v) - 0.65).abs() < 1e-10);
        let r = e.speed_at(0.70, 0.0, 2_000.0, 1.0);
        assert!((r.v - 2.72).abs() < 0.01, "VO2R {:.3}", r.v);
    }

    /// 3 000 m: VO2max × 0,811, slower at the same f, extrapolation flagged.
    #[test]
    fn altitude_3000_m_ratio_0_811_slower_and_flagged() {
        let e = Engine::new(athlete());
        let (alt, flag) = vo2max_at(p(), 50.0, 3_000.0);
        assert!((alt / 50.0 - 0.811).abs() < 1e-9 && flag);
        assert!(!vo2max_at(p(), 50.0, 2_800.0).1);
        let sea = e.speed_at(0.65, 0.0, 0.0, 1.0).v;
        let high = e.speed_at(0.65, 0.0, 3_000.0, 1.0).v;
        assert!(high < sea * 0.85, "sea {sea:.2} vs 3 000 m {high:.2}");
        let mut s = e.start();
        let r = e.step(
            &mut s,
            e.reference_effort(),
            flat(3_000.0, true),
            &Modifiers::default(),
            0.1,
        );
        assert!(r.altitude_extrapolated);
        assert!((r.vo2max_ratio - 0.811).abs() < 1e-9);
        // Mock-up: 52 → 48,7 / 45,4 / 42,2.
        for (h, v) in [(1_000.0, 48.7), (2_000.0, 45.4), (3_000.0, 42.2)] {
            assert!((vo2max_at(p(), 52.0, h).0 - v).abs() < 0.06, "{h}");
        }
    }

    #[test]
    fn physical_and_metabolic_load_have_the_same_shoe_reference() {
        for body in [50., 70., 95.] {
            let mut m = Modifiers {
                continuous_gait: true,
                carried_kg: 1.6,
                ..Modifiers::default()
            };
            let reference = m.equipment_cost(body);
            m.shoe_pair_kg = Some(0.56);
            m.carried_kg += 0.56;
            assert!((m.additional_kg() - 1.6).abs() < 1e-10);
            assert!((m.equipment_cost(body) - reference).abs() < 1e-10);
            m.shoe_pair_kg = Some(0.76);
            m.carried_kg += 0.2;
            assert!((m.equipment_cost(body) - reference - 0.0122).abs() < 1e-10);
            assert!((m.additional_kg() - 1.8).abs() < 1e-10);
            m.swimming = true;
            assert_eq!(m.additional_kg(), m.carried_kg);
            assert_eq!(m.equipment_cost(body), m.carried_kg / body);
        }
    }

    #[test]
    fn pack_cost_is_monotone_even_across_lab_boundaries() {
        let mut m = Modifiers {
            continuous_gait: true,
            ..Modifiers::default()
        };
        let mut prev = 0.;
        for grams in 1..=8000 {
            m.carried_kg = f64::from(grams) / 1000.;
            let current = m.equipment_cost(70.);
            assert!(current > prev && current - prev < 0.00002);
            prev = current;
        }
    }

    #[test]
    fn gait_switches_at_2_m_s_with_hysteresis() {
        assert_eq!(choose_gait(p(), 2.0, None), GaitKind::Walk);
        assert_eq!(choose_gait(p(), 2.01, None), GaitKind::Run);
        assert_eq!(choose_gait(p(), 2.08, Some(GaitKind::Walk)), GaitKind::Walk);
        assert_eq!(choose_gait(p(), 2.11, Some(GaitKind::Walk)), GaitKind::Run);
        assert_eq!(choose_gait(p(), 1.92, Some(GaitKind::Run)), GaitKind::Run);
        assert_eq!(choose_gait(p(), 1.89, Some(GaitKind::Run)), GaitKind::Walk);
    }

    #[test]
    fn descent_cap_5_m_s_over_m_tech() {
        // A strong runner downhill would exceed 5 m/s.
        let s = speed_for_power(p(), 25.0, -0.2, 1.0, None);
        assert!(s.capped && (s.v - 5.0).abs() < 1e-12);
        let s = speed_for_power(p(), 25.0, -0.2, 1.25, None);
        assert!(s.capped && (s.v - 4.0).abs() < 1e-12);
        let s = speed_for_power(p(), 10.0, 0.0, 1.0, None);
        assert!(!s.capped);
        // m_tech multiplies the cost.
        let a = speed_for_power(p(), 10.0, 0.0, 1.0, None).v;
        let b = speed_for_power(p(), 10.0, 0.0, 1.1, None).v;
        assert!((a / b - 1.1).abs() < 1e-12, "{a} vs {b}");
    }

    #[test]
    fn technicity_table() {
        let t = |d, s| m_tech(p(), d, s);
        assert_eq!(t(Some(Difficulty::T2), Surface::Normal), 1.0);
        assert_eq!(t(Some(Difficulty::T3), Surface::Normal), 1.1);
        assert_eq!(t(Some(Difficulty::T4), Surface::Normal), 1.25);
        assert_eq!(t(Some(Difficulty::T6), Surface::Normal), 1.4);
        assert_eq!(t(Some(Difficulty::Unrated), Surface::Normal), 1.0);
        assert_eq!(t(None, Surface::Normal), 1.0);
        assert!((t(Some(Difficulty::T3), Surface::Scree) - 1.2).abs() < 1e-12);
        assert!((t(None, Surface::Glacier) - 1.2).abs() < 1e-12);
        assert!((t(Some(Difficulty::T1), Surface::Rock) - 1.05).abs() < 1e-12);
        assert!((t(Some(Difficulty::T1), Surface::Snow) - 1.15).abs() < 1e-12);
        assert!((t(Some(Difficulty::T1), Surface::Gravel) - 1.03).abs() < 1e-12);
    }

    #[test]
    fn zones_by_10_percent_of_reserve_and_threshold() {
        let z = Zones::new(p(), None);
        assert_eq!(z.zone(0.45), 0);
        assert_eq!(z.zone(0.55), 1);
        assert_eq!(z.zone(0.65), 2);
        assert_eq!(z.zone(0.75), 3);
        assert_eq!(z.zone(0.85), 4);
        assert_eq!(z.zone(0.95), 5);
        assert_eq!(z.zone(1.2), 5);
        assert!((z.middle(2) - 0.65).abs() < 1e-12);
        let t = Zones::new(p(), Some(0.84));
        assert_eq!(t.bounds[3], 0.84);
        assert_eq!(t.zone(0.82), 3);
        assert_eq!(Zones::new(p(), Some(0.5)).bounds[3], 0.71);
        assert_eq!(Zones::new(p(), Some(0.99)).bounds[3], 0.89);
        // Threshold pace → share of VO2R: 4:00/km (4,17 m/s) with VO2max 60.
        let f = vo2r_for_flat_speed(p(), 60.0, 1_000.0 / 240.0);
        assert!(f > 0.7 && f < 0.95, "{f}");
    }

    /// HR at mid-Z2: 50 + 0,65 × 140 = 141 bpm (the target, then the
    /// displayed HR once settled), zone 2.
    #[test]
    fn population_pulse_preserves_personal_and_resting_hr() {
        let e = Engine::new(athlete());
        let s = e.start();
        let mut m = Modifiers {
            continuous_gait: true,
            ..Default::default()
        };
        let check =
            |m: &Modifiers, moving| e.instant(&s, Effort { vo2r: 0.55 }, flat(0., moving), m);
        assert!(check(&m, true).exercise_hr_bpm > 0.);
        assert_eq!(check(&m, false).hr_target, e.athlete.hr_rest);
        m.swimming = true;
        assert_eq!(check(&m, true).exercise_hr_bpm, 0.);
        m.swimming = false;
        m.personal.hr = 3.;
        let r = check(&m, true);
        assert_eq!(r.exercise_hr_bpm, 0.);
        assert!((r.hr_target - r.hr_model - 3.).abs() < 1e-8);
    }

    #[test]
    fn hr_by_reserve_equivalence() {
        let e = Engine::new(athlete());
        let mut s = e.start();
        let m = Modifiers::default();
        let r = e.step(&mut s, e.reference_effort(), flat(1_000.0, true), &m, 0.016);
        assert!((r.hr_target - 141.0).abs() < 1e-9, "{}", r.hr_target);
        // Passe réalisme: the run starts at rest.
        assert!((r.hr - 50.0).abs() < 1e-9, "{}", r.hr);
        let mut s = e.start();
        e.settle(&mut s, e.reference_effort(), flat(1_000.0, true), &m);
        let r = e.instant(&s, e.reference_effort(), flat(1_000.0, true), &m);
        assert!((r.hr - 141.0).abs() < 1e-9, "{}", r.hr);
        assert_eq!(r.zone, 2);
    }

    /// Drift: nothing before 15 min, +5 % per 100 min, at most HRmax, on the
    /// displayed HR only (speed unchanged).
    #[test]
    fn cardiac_drift_on_displayed_hr_only() {
        assert_eq!(drift(p(), 600.0), 0.0);
        assert_eq!(drift(p(), 900.0), 0.0);
        assert!((drift(p(), 900.0 + 6_000.0) - 0.05).abs() < 1e-12);
        let e = Engine::new(athlete());
        let m = Modifiers::default();
        let mut s = e.start();
        let r0 = e.step(&mut s, e.reference_effort(), flat(0.0, true), &m, 1.0);
        // Passe réalisme: the drift clock is `drift_load_s` (the moving
        // time at mid-Z2); the drift acts on the target HR.
        s.drift_load_s = 900.0 + 6_000.0;
        let r1 = e.instant(&s, e.reference_effort(), flat(0.0, true), &m);
        assert!(
            (r1.hr_target / r0.hr_target - 1.05).abs() < 1e-9,
            "{} → {}",
            r0.hr_target,
            r1.hr_target
        );
        assert_eq!(r1.speed_mps, r0.speed_mps);
        assert_eq!(r1.hr_model, r0.hr_model);
        s.drift_load_s = 100_000.0;
        let r2 = e.instant(&s, e.reference_effort(), flat(0.0, true), &m);
        assert_eq!(r2.hr_target, 190.0);
        let scaled = Modifiers {
            drift_scale: Some(2.0),
            ..m
        };
        s.drift_load_s = 900.0 + 6_000.0;
        let r3 = e.instant(&s, e.reference_effort(), flat(0.0, true), &scaled);
        assert!((r3.drift - 0.10).abs() < 1e-12);
    }

    /// Reference reserve at full intensity, independent of elevation;
    /// empty → threshold until 30 %.
    #[test]
    fn souffle_drains_above_85_percent_and_locks_at_threshold() {
        assert_eq!(p().souffle.full_effort_s, 360.0);
        let e = Engine::new(athlete());
        let m = Modifiers::default();
        let full = Effort { vo2r: 1.0 };
        let mut s = e.start();
        let mut t = 0.0_f64;
        while !s.souffle_empty && t < 1_000.0 {
            e.step(&mut s, full, flat(0.0, true), &m, 0.5);
            t += 0.5;
        }
        assert!((t - 360.0).abs() <= 1.0, "emptied after {t} s");
        let r = e.instant(&s, full, flat(0.0, true), &m);
        assert_eq!(r.limit, Some(Limit::Souffle));
        assert_eq!(r.vo2r, r.sustainable);
        let recover = |demand, moving, strain| {
            let mut state = s;
            for _ in 0..120 {
                e.step(
                    &mut state,
                    Effort { vo2r: demand },
                    flat(0., moving),
                    &Modifiers { strain, ..m },
                    1.,
                );
            }
            state.souffle
        };
        assert_eq!(recover(1., true, 0.), 0.);
        let easy = recover(0.32, true, 0.);
        assert!(recover(0., false, 0.) > easy && easy > 0.30);
        assert!(easy > recover(0.65, true, 0.));
        assert!(easy > recover(0.32, true, 0.7));
        // Zone 2 never drains it.
        let mut s = e.start();
        for _ in 0..1_000 {
            e.step(&mut s, e.reference_effort(), flat(0.0, true), &m, 1.0);
        }
        assert_eq!(s.souffle, 1.0);
    }

    /// Glycogen at mid-Z2 (VO2max 50, 70 kg, 1 000 m): ≈ 100 g/h, 540 g
    /// reach 25 % after ≈ 4 h; the cap falls to 50 % VO2R at 0 %.
    #[test]
    fn glycogen_depletion_and_low_reserve_cap() {
        let e = Engine::new(athlete());
        let rate_h = e.glycogen_rate(0.65, 1_000.0) * 3_600.0;
        assert!(rate_h > 70.0 && rate_h < 130.0, "{rate_h:.0} g/h");
        let reserve_h = e.reserve_s(0.65, 1_000.0) / 3_600.0;
        assert!(reserve_h > 3.0 && reserve_h < 6.0, "{reserve_h:.2} h");
        assert_eq!(low_reserve_cap(p(), 0.5), 1.0);
        assert_eq!(low_reserve_cap(p(), 0.25), 1.0);
        assert!((low_reserve_cap(p(), 0.125) - 0.75).abs() < 1e-12);
        assert!((low_reserve_cap(p(), 0.0) - 0.5).abs() < 1e-12);
        // Crossover: more carbohydrates at higher intensity.
        assert!(f_cho(p(), 0.4) < f_cho(p(), 0.7) && f_cho(p(), 0.7) < f_cho(p(), 0.9));
        assert_eq!(f_cho(p(), 2.0), 0.95);
        let m = Modifiers::default();
        let mut s = e.start();
        let mut flagged = None;
        for k in 0..(8 * 3_600) {
            let r = e.step(&mut s, Effort { vo2r: 0.9 }, flat(1_000.0, true), &m, 1.0);
            if r.refuel_needed && flagged.is_none() {
                flagged = Some(k);
            }
        }
        assert!(flagged.is_some());
        assert!(s.glycogen_g < 0.5, "{}", s.glycogen_g);
        let r = e.instant(&s, Effort { vo2r: 0.9 }, flat(1_000.0, true), &m);
        assert_eq!(r.limit, Some(Limit::LowReserve));
        assert!(r.vo2r < 0.5);
        assert!((r.power_w - e.fat_capacity_w()).abs() < 0.01);
        // Only oxidized carbohydrate offsets glycogen use.
        let mut a = e.start();
        let mut b = e.start();
        let fed = Modifiers {
            carb_intake_g_per_h: 60.0,
            ..m
        };
        for _ in 0..3_600 {
            e.step(&mut a, e.reference_effort(), flat(0.0, true), &m, 1.0);
            e.step(&mut b, e.reference_effort(), flat(0.0, true), &fed, 1.0);
        }
        let fuel = b.dietary;
        assert!((fuel.available_g + fuel.oxidized_g - 60.).abs() < 1e-8);
        assert!(fuel.oxidized_g > 0. && fuel.oxidized_g < 60.);
        assert!((b.glycogen_g - a.glycogen_g - fuel.oxidized_g).abs() < 0.5);
    }

    #[test]
    fn empty_stores_cannot_spend_unabsorbed_food_or_exceed_lipid_power() {
        let e = Engine::new(athlete());
        let mut s = e.start();
        s.glycogen_g = 0.;
        let effort = Effort { vo2r: 0.85 };
        let at = flat(0., true);
        let m = Modifiers {
            carb_intake_g_per_h: 60.,
            ..Default::default()
        };
        let initial = e.instant(&s, effort, at, &m);
        assert_eq!(initial, e.instant(&s, effort, at, &Modifiers::default()));
        assert!((initial.power_w - e.fat_capacity_w()).abs() < 1e-9);
        let mut work = 0.;
        for _ in 0..3600 {
            let previous = s.fat_used_g;
            let r = e.step(&mut s, effort, at, &m, 1.);
            work += r.power_w / 1000.;
            let fat_w = (s.fat_used_g - previous) * p().glycogen.fat_energy_kj_per_g * 1000.;
            assert!(fat_w <= e.fat_capacity_w() + 1e-6);
            assert_eq!(s.glycogen_g, 0.);
        }
        let fed = e.instant(&s, effort, at, &m);
        assert!(fed.speed_mps > initial.speed_mps);
        assert!(fed.vo2r <= p().glycogen.low_reserve_cap_vo2r);
        assert_eq!(s.carbs_used_g, s.dietary.oxidized_g);
        assert!(s.carb_demand_g > s.carbs_used_g);
        assert!((s.carbs_used_g + s.dietary.available_g - 60.).abs() < 1e-7);
        let g = &p().glycogen;
        assert!(
            (work - s.fat_used_g * g.fat_energy_kj_per_g - s.carbs_used_g * g.carb_energy_kj_per_g)
                .abs()
                < 1e-7
        );
    }

    #[test]
    fn depleted_fuel_balance_survives_stops_altitude_and_step_size() {
        let e = Engine::new(athlete());
        let simulate = |dt: usize| {
            let mut s = e.start();
            s.glycogen_g = 12.;
            let mut work = 0.;
            for t in (0..7200).step_by(dt) {
                let at = flat(
                    if t < 3600 { 1800. } else { 0. },
                    !(3300..3600).contains(&t),
                );
                let r = e.step(
                    &mut s,
                    Effort { vo2r: 0.75 },
                    at,
                    &Modifiers::default(),
                    dt as f64,
                );
                work += r.power_w * dt as f64 / 1000.;
                assert!(s.glycogen_g >= 0.);
            }
            assert!((s.carbs_used_g + s.glycogen_g - 12.).abs() < 1e-7);
            assert!((work - s.fat_used_g * 40.8 - s.carbs_used_g * 17.).abs() < 1e-7);
            work
        };
        assert!((simulate(5) / simulate(1) - 1.).abs() < 0.001);
    }

    /// Passe réalisme: standing, the VO2 returns to rest exponentially
    /// (τ = 30 s, no more linear 60 s ramp); the HR recovers on its own
    /// bi-exponential kinetics (tests below).
    #[test]
    fn stopped_vo2_back_to_rest_exponentially_and_glycogen_does_not_rise() {
        let e = Engine::new(athlete());
        let m = Modifiers::default();
        let mut s = e.start();
        for _ in 0..60 {
            e.step(&mut s, e.reference_effort(), flat(0.0, true), &m, 1.0);
        }
        let g = s.glycogen_g;
        let r = e.step(&mut s, e.reference_effort(), flat(0.0, false), &m, 30.0);
        assert_eq!(r.speed_mps, 0.0);
        assert!((r.vo2r - 0.65).abs() < 1e-12);
        let r = e.step(&mut s, e.reference_effort(), flat(0.0, false), &m, 1.0);
        let tau = p().fc_cinetique.tau_vo2_arret_s;
        assert!(
            (r.vo2r - 0.65 * (-30.0 / tau).exp()).abs() < 1e-9,
            "{}",
            r.vo2r
        );
        e.step(&mut s, e.reference_effort(), flat(0.0, false), &m, 600.0);
        let r = e.instant(&s, e.reference_effort(), flat(0.0, false), &m);
        assert!(r.vo2r < 1e-6, "{}", r.vo2r);
        assert!(r.hr >= 50.0 && r.hr < 60.0, "{}", r.hr);
        assert!(s.glycogen_g <= g);
    }

    #[test]
    fn carried_mass_slows_per_kg_of_body_plus_load() {
        let e = Engine::new(athlete());
        let mut s = e.start();
        s.gait = Some(GaitKind::Run);
        let free = e.instant(
            &s,
            e.reference_effort(),
            flat(0.0, true),
            &Modifiers::default(),
        );
        let sac = Modifiers {
            carried_kg: 7.0,
            ..Modifiers::default()
        };
        let loaded = e.instant(&s, e.reference_effort(), flat(0.0, true), &sac);
        assert!((free.speed_mps / loaded.speed_mps - 77.0 / 70.0).abs() < 1e-9);
    }

    /// US-29: no effect before −2 %, then −3 % of VO2R per extra point.
    #[test]
    fn dehydration_cap_none_before_2_percent_then_3_per_point() {
        assert_eq!(dehydration_cap(p(), 0.0), 1.0);
        assert_eq!(dehydration_cap(p(), 0.02), 1.0);
        assert!((dehydration_cap(p(), 0.03) - 0.97).abs() < 1e-12);
        assert!((dehydration_cap(p(), 0.04) - 0.94).abs() < 1e-12);
        assert!((dehydration_cap(p(), 0.024) - 0.988).abs() < 1e-12);
        let e = Engine::new(athlete());
        let s = e.start();
        let full = Effort { vo2r: 1.0 };
        let dry = Modifiers {
            fluid_deficit: Some(0.04),
            ..Modifiers::default()
        };
        let r = e.instant(&s, full, flat(0.0, true), &dry);
        assert_eq!(r.limit, Some(Limit::Dehydration));
        assert!((r.vo2r - 0.94).abs() < 1e-12);
        // Below the cap nothing changes, and −1,9 % is no limit.
        let z2 = e.instant(&s, e.reference_effort(), flat(0.0, true), &dry);
        let plain = e.instant(
            &s,
            e.reference_effort(),
            flat(0.0, true),
            &Modifiers::default(),
        );
        assert_eq!(z2, plain);
        let mild = Modifiers {
            fluid_deficit: Some(0.019),
            ..Modifiers::default()
        };
        assert_eq!(e.instant(&s, full, flat(0.0, true), &mild).limit, None);
        // The lower of the two caps wins.
        let mut low = e.start();
        low.glycogen_g = 0.0;
        let r = e.instant(&low, full, flat(0.0, true), &dry);
        assert_eq!(r.limit, Some(Limit::LowReserve));
        assert!((r.power_w - e.fat_capacity_w()).abs() < 1e-9);
    }

    #[test]
    fn step_is_cheap() {
        let e = Engine::new(athlete());
        let m = Modifiers::default();
        let mut s = e.start();
        let start = std::time::Instant::now();
        let n = 100_000;
        for k in 0..n {
            let at = Conditions {
                slope: (f64::from(k % 90) - 45.0) / 100.0,
                altitude_m: 2_000.0,
                m_tech: 1.1,
                moving: k % 7 != 0,
            };
            std::hint::black_box(e.step(&mut s, e.reference_effort(), at, &m, 0.016));
        }
        let per = start.elapsed().as_secs_f64() / f64::from(n) * 1_000.0;
        // Budget 0,1 ms per frame; debug builds included.
        assert!(per < 0.1, "{per} ms per step");
    }
}
