//! Ground shared by the speed limit and the hiker's balance pose.
use super::tread::Bed;
use crate::{LocalProjection, MAHOMET_AXIS, MAHOMET_START};
use glam::Vec2;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Exposure {
    #[default]
    None,
    Ridge,
    /// +1 with the drop on the right, -1 with the drop on the left.
    Ledge(i8),
}

// The reference DEM smooths away this narrow crossing. Use the same mapped
// centreline as the rendered rock, even when its detailed tiles are absent.
fn mahomet(x: f64, y: f64, along: Vec2) -> bool {
    let (u, v) = LocalProjection::local_equirectangular(0.615, 42.66)
        .to_local(MAHOMET_START.0, MAHOMET_START.1);
    let p = Vec2::new((x - u) as f32, (y - v) as f32);
    if p.length_squared() > 33. * 33. {
        return false;
    }
    MAHOMET_AXIS.windows(2).any(|pair| {
        let a = Vec2::from(pair[0]);
        let d = Vec2::from(pair[1]) - a;
        let t = (p - a).dot(d) / d.length_squared();
        (p - (a + d * t.clamp(0., 1.))).length_squared() <= 1.25 * 1.25
            && along.dot(d.normalize()).abs() > 0.7
    })
}

/// The local shape of the ground, independent of the smoothed effort grade.
#[derive(Clone, Copy, Default)]
pub(crate) struct Footing {
    pub exposure: Exposure,
    pub grade: Option<f64>,
    steepest: f64,
    cross: f64,
}

