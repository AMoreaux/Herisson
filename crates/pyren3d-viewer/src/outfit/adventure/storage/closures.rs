//! Secondary pieces move on the existing action clock. Everything is a
//! function of the pose and its fraction, including after a seek or reload.
use super::*;

pub(in crate::outfit) const ZIP: usize = 61;
pub(in crate::outfit) const COVER: usize = 62;
pub(in crate::outfit) const BITE: usize = 63;
// The two gestures are mutually exclusive.
const TETHER: usize = BITE;

#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::outfit) enum Seal {
    #[default]
    None,
    Screw,
    Wrapper,
}

impl Article {
    pub(super) fn bar(self) -> bool {
        self.kind == "food"
            && pyren3d_terrain::catalogue::bundled()
                .get(self.id)
                .and_then(|e| e.alimentation.as_ref())
                .is_some_and(|f| f.forme == "barre")
    }

    pub(super) fn screw(self) -> bool {
        self.kind == "bottle"
            && pyren3d_terrain::catalogue::bundled()
                .get(self.id)
                .and_then(|e| e.hydratation.as_ref())
                .is_some_and(|h| h.type_contenant == "bouteille")
    }

    pub(super) fn neck(self) -> f32 {
        // gear-models.js centres the mesh including the carrying loop.
        // The steel neck ends at 93% of the body height, below the cap.
        let h = 0.14 + 0.102 * (self.capacity as f32 / 500.).min(1.3);
        0.43 * h - 0.0167
    }

    pub(super) fn slider(self, opening: &str, load: Compression, t: f32) -> Vec3 {
        let span = 1. - 2. * t;
        let width = 0.141 + self.capacity as f32 * 0.0000009;
        match opening {
            "rear" | "strap" => v(span * width * 0.66, 1.33, self.rear(load) - 0.037),
            "sideleft" | "sideright" => {
                let x = if opening == "sideleft" { width } else { -width };
                v(1.18 * x, 1.319, -0.15 + 0.051 * span)
            }
            _ => v(
                span * width * 0.70,
                self.top() - 0.033,
                self.lid_z() - self.depth(load) * 0.87,
            ),
        }
    }
}

impl Kit<'_> {
    pub(in crate::outfit) fn zipper(&mut self, bag: Article, opening: &str, load: Compression) {
        let rail = |t| bag.slider(opening, load, t);
        let prev = self.joint;
        self.joint = BAG as u8;
        self.rod(rail(0.), rail(1.), 0.005, INK);
        self.joint = ZIP as u8;
        self.pad(Vec3::ZERO, v(0.012, 0.008, 0.011), STEEL);
        let end = v(0., 0.036, -0.017);
        self.rod(Vec3::ZERO, end, 0.005, STEEL);
        self.rod(end * 0.56, end, 0.008, YELLOW);
        self.joint = prev;
    }

    /// Keep the catalogue's original material boundaries and sealed shape.
    /// Only the cap, or the end of the wrapper, has to move independently.
    pub(in crate::outfit) fn openable(&mut self, first: usize, details: Details) {
        let mesh = &mut self.mesh;
        let end = mesh.positions.len();
        match details.seal {
            Seal::None => {}
            Seal::Screw => {
                let neck = details.item.neck();
                // Each JS triangle has its own three vertices. Keep the
                // shoulder under the cap, even where they meet at the rim.
                for i in (first..end).step_by(3) {
                    if mesh.positions[i..i + 3]
                        .iter()
                        .all(|p| p[1] >= neck - 0.0001)
                    {
                        for js in &mut mesh.joints[i..i + 3] {
                            js[0] = COVER as u8;
                        }
                    }
                }
                // Visible opening under the lifted cap.
                self.rod(Vec3::Y * (neck - 0.002), Vec3::Y * neck, 0.028, STEEL);
                self.rod(Vec3::Y * neck, Vec3::Y * (neck + 0.001), 0.023, INK);
                self.joint = TETHER as u8;
                self.rod(Vec3::ZERO, Vec3::Y, 0.0025, INK);
                self.joint = ITEM as u8;
            }
            Seal::Wrapper => {
                let half = mesh.positions[first..end]
                    .iter()
                    .map(|p| p[0].abs())
                    .fold(0.001, f32::max);
                let side = if details.hand == 0 { 1. } else { -1. };
                // The near seal peels back towards the palm while the
                // opposite end stays under the thumb. No duplicate wrapper.
                for i in first..end {
                    let t = (0.5 + 0.5 * side * mesh.positions[i][0] / half).clamp(0., 1.);
                    mesh.joints[i][1] = COVER as u8;
                    mesh.weights[i] = [1. - t, t, 0., 0.];
                }
                self.joint = BITE as u8;
                let crumb = rgb(0xb77637);
                let chocolate = rgb(0x65331e);
                let start = mesh.positions.len() as u32;
                // Mirror the section as well as the long axis so that
                // the biscuit faces have the same winding in both hands.
                for x in [-0.034, 0.066] {
                    for (y, z) in [
                        (0.017, 0.006),
                        (0.014, 0.010),
                        (-0.014, 0.010),
                        (-0.017, 0.006),
                        (-0.017, -0.006),
                        (-0.014, -0.010),
                        (0.014, -0.010),
                        (0.017, -0.006),
                    ] {
                        let y = -side * y;
                        let p = v(x * side, y, z);
                        self.vertex(
                            p,
                            v(0., y, z).normalize(),
                            if z > 0. { chocolate } else { crumb },
                        );
                    }
                }
                self.stitch(start, 8);
                for i in 1..7 {
                    self.mesh.indices.extend([
                        start,
                        start + i,
                        start + 1 + i,
                        start + 8,
                        start + 9 + i,
                        start + 8 + i,
                    ]);
                }
                for i in 0..4 {
                    let x = side * (0.015 + i as f32 * 0.013);
                    let y = if i % 2 == 0 { -0.006 } else { 0.006 };
                    self.rod(v(x, y, 0.009), v(x, y, 0.012), 0.004, crumb);
                }
                self.joint = ITEM as u8;
            }
        }
    }
}

