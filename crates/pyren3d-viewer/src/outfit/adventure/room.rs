//! WebGL rooms supply contacts in metres (Z up). Bake only the changing
//! positions into the same signed-millimetre format as the room furniture.
//! The mesh, indices and colours are reused until the outfit changes.
use super::*;
use crate::blender;

pub(crate) struct RoomActor {
    look: Outfit,
    mesh: GlbMesh,
    pub indices: Vec<u16>,
    vertices: Vec<[u8; 10]>,
    asleep: bool,
}

impl Wardrobe {
    pub(crate) fn room_actor(&mut self, outfit: Outfit, asleep: bool) -> Option<RoomActor> {
        // The room animates removable gear separately, including each boot,
        // so it can leave the character's hands and stay on the bench.
        let a = outfit.adventure?;
        let mut style = a.style;
        if asleep {
            style[6] = 0;
        }
        let look = Outfit {
            adventure: Some(Appearance {
                style,
                shirt: a.shirt,
                shorts: a.shorts,
                watch: a.watch,
                ..Default::default()
            }),
            female: outfit.female,
            top: outfit.top,
            bottom: outfit.bottom,
            waterproof: outfit.waterproof,
            diorama: outfit.diorama,
            realistic: outfit.realistic,
            cinema: outfit.cinema,
            ..Default::default()
        };
        let mut joints = [Mat4::IDENTITY.to_cols_array(); JOINTS];
        let mut mesh = self.for_slot(&mut Outfit::default(), look, &mut joints)?;
        // The extra silhouette is only needed at conversational distances.
        // Match the trail palette, cap choice and optional diorama head scale.
        let mut kit = Kit {
            mesh: &mut mesh,
            joint: self.head,
        };
        if style[3] != 0 && style[6] == 0 {
            let hair = a.hair_tone();
            let shadow = hair.map(|c| c * 0.62);
            let sheen = hair.map(|c| (c * 1.32 + 0.008).min(1.));
            kit.shaped_part(blender::ROOM_HAIR, [hair, shadow, sheen], |p| {
                look.on_head(p)
            });
        }
        if matches!(
            look.top,
            Some(TypeCouche::Veste | TypeCouche::VesteIsolante | TypeCouche::Polaire)
        ) {
            kit.joint = self.back;
            let fabric = cloth(a.shirt);
            kit.part(
                blender::ROOM_COLLAR,
                Vec3::ZERO,
                Vec3::ONE,
                [fabric, trim(a.shirt), fabric.map(|c| c * 0.55)],
            );
        }
        let indices = std::mem::take(&mut mesh.indices)
            .into_iter()
            .map(u16::try_from)
            .collect::<Result<_, _>>()
            .ok()?;
        let vertices = mesh
            .positions
            .iter()
            .zip(std::mem::take(&mut mesh.colors))
            .map(|(&p, color)| {
                let [_, r, g, b] = look.preview_color(color, p.into()).to_be_bytes();
                [0, 0, 0, 0, 0, 0, r, g, b, 0]
            })
            .collect();
        mesh.normals = Vec::new();
        Some(RoomActor {
            look,
            mesh,
            indices,
            vertices,
            asleep,
        })
    }
}

