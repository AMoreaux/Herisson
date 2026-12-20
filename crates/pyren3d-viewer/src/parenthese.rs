//! A summer dawn on the OSM path from the refuge to the Port de Vénasque.
//! The film clock is independent of exploration speed and never serialized.
use glam::DVec2;
use pyren3d_terrain::{LocalProjection, Trail};

pub const END: f64 = 720.;
pub const ARRIVAL: f64 = 536.;
const DEPART: f64 = 28.;

pub fn ease(t: f64, start: f64, end: f64) -> f64 {
    let u = ((t - start) / (end - start)).clamp(0., 1.);
    u * u * (3. - 2. * u)
}

pub struct Dawn {
    line: Vec<(f64, DVec2)>,
    pub time: f64,
    pub paused: bool,
}

impl Dawn {
    pub fn from_trails(trails: &[Trail], projection: LocalProjection) -> Option<Self> {
        let mut points = Vec::new();
        for id in [1190012181, 219456594, 398181690, 1245189413] {
            let trail = trails.iter().find(|way| way.osm_id == id)?;
            for &(lon, lat) in &trail.coords {
                let (x, z) = projection.to_local(lon, lat);
                points.push(DVec2::new(x, z));
            }
        }
        Self::new(points)
    }

    fn new(points: Vec<DVec2>) -> Option<Self> {
        let mut line = Vec::new();
        let mut length = 0.;
        for p in points {
            if let Some(&(_, last)) = line.last() {
                let step = p.distance(last);
                if step < 0.01 {
                    continue;
                }
                if step > 100. {
                    return None;
                }
                length += step;
            }
            line.push((length, p));
        }
        (length > 1000. && length < 1500.).then_some(Self {
            line,
            time: 0.,
            paused: true,
        })
    }

    pub fn advance(&mut self, dt: f64) {
        if !self.paused {
            self.time = (self.time + dt.clamp(0., 1.)).min(END);
            self.paused = self.time >= END;
        }
    }

    pub fn scene_ms(&self) -> f64 {
        // 12 August 2026, 04:30 to 07:37 local summer time.
        1_786_501_800_000. + self.time * (187. * 60_000. / END)
    }

    pub fn position(&self, offset: f64) -> DVec2 {
        let length = self.line.last().unwrap().0;
        // Start on the path outside the hut, never inside its footprint.
        let u = ((self.time - DEPART) / (ARRIVAL - DEPART)).clamp(0., 1.);
        let d = (18. + (length - 18.) * u + offset).clamp(0., length);
        let i = self.line.partition_point(|p| p.0 < d).max(1);
        let (a, p) = self.line[i - 1];
        let (b, q) = self.line[i];
        p.lerp(q, (d - a) / (b - a))
    }

    pub fn walking(&self) -> bool {
        !self.paused && (DEPART..ARRIVAL).contains(&self.time)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_route_connects_refuge_and_pass() {
        let trails =
            pyren3d_terrain::parse_trails(include_str!("../assets/trails.geojson")).unwrap();
        let proj = LocalProjection::local_equirectangular(0.64, 42.69);
        let mut d = Dawn::from_trails(&trails, proj).unwrap();
        d.time = ARRIVAL;
        let end = d.position(0.);
        let (x, z) = proj.to_local(0.64119, 42.69266);
        assert!(end.distance(DVec2::new(x, z)) < 0.01);
    }
    #[test]
    fn dawn_stops_at_pass_and_pause_preserves_scene() {
        let mut d =
            Dawn::new((0..=120).map(|i| DVec2::new(0., -10. * i as f64)).collect()).unwrap();
        d.advance(1.);
        assert_eq!(d.time, 0.);
        assert_eq!(d.position(0.).y, -18.);
        d.paused = false;
        d.time = 200.;
        assert!(d.walking());
        let p = d.position(0.);
        d.advance(0.5);
        assert!(d.position(0.).y < p.y);
        d.paused = true;
        let sky = d.scene_ms();
        d.advance(1.);
        assert_eq!(sky, d.scene_ms());
        d.time = ARRIVAL;
        assert_eq!(d.position(0.).y, -1200.);
        d.paused = false;
        d.time = END - 0.1;
        d.advance(1.);
        assert!(d.paused && !d.walking());
        assert_eq!(d.time, END);
        assert_eq!(d.position(0.).y, -1200.);
        assert_eq!(ease(END, 640., 705.), 1.);
        assert!(Dawn::new(vec![DVec2::ZERO, DVec2::splat(900.)]).is_none());
    }
}