impl Motion {
    pub(super) fn slider_transform(self, bag: Article, load: Compression) -> Mat4 {
        let open = self.open();
        let pos = bag.slider(self.action.slot, load, open);
        let flick = (std::f32::consts::PI * open).sin();
        Mat4::from_rotation_translation(
            Quat::from_rotation_z(0.5 * flick) * Quat::from_rotation_x(-0.48 * (1. - flick)),
            pos,
        )
    }

    // One hand keeps the bottle upright while the opposite palm frees the
    // threaded cap. If an arm is occupied, the cap hangs off the side.
    pub(super) fn catch_cap(self, look: Outfit) -> f32 {
        if self.quick()
            && (look.poles == Place::On
                || look.axe == Place::On
                || look
                    .adventure
                    .is_some_and(|a| !a.hands[1 - self.hand()].id.is_empty()))
        {
            return 0.;
        }
        let t = self.progress();
        if self.action.source == "hand" {
            ease(0.02, 0.20, t) - ease(0.82, 0.98, t)
        } else {
            ease(0.12, 0.29, t) - ease(0.78, 0.88, t)
        }
    }

    pub(super) fn detached(self) -> f32 {
        let t = self.progress();
        ease(0.31, 0.435, t) - ease(0.63, 0.73, t)
    }

    pub(super) fn unsealed(self) -> f32 {
        let t = self.progress();
        ease(0.23, 0.34, t) - ease(0.72, 0.81, t)
    }

    pub(super) fn cap_pivot(self, item: Article) -> Vec3 {
        Vec3::Y * (item.neck() + 0.012)
    }

    pub(super) fn cap_at(self, item: Article) -> Vec3 {
        self.cap_pivot(item) + Vec3::Y * (0.028 * self.unsealed())
    }