impl RoomActor {
    /// Origin, yaw, torso angle, recline, two hands, two ankles, sip, bite
    /// and the two handle radii. All pairs are anatomical left then right.
    pub fn frame(&mut self, rig: &Rig, wardrobe: &mut Wardrobe, points: &[f32]) -> Option<&[u8]> {
        if points.len() != 22 || points.iter().any(|n| !n.is_finite() || n.abs() > 32.) {
            return None;
        }
        let (s, c) = points[3].sin_cos();
        let basis = glam::Mat3::from_cols(Vec3::new(-c, s, 0.), Vec3::Z, Vec3::new(s, c, 0.));
        let hip = Vec3::from_slice(points);
        let local = |i| basis.transpose() * (Vec3::from_slice(&points[i..]) - hip);
        let (pose, origin) = rig.contact_pose(
            points[4],
            points[5],
            [local(6), local(9)],
            [local(12), local(15)],
        );
        let mut joints = actor::skin(rig, &pose);
        // This slot is already dressed. Update the virtual joints without
        // replacing the live player's mesh or allocating a new one.
        let mut slot = self.look;
        wardrobe.for_slot(&mut slot, self.look, &mut joints);
        let expression = if self.asleep {
            Expression::asleep()
        } else {
            Expression::tasting(points[18], points[19])
        };
        wardrobe.face(self.look, &mut joints, expression);
        for (i, &radius) in points[20..].iter().enumerate() {
            if radius > 0. {
                wardrobe.hold_handle(&mut joints, i, radius.min(0.06));
            }
        }
        let model = Mat4::from_mat3_translation(basis, hip - basis * origin);
        let matrices = joints.map(|m| model * Mat4::from_cols_array(&m));
        for (i, bytes) in self.vertices.iter_mut().enumerate() {
            let p = preview::deformed(&self.mesh, i, &matrices);
            for (dst, coord) in bytes[..6].chunks_exact_mut(2).zip(p.to_array()) {
                dst.copy_from_slice(&((coord * 1000.).round() as i16).to_le_bytes());
            }
        }
        Some(self.vertices.as_flattened())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn room_contacts_move_an_indexed_trail_body_without_disturbing_the_live_slot() {
        let glb = parse_glb(include_bytes!("../../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        let mut wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
        let mut live = Outfit::trail_vest();
        live.diorama = true;
        wardrobe.update(live, &mut actor::skin(&rig, &rig.rest), |_, _| 0.);
        let look = Outfit {
            adventure: Some(Appearance {
                style: [1, 2, 1, 2, 0, 0, 1],
                shirt: "kiprun-run-900-pluie-h",
                ..Default::default()
            }),
            top: Some(TypeCouche::Veste),
            ..Default::default()
        };
        let mut body = wardrobe.room_actor(look, false).unwrap();
        let has_part = |actor: &RoomActor, data: &[u8]| {
            let ([first, _, _], _) = blender::triangles(data).next().unwrap();
            actor.mesh.positions.contains(&first.to_array())
        };
        assert!(has_part(&body, blender::ROOM_COLLAR));
        assert!(!has_part(&body, blender::ROOM_HAIR));
        let uncovered = wardrobe.room_actor(look, true).unwrap();
        assert!(has_part(&uncovered, blender::ROOM_HAIR));
        let bare = Outfit {
            top: None,
            adventure: Some(Appearance::default()),
            ..look
        };
        let bare = wardrobe.room_actor(bare, false).unwrap();
        assert!(!has_part(&bare, blender::ROOM_COLLAR));
        assert!(!has_part(&bare, blender::ROOM_HAIR));
        // Three visitors can share a single 16-bit index buffer.
        assert!(3 * uncovered.vertices.len() <= usize::from(u16::MAX));
        let mut controls = [
            3.108,
            0.025,
            0.587,
            std::f32::consts::PI,
            0.108,
            0.,
            3.277,
            -0.36,
            0.899,
            2.95,
            -0.341,
            0.903,
            3.216,
            -0.327,
            0.097,
            3.0,
            -0.327,
            0.097,
            0.,
            0.,
            0.,
            0.012,
        ];
        let count = body.vertices.len();
        assert!(body.indices.len() >= glb.meshes[0].indices.len());
        assert!(body.indices.iter().all(|&i| (i as usize) < count));
        let at_table = body.frame(&rig, &mut wardrobe, &controls).unwrap().to_vec();
        assert_eq!(at_table.len(), count * 10);
        let mut highest = 0;
        for v in at_table.chunks_exact(10) {
            let at = |i: usize| i16::from_le_bytes([v[i], v[i + 1]]);
            assert!((2200..3900).contains(&at(0)) && (-900..500).contains(&at(2)));
            assert!((-90..1700).contains(&at(4)));
            highest = highest.max(at(4));
            assert_eq!(v[9], 0);
        }
        assert!(highest > 1350);
        controls[18] = 1.;
        let sip = body.frame(&rig, &mut wardrobe, &controls).unwrap();
        assert_ne!(sip, at_table);
        controls[1] = f32::NAN;
        assert!(body.frame(&rig, &mut wardrobe, &controls).is_none());
        assert_eq!(wardrobe.last, live);
    }
}
