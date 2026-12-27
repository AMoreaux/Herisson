//! A temporary cut, independent of the player's orbit and zoom. This avoids
//! flying the drone through forty metres of terrain during a two-second sip.
use crate::outfit::Handling;
use glam::Vec3;
use pyren3d_terrain::trail_mode::skeleton::habit::Habit;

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
        habit: Option<Habit>,
        feet: Vec3,
        bearing: f32,
        aspect: f32,
    ) -> Option<(Vec3, f32, f32, f32, f32)> {
        if handling.is_none() && habit.is_none() {
            self.manual = false;
            return None;
        }
        if self.manual {
            return None;
        }
        // Keep the entire bag in frame while taking it off, searching
        // through a compartment and putting it back on the shoulders.
        let (height, angle, distance, lift, span) = if let Some(motion) = handling {
            if let Some((focus, heading, range)) = motion.camera(feet, bearing, aspect) {
                return Some((focus, heading, range, range * 0.34, 0.));
            }
            (1.29, 119. * motion.detail()?, 1.77_f32, 0.26, 1.02)
        } else {
            match habit? {
                Habit::Laces | Habit::Brush => (0.72, -116., 2.1, 0.61, 1.42),
                Habit::Watch | Habit::Sleeve | Habit::Gloves | Habit::Straps | Habit::Warm => {
                    (1.25, 137., 1.65, 0.42, 1.02)
                }
                Habit::Cap | Habit::Scratch | Habit::Helmet | Habit::Yawn => {
                    (1.4, -125., 1.61, 0.11, 1.02)
                }
                Habit::Recover => (0.95, -121., 2.46, 0.64, 1.34),
                Habit::View | Habit::Stretch | Habit::Poles => (1.21, 33., 3.25, 0.6, 1.02),
            }
        };
        // Preserve horizontal space on a phone. In a crouch the visor
        // moves farther forward than the toe while the pack stays behind.
        let range = distance.max(span / aspect.max(0.35));
        Some((feet + Vec3::Y * height, bearing + angle, range, lift, 0.))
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
            director.shot(progress.and_then(drink), None, Vec3::ZERO, 12., 1.6)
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
    fn portrait_allows_room_for_the_pack_and_the_crouch() {
        let mut director = Details::default();
        let feet = Vec3::new(1., 10., 4.);
        let mut shot = |aspect| {
            director
                .shot(None, Some(Habit::Laces), feet, 20., aspect)
                .unwrap()
        };
        let wide = shot(1.6);
        let phone = shot(0.45);
        assert_eq!(phone.0, feet + Vec3::Y * 0.72);
        assert_eq!(phone.1, wide.1);
        assert!(phone.2 > wide.2 && phone.2 * 0.45 >= 1.41);
        director.interrupt();
        assert!(director
            .shot(None, Some(Habit::Laces), feet, 20., 1.6)
            .is_none());
    }
}
