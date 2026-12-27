//! Render a local passer-by with the same rig and ground as the player.
//! No roster entry, public position, map marker or nameplate.
use super::{App, BodyLod};
use crate::adventure_encounter::{trail_ahead, Hiker};
use glam::{DVec2, Vec3};

pub(super) const HIKER: &str = "local-hiker";

impl App {
    pub(super) fn passing_hiker(&mut self, dt: f64) -> Option<Hiker> {
        let outside =
            self.walking_landscape() && self.dawn.is_none() && self.sun_light().elevation_deg >= 2.;
        let a = self.trail.adventure.as_mut()?;
        let [x, _, z] = self.trail.feet;
        let p = DVec2::new(x, z);
        let weather = self.weather.scene_conditions.as_ref();
        if !outside
            || a.party.size() > 1
            || a.book.indoors
            || a.pack.camped()
            || a.journey.resting()
            || a.journey.waiting()
            || a.wake.is_some()
            || a.departure.is_some()
            || self.trail.free.swimming
            || weather.is_some_and(|w| w.visibility_m < 100. || w.precip_mm_h >= 6.)
        {
            a.encounter = Default::default();
            return None;
        }
        if !a.playback.paused() && !a.party.paused() {
            let route = |forward| {
                if let Some(line) = self.trail.walk.resume_line(&self.trail.free) {
                    return line;
                }
                self.trail
                    .snap_index
                    .as_ref()
                    .map_or_else(Vec::new, |(_, index)| {
                        trail_ahead(index, &self.trail_state.world, p, forward)
                    })
            };
            let land = |q: DVec2| {
                let areas = self.trail_state.areas.as_ref()?;
                if areas.swimming_at(q.x, q.y) || areas.in_glacier(q.x, q.y) {
                    return None;
                }
                super::super::app_trail::drawn_ground(
                    &self.layout,
                    &self.heights,
                    &self.trail.drawn,
                    self.relief.stride(),
                    q.x,
                    q.y,
                )
                .map(f64::from)
            };
            a.encounter
                .advance(dt, p, self.trail.heading, self.trail.speed, route, land);
        }
        a.encounter.hiker
    }

    pub(in crate::app) fn hiker_contact(&self) -> Option<(Vec3, u8)> {
        let h = self.trail.adventure.as_ref()?.encounter.hiker?;
        let body = self.mp.bodies.get(HIKER)?;
        if !matches!(body.lod, BodyLod::Mesh0 | BodyLod::Mesh1) || h.alpha < 0.5 {
            return None;
        }
        let [x, z] = h.point.to_array();
        let y = self.trail_surface(x, z)?;
        Some((
            Vec3::new(x as f32, y, z as f32),
            u8::from(body.phases[1] >= 0.5),
        ))
    }
}
