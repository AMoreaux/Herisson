//! A distant, simulated discharge in Discovery. The weather source reports
//! storm conditions, never the location of an individual strike.
use glam::Vec2;
use pyren3d_terrain::vegetation::CandidateRng;

#[derive(Clone, Copy)]
pub struct Strike {
    pub id: u32,
    start_ms: f64,
    direction: Vec2,
    pub distance_m: f32,
}

impl Strike {
    pub fn new(id: u32, start_ms: f64) -> Self {
        let mut rng = CandidateRng::new(0x5a17_2026, id, 1);
        // Keep the first strike over the southern skyline at La Besurta.
        // Subsequent discharges wander around the massif in world space.
        let bearing = if id == 1 {
            2.98
        } else {
            2.98 + (id - 1) as f32 * 0.79 + (rng.next_f32() - 0.5) * 1.3
        };
        Self {
            id,
            start_ms,
            direction: Vec2::new(bearing.sin(), bearing.cos()),
            distance_m: 1050. + rng.next_f32() * 1450.,
        }
    }

    // Place the discharge in the shot and keep the original propagation delay.
    pub fn story(seconds: f64, now: f64, heading: f32) -> Option<Self> {
        let beats = [12., 31., 52., 64., 87., 111., 130., 153., 178., 199.];
        let index = beats.iter().rposition(|&s| s <= seconds)?;
        let age = seconds - beats[index];
        if age > 9. {
            return None;
        }
        let mut strike = Self::new(1000 + index as u32, now - age * 1000.);
        let angle = (heading + if index % 2 == 0 { 10. } else { -12. }).to_radians();
        strike.direction = Vec2::new(angle.sin(), angle.cos());
        Some(strike)
    }

    pub fn sky(self, now_ms: f64) -> [f32; 4] {
        let age = ((now_ms - self.start_ms) / 1000.) as f32;
        // A single pulse with a longer cloud afterglow.
        let intensity = if (0.0..0.56).contains(&age) {
            (-age * 8.).exp() * (1. - age / 0.56)
        } else {
            0.
        };
        [
            self.direction.x,
            self.direction.y,
            (self.id % 1024) as f32,
            intensity,
        ]
    }

    /// The listener can turn during the delay. Only send the event around
    /// arrival, so reopening a suspended tab cannot replay an old storm.
    pub fn thunder(self, now_ms: f64, right: Vec2) -> Option<(u32, f32, f32)> {
        let elapsed = ((now_ms - self.start_ms) / 1000.) as f32 - self.distance_m / 343.;
        (0.0..0.65).contains(&elapsed).then(|| {
            (
                self.id,
                1050. / self.distance_m,
                self.direction.dot(right).clamp(-1., 1.),
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn story_lightning_is_timed_and_has_a_delayed_echo() {
        assert!(Strike::story(0., 0., 0.).is_none());
        let s = Strike::story(52., 1000., 0.).unwrap();
        assert!(s.sky(1000.)[3] > 0.9);
        assert!(s.thunder(1000., Vec2::X).is_none());
        assert!(s
            .thunder(1100. + f64::from(s.distance_m) / 0.343, Vec2::X)
            .is_some());
        assert_eq!(Strike::story(180., 0., 0.).unwrap().id, 1008);
        assert_eq!(Strike::story(199., 0., 0.).unwrap().id, 1009);
        assert!(Strike::story(209., 0., 0.).is_none());
    }
    #[test]
    fn light_precedes_a_single_directional_arrival_window() {
        for id in 1..100 {
            let strike = Strike::new(id, 500.);
            let arrival = 500. + 1000. * f64::from(strike.distance_m / 343.);
            assert!((3500.0..8000.0).contains(&arrival));
            assert_eq!(strike.sky(500.)[3], 1.);
            assert!(strike.sky(680.)[3] < strike.sky(580.)[3]);
            assert_eq!(strike.sky(arrival)[3], 0.);
            assert!(strike.thunder(arrival - 1., Vec2::X).is_none());
            let (n, level, pan) = strike.thunder(arrival + 1., strike.direction).unwrap();
            assert_eq!(n, id);
            assert!((0.4..=1.).contains(&level));
            assert!(pan > 0.999);
            assert!(strike.thunder(arrival + 50., -strike.direction).unwrap().2 < -0.999);
            assert!(strike.thunder(arrival + 700., Vec2::X).is_none());
        }
    }
}