    pub(super) fn cover(
        self,
        look: Outfit,
        d: Details,
        other: Vec3,
        joints: &mut [[f32; 16]; JOINTS],
    ) {
        let item = Mat4::from_cols_array(&joints[ITEM]);
        let t = self.progress();
        match d.seal {
            Seal::None => {}
            Seal::Screw => {
                let pivot = self.cap_pivot(d.item);
                let free = self.detached();
                let twist = Quat::from_rotation_y(self.side() * self.unsealed() * 5.2);
                let unscrew =
                    Mat4::from_rotation_translation(twist, self.cap_at(d.item) - twist * pivot);
                let turn = self.turn(d.item);
                let held = self.catch_cap(look) > 0.;
                let (at, rotation) = if held {
                    (other, Quat::IDENTITY)
                } else {
                    let offset = v(-self.side() * 0.074, -0.047, 0.);
                    (
                        item.transform_point3(pivot + offset),
                        turn * Quat::from_rotation_z(self.side() * 1.4),
                    )
                };
                let sealed = item * unscrew;
                let cap = if free <= 0. {
                    sealed
                } else {
                    let centre = sealed.transform_point3(pivot).lerp(at, free);
                    let rot = (turn * twist).slerp(rotation, free);
                    Mat4::from_rotation_translation(rot, centre - rot * pivot)
                };
                joints[COVER] = cap.to_cols_array();
                // When the other hand is occupied, the short keeper
                // connects the cap to the shoulder of the bottle.
                let start = item.transform_point3(pivot + v(-self.side() * 0.024, -0.019, 0.));
                let dir = cap.transform_point3(pivot) - start;
                let width = if held { 0.0001 } else { free.max(0.0001) };
                joints[TETHER] = Mat4::from_scale_rotation_translation(
                    v(width, dir.length().max(0.0001), width),
                    Quat::from_rotation_arc(Vec3::Y, dir.normalize_or(Vec3::Y)),
                    start,
                )
                .to_cols_array();
            }
            Seal::Wrapper => {
                let peel = ease(0.205, 0.415, t);
                let crumple = ease(0.61, 0.745, t);
                let slide = -self.side() * 0.068 * peel;
                joints[COVER] = (item
                    * Mat4::from_scale_rotation_translation(
                        v(1., 1. - crumple * 0.61, 1. - crumple * 0.35),
                        Quat::from_rotation_x(0.28 * peel + 0.6 * crumple),
                        v(slide, 0., 0.006 * crumple),
                    ))
                .to_cols_array();
                // Feed the bar forward after each bite. The remaining piece
                // gets shorter while its tip stays precisely at the lips.
                let first = ease(0.475, 0.53, t);
                let last = ease(0.595, 0.65, t);
                let scale = (1. - first * 0.42) * (1. - last);
                let tip = Vec3::X * self.side() * 0.066;
                let thickness = (peel * (1. - last)).max(0.0001);
                joints[BITE] = (item
                    * Mat4::from_translation(tip * (1. - scale))
                    * Mat4::from_scale(v(scale.max(0.0001), thickness, thickness)))
                .to_cols_array();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pyren3d_terrain::trail_mode::glb::parse_glb;

    #[test]
    fn zipper_uses_the_same_rail_while_opening_and_closing() {
        let glb = parse_glb(include_bytes!("../../../../assets/runner.glb")).unwrap();
        let rig = Rig::from_glb(&glb).unwrap();
        for (id, capacity) in [
            ("salomon-adv-skin-5", 5_000),
            ("sac-rando-20", 20_000),
            ("sac-expedition-50", 50_000),
        ] {
            let bag = Article {
                id,
                kind: "bag",
                capacity,
            };
            let mut look = Outfit::trail_vest();
            look.adventure = Some(Appearance {
                bag,
                ..Appearance::default()
            });
            let mut wardrobe = Wardrobe::new(&rig, &glb.meshes[0]).unwrap();
            for hand in 0..2 {
                for slot in ["bag", "sideleft", "sideright", "rear"] {
                    let action = StorageAction {
                        gesture: Act::Drink,
                        id: "salomon-soft-flask-500-42",
                        hand: Some(hand),
                        source: slot,
                        slot,
                        target: "",
                        total: 12,
                        handling: 4,
                        stowing: false,
                        consuming: true,
                    };
                    let mut at = |time| {
                        let motion = Motion {
                            action,
                            time,
                            transition: Transition::default(),
                        };
                        let mut pose = rig.blend(
                            pyren3d_terrain::trail_mode::anim::target_weights(0., 0.),
                            [0.; 4],
                        );
                        motion.prepare(&mut look);
                        motion.pose(&rig, &mut pose, look, 0.);
                        motion.contact(&rig, &mut pose, look);
                        let mut joints = [Mat4::IDENTITY.to_cols_array(); JOINTS];
                        for (j, m) in joints.iter_mut().zip(rig.skin_matrices(&pose)) {
                            *j = m;
                        }
                        if let Some(mesh) = wardrobe.update(look, &mut joints, |_, _| 0.) {
                            assert!(mesh.joints.iter().any(|j| j[0] == ZIP as u8));
                        }
                        motion.equipment(&wardrobe, look, &mut joints, |_, _| 0.);
                        let slider = Mat4::from_cols_array(&joints[ZIP]);
                        let palm = Mat4::from_cols_array(&joints[wardrobe.hands[hand]])
                            .transform_point3(Rig::grip_anchor(hand == 0));
                        let gap = palm.distance(slider.transform_point3(v(0., 0.036, -0.017)));
                        assert!(gap < 0.003, "{capacity} {hand} {slot} {time} {gap}");
                        slider.w_axis
                    };
                    let [start, middle, back] = [4., 4.39, 7.61].map(&mut at);
                    assert!(start.distance(middle) > 0.045);
                    assert!(middle.distance(back) < 0.001);
                }
            }
        }
    }
}