fn transition(grade: f64, start_deg: f64, end_deg: f64) -> f64 {
    let start = start_deg.to_radians().tan();
    let end = end_deg.to_radians().tan();
    let t = ((grade - start) / (end - start)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

impl Footing {
    /// A short, steep step can disappear in the ten-metre average, or
    /// leave the walker climbing long after reaching the plateau. Keep the
    /// local response until that step has left the effort window.
    pub fn pace_grade(self, rolling: f64, recent: f64) -> f64 {
        let local = self.grade.unwrap_or(rolling);
        rolling + (local - rolling) * transition(self.steepest.max(recent), 25., 30.)
    }

    /// Horizontal caps, in m/s. Either side of a sharp crest can demand
    /// small steps even when a centred sample reads level. Crossing a face
    /// at an angle must not remove the need for stable lateral footholds.
    pub fn limit(self, speed: f64) -> f64 {
        let cap = match self.exposure {
            Exposure::Ridge => 0.25,
            Exposure::Ledge(_) => 0.18,
            Exposure::None => f64::INFINITY,
        };
        let speed = speed.min(cap);
        // Limit vertical travel to 22 cm/s on steep steps. Side slopes are
        // common on switchbacks, so only severe cross slopes slow a level
        // traverse. Never add the two penalties together.
        let along = transition(self.steepest, 25., 30.);
        let across = transition(self.cross, 38., 45.);
        let limit = |v: f64, weight: f64| speed - (speed - v).max(0.) * weight;
        limit(0.22 / self.steepest.max(0.4), along).min(limit(0.55 / self.cross.max(1.), across))
    }
}

/// All probes must be on the same height grid. A single drop at the edge
/// of a plateau, a gully, or a gap in the terrain cannot qualify.
pub(crate) fn footing(
    x: f64,
    y: f64,
    course_deg: f64,
    bed: Option<Bed>,
    height: impl Fn(f64, f64) -> Option<f32>,
) -> Footing {
    // Use the same surface for the centre and the two probes. On the bank,
    // a corrected centre between two natural samples would invent a step.
    let [cx, cy] = bed.map_or([x, y], |b| b.center);
    let Some(h) = height(cx, cy) else {
        return Footing::default();
    };
    let (s, c) = (course_deg as f32).to_radians().sin_cos();
    let along = Vec2::new(s, c);
    let right = Vec2::new(c, -s);
    let rise = |d: Vec2| height(x + f64::from(d.x), y + f64::from(d.y)).map(|z| z - h);
    let probes = if let Some(bed) = bed {
        let [[ax, ay], [bx, by]] = bed.probe(course_deg, 1.);
        (height(ax, ay).map(|z| z - h), height(bx, by).map(|z| z - h))
    } else {
        (rise(along), rise(-along))
    };
    let (Some(ahead), Some(behind)) = probes else {
        return Footing::default();
    };
    let steepest = ahead.abs().max(behind.abs());
    let mut result = Footing {
        grade: Some(f64::from(ahead - behind) * 0.5),
        steepest: f64::from(steepest),
        ..Default::default()
    };
    // The two- and five-metre probes see the hillside beyond both edges
    // of the tread. Only the explicitly mapped crest overrides the bed.
    if bed.is_some() {
        if mahomet(x, y, along) {
            result.exposure = Exposure::Ridge;
        }
        return result;
    }
    let (Some(l), Some(r)) = (rise(-right * 2.), rise(right * 2.)) else {
        return result;
    };
    result.cross = f64::from(l - r).abs() * 0.25;
    // Keep room for an undulating crest. A wall directly in the direction
    // of travel belongs to the scrambling or climbing solver.
    let drop = |p| rise(p).is_some_and(|dy| dy < -3.);
    let ridge = steepest < 0.7
        && l < 0.35
        && r < 0.35
        && ((l < -1.7 && r < -1.7) || (drop(-right * 5.) && drop(right * 5.)));
    result.exposure = if ridge || mahomet(x, y, along) {
        Exposure::Ridge
    } else if steepest < 0.38 && l > 1.35 && r < -1.7 {
        Exposure::Ledge(1)
    } else if steepest < 0.38 && r > 1.35 && l < -1.7 {
        Exposure::Ledge(-1)
    } else {
        Exposure::None
    };
    result
}

pub fn exposure(
    x: f64,
    y: f64,
    course_deg: f64,
    height: impl Fn(f64, f64) -> Option<f32>,
) -> Exposure {
    footing(x, y, course_deg, None, height).exposure
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_flanks_are_required_in_either_direction() {
        for heading in [0., 180.] {
            let classify = |h: fn(f64) -> f64| exposure(0., 0., heading, |x, _| Some(h(x) as f32));
            let side = if heading == 0. { 1 } else { -1 };
            assert_eq!(classify(|x| -x), Exposure::Ledge(side));
            assert_eq!(classify(|x| -x.abs()), Exposure::Ridge);
            assert_eq!(classify(|x| -(x.abs() - 1.).max(0.)), Exposure::Ridge);
            assert_eq!(classify(|x| -x.max(0.)), Exposure::None);
            assert_eq!(classify(|x| x.abs()), Exposure::None);
            assert_eq!(classify(|x| -0.4 * x), Exposure::None);
        }
        assert_eq!(
            exposure(0., 0., 90., |x, _| Some(-x as f32)),
            Exposure::None
        );
        assert_eq!(
            exposure(0., 0., 0., |x, _| (x < 1.).then_some(-x as f32)),
            Exposure::None
        );
    }

    #[test]
    fn the_mapped_crest_survives_a_smooth_dem_but_does_not_spill_onto_its_flanks() {
        let (x, y) = LocalProjection::local_equirectangular(0.615, 42.66)
            .to_local(MAHOMET_START.0, MAHOMET_START.1);
        for pair in MAHOMET_AXIS.windows(2) {
            let a = Vec2::from(pair[0]);
            let d = Vec2::from(pair[1]) - a;
            let heading = f64::from(d.x.atan2(d.y).to_degrees());
            for i in 0..=20 {
                let p = a + d * (i as f32 / 20.);
                let check = |dx, angle| {
                    exposure(
                        x + f64::from(p.x) + dx,
                        y + f64::from(p.y),
                        angle,
                        |_, _| Some(3350.),
                    )
                };
                assert_eq!(check(0., heading), Exposure::Ridge);
                assert_eq!(check(0., heading + 180.), Exposure::Ridge);
                assert_eq!(check(0., heading + 90.), Exposure::None);
                assert_eq!(check(4., heading), Exposure::None);
                let center = [x + f64::from(p.x), y + f64::from(p.y)];
                let bed = Bed {
                    center,
                    axis: d.normalize().as_dvec2().to_array(),
                };
                let on_path = footing(center[0], center[1], heading, Some(bed), |_, _| Some(3350.));
                assert_eq!(on_path.exposure, Exposure::Ridge);
            }
        }
    }
}
