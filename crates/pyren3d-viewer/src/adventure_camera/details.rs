//! A temporary cut, independent of the player's orbit and zoom. This avoids
//! flying the drone through forty metres of terrain during a two-second sip.
use crate::outfit::Handling;
use glam::Vec3;

#[derive(Default)]
pub(crate) struct Details {
    manual: bool,
}

impl Details {
    /// A drag or a pinch wins for the rest of the action, including its
    /// preparation before the first close-up and any linked pack accesses.
    pub fn interrupt(&mut self) {
        self.manual = true;
    }

    pub fn shot(
        &mut self,
        handling: Option<Handling>,
        feet: Vec3,
        bearing: f32,
        aspect: f32,
    ) -> Option<(Vec3, f32, f32, f32, f32)> {
        let Some(motion) = handling else {
            self.manual = false;
            return None;
        };
        if self.manual {
            return None;
        }
        // Keep the entire bag in frame while taking it off, searching
        // through a compartment and putting it back on the shoulders.
        if let Some((focus, heading, range)) = motion.camera(feet, bearing, aspect) {
            return Some((focus, heading, range, range * 0.34, 0.));
        }
        let angle = 119. * motion.detail()?;
        let range = 1.77_f32.max(1.02 / aspect.max(0.35));
        Some((feet + Vec3::Y * 1.29, bearing + angle, range, 0.26, 0.))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::aventure::pack::{StorageAction, StorageGesture};

    fn drink(progress: f32) -> Option<Handling> {
        let action = StorageAction {
            gesture: StorageGesture::Drink,
            id: "salomon-soft-flask-500-42",
            slot: "hand",
            source: "hand",
            hand: Some(0),
            target: "",
            consuming: true,
            stowing: false,
            total: 0,
            handling: 0,
        };
        Some(Handling::from_event((action, progress)))
    }

    #[test]
    fn only_the_swallow_gets_a_close_up_and_input_lasts_until_the_hand_is_free() {
        let mut director = Details::default();
        let mut show = |progress: Option<f32>, interrupt| {
            if interrupt {
                director.interrupt();
            }
            director.shot(progress.and_then(drink), Vec3::ZERO, 12., 1.6)
        };
        assert!(show(Some(0.05), false).is_none());
        let (focus, heading, ..) = show(Some(0.5), false).unwrap();
        assert_eq!(heading, 131.);
        assert_eq!(focus.y, 1.29);
        assert!(show(Some(0.56), true).is_none());
        assert!(show(Some(0.61), false).is_none());
        assert!(show(None, false).is_none());
        assert!(show(Some(0.45), false).is_some());
        assert!(show(Some(0.9), false).is_none());
    }

    #[test]
    fn portrait_allows_room_for_the_drinking_hand() {
        let mut director = Details::default();
        let feet = Vec3::new(1., 10., 4.);
        let mut shot = |aspect| director.shot(drink(0.5), feet, 20., aspect).unwrap();
        let wide = shot(1.6);
        let phone = shot(0.45);
        assert_eq!(phone.0, feet + Vec3::Y * 1.29);
        assert_eq!(phone.1, wide.1);
        assert!(phone.2 > wide.2 && phone.2 * 0.45 >= 1.01);
        director.interrupt();
        assert!(director.shot(drink(0.5), feet, 20., 1.6).is_none());
    }
}
