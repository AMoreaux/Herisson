use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::skeleton::Rig;

#[derive(Clone, Copy, PartialEq, Default)]
pub(crate) enum Lens {
    #[default]
    Standard,
    Chest,
    Eyes,
    Tripod,
    Aerial,
}

impl Lens {
    pub fn parse(id: &str) -> Option<Self> {
        Some(match id {
            "standard" => Self::Standard,
            "chest" => Self::Chest,
            "eyes" => Self::Eyes,
            "tripod" => Self::Tripod,
            "aerial" => Self::Aerial,
            _ => return None,
        })
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::Standard => "standard",
            Self::Chest => "chest",
            Self::Eyes => "eyes",
            Self::Tripod => "tripod",
            Self::Aerial => "aerial",
        }
    }

    pub fn mounted(self) -> bool {
        matches!(self, Self::Chest | Self::Eyes)
    }

    /// Use the same skinning as the garment. Keep the horizon level, so a
    /// glance never turns the controls and a stride cannot roll the image.
    pub fn mount(
        self,
        rig: &Rig,
        joints: &[[f32; 16]; 64],
        reduced: bool,
    ) -> Option<(Vec3, f32, f32)> {
        let (bone, point, pitch, fov) = match self {
            Self::Chest => ("spine_03", Vec3::new(0., 1.335, 0.175), -28., 103.),
            // The forward wrist swings into the lower corners even on a
            // portrait phone. Leave 21 degrees above the horizon.
            Self::Eyes => ("Head", Vec3::new(0., 1.674, 0.13), -40., 123.),
            _ => return None,
        };
        let i = rig.names.iter().position(|name| name == bone)?;
        let attached = Mat4::from_cols_array(&joints[i]).transform_point3(point);
        // Keep enough forward clearance from the face, even when stabilised.
        let position = if reduced {
            Vec3::new(0., point.y, point.z.max(attached.z))
        } else {
            attached
        };
        Some((position, pitch, fov))
    }
}

/// A continuous crane move. The axis stays fixed when the walker's heading
/// changes. Cosine easing lets the camera come to rest at both ends.
pub(crate) fn aerial(heading: f32, time: f32, reduced: bool) -> (f32, f32, f32) {
    let p = if reduced {
        0.5
    } else {
        (1. - (time * 0.23).cos()) / 2.
    };
    (heading - 62. + 126. * p, 6. + 11. * p, 12. + 29. * p)
}

/// Fit all feet plus shoulder and head clearance inside a 48° frame.
/// Bounding spheres keep the subject visible even for an end-on group shot.
pub(crate) fn group_frame(
    feet: Vec3,
    others: impl Iterator<Item = Vec3>,
    aspect: f32,
) -> (Vec3, f32) {
    let (a, b) = others.fold((feet, feet), |(a, b), point| (a.min(point), b.max(point)));
    let centre = (a + b) * 0.5;
    let radius = (b - a).length() * 0.5;
    let half_angle = (24_f32.to_radians().tan() * aspect.clamp(0.25, 1.)).atan();
    (centre, (radius + 1.15) / half_angle.sin())
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn body_cameras_follow_the_real_rig_and_leave_room_for_the_hands() {
        let rig = Rig::from_glb(&parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap())
            .unwrap();
        let mut joints = [Mat4::IDENTITY.to_cols_array(); 64];
        let skin = rig.skin_matrices(&rig.rest);
        joints[..skin.len()].copy_from_slice(&skin);
        assert!(Lens::parse("unknown").is_none());
        for name in ["standard", "eyes", "chest", "tripod", "aerial"] {
            let lens = Lens::parse(name).unwrap();
            assert_eq!(lens.id(), name);
            let shot = lens.mount(&rig, &joints, false);
            assert_eq!(shot.is_some(), lens.mounted());
            if let Some((point, pitch, fov)) = shot {
                assert!(point.y > 1.3 && point.z > 0.11);
                let hand = Vec3::new(0.21, 1., 0.35) - point;
                assert!((hand.y.atan2(hand.z).to_degrees() - pitch).abs() < fov * 0.5);
                assert!(pitch + fov * 0.5 > 10.);
            }
        }
        let i = rig.names.iter().position(|n| n == "Head").unwrap();
        joints[i] = Mat4::from_translation(Vec3::X).to_cols_array();
        assert_eq!(Lens::Eyes.mount(&rig, &joints, false).unwrap().0.x, 1.);
        assert_eq!(Lens::Eyes.mount(&rig, &joints, true).unwrap().0.x, 0.);
    }

    #[test]
    fn both_wrists_enter_the_portrait_frame_during_a_walking_or_running_stride() {
        use pyren3d_terrain::trail_mode::anim::target_weights;
        let rig = Rig::from_glb(&parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap())
            .unwrap();
        let mut joints = [Mat4::IDENTITY.to_cols_array(); 64];
        for speed in [1.4, 3.2] {
            let mut visible = [0; 2];
            for sample in 0..24 {
                let pose = rig.blend(target_weights(speed, 0.), [sample as f32 / 24.; 4]);
                let skin = rig.skin_matrices(&pose);
                joints[..skin.len()].copy_from_slice(&skin);
                let (eye, pitch, fov) = Lens::Eyes.mount(&rig, &joints, false).unwrap();
                let (sin, cos) = pitch.to_radians().sin_cos();
                let world = rig.globals(&pose);
                for (side, name) in ["hand_l", "hand_r"].iter().enumerate() {
                    let i = rig.names.iter().position(|n| n == name).unwrap();
                    let hand = world[i].w_axis.truncate() - eye;
                    let depth = hand.y * sin + hand.z * cos;
                    let half = depth * (fov.to_radians() * 0.5).tan();
                    if depth > 0.055
                        && hand.x.abs() < half * 0.5
                        && (hand.y * cos - hand.z * sin).abs() < half
                    {
                        visible[side] += 1;
                    }
                }
            }
            assert!(
                visible.iter().all(|count| *count >= 4),
                "{speed}: {visible:?}"
            );
        }
    }

    #[test]
    fn portrait_fits_the_group_and_reduced_motion_stops_the_crane() {
        let group = [Vec3::new(0., 1., 5.), Vec3::new(8., 0., 0.)];
        let (centre, distance) = group_frame(Vec3::ZERO, group.into_iter(), 0.5);
        assert_eq!(centre, Vec3::new(4., 0.5, 2.5));
        assert!(distance > group_frame(Vec3::ZERO, group.into_iter(), 1.8).1);
        assert_eq!(aerial(12., 1., true), aerial(12., 12., true));
        assert_ne!(aerial(12., 1., false), aerial(12., 12., false));
    }
}
