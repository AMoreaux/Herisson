//! A single, reversible move relative to the live trail camera. Nothing here
//! changes the player's heading, zoom, destination or simulation clock.

/// Height above the focus, independent of screen size.
pub(crate) const AERIAL_HEIGHT: f32 = 240.;
pub(crate) const AERIAL_TILT: f32 = 75.;
/// Keep a nonzero horizontal direction for look_to_lh.
pub(crate) const MAX_TILT: f32 = 89.9;

// Frame the van and exit from the car park, then the terrace.
// Keep the full approach in frame and ease out on the way to the trail.
pub(crate) fn courtyard(x: f32, z: f32) -> f32 {
    use pyren3d_terrain::aventure_atlas::records::{HOSPICE_ACCESS, HOSPICE_POS};
    let proximity = |[east, north]: [f64; 2]| {
        let distance = (x - east as f32).hypot(z - north as f32);
        let t = ((30. - distance) / 22.).clamp(0., 1.);
        t * t * (3. - 2. * t)
    };
    (0.55 * proximity(HOSPICE_POS)).max(0.9 * proximity(*HOSPICE_ACCESS.last().unwrap()))
}

#[derive(Default)]
pub(crate) struct Panorama {
    progress: f32,
}

impl Panorama {
    /// Ease into the view over eight seconds. Input returns control on the
    /// first frame, while the framing settles back over half a second.
    pub fn advance(&mut self, dt: f32, looking: bool, enabled: bool) -> f32 {
        if !enabled {
            self.progress = 0.;
        } else {
            let rate = if looking { 1. / 8. } else { -2. };
            self.progress = (self.progress + dt * rate).clamp(0., 1.);
        }
        let t = self.progress;
        t * t * (3. - 2. * t)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aerial_focus_stays_centered_even_at_maximum_tilt() {
        use crate::project::{camera_forward, camera_view_proj, project_css};
        let focus = glam::Vec3::new(2927., 2140., 1035.);
        for tilt in [AERIAL_TILT, MAX_TILT] {
            for heading in [0., 90., 215.] {
                let eye = focus
                    - camera_forward(heading, -tilt) * (AERIAL_HEIGHT / tilt.to_radians().sin());
                for (w, h) in [(390., 844.), (1280., 720.)] {
                    let matrix = camera_view_proj(eye, heading, -tilt, 55., w / h, 1., 80000.);
                    let (x, y) = project_css(matrix, focus, w, h).unwrap();
                    assert!((x - w / 2.).abs() < 0.1 && (y - h / 2.).abs() < 0.1);
                }
            }
        }
    }

    #[test]
    fn courtyard_keeps_the_door_visible_and_restores_the_trail_camera() {
        let [x, z] = pyren3d_terrain::aventure_atlas::records::HOSPICE_POS.map(|v| v as f32);
        assert_eq!(courtyard(x, z), 0.55);
        let [dx, dz] = pyren3d_terrain::aventure_atlas::records::HOSPICE_ACCESS[8];
        assert_eq!(courtyard(dx as f32, dz as f32), 0.9);
        assert_eq!(courtyard(x + 19., z), 0.275);
        assert_eq!(courtyard(x, z - 30.), 0.);
    }

    #[test]
    fn framing_tracks_elapsed_time_and_never_orbits_or_accumulates() {
        for hz in [24, 30, 60, 120] {
            let mut view = Panorama::default();
            let mut amount = 0.;
            for frame in 1..=12 * hz {
                amount = view.advance(1. / hz as f32, true, true);
                if frame == 4 * hz {
                    assert!((amount - 0.5).abs() < 0.001);
                }
            }
            assert_eq!(amount, 1.);
            assert!(view.advance(0.1, false, true) < 1.);
            for _ in 0..hz {
                amount = view.advance(1. / hz as f32, false, true);
            }
            assert_eq!(amount, 0.);
        }
    }

    #[test]
    fn switching_views_or_reducing_motion_clears_the_offset_immediately() {
        let mut view = Panorama::default();
        for _ in 0..40 {
            view.advance(0.1, true, true);
        }
        assert_eq!(view.advance(0., true, false), 0.);
        assert_eq!(view.advance(0.1, false, true), 0.);
    }
}
