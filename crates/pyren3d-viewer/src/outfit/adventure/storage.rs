//! One clock for shoulders, equipment, touch points and short audio grains.
//! Timed actions can be sampled at any tick, including after a reload.
use super::*;
use glam::vec3 as v;
use pyren3d_terrain::{
    aventure::{pack::StorageAction, SPEED},
    sortie::clock::FrameSteps,
    trail_mode::skeleton::Pose,
    vegetation::smoothstep as ease,
};

#[derive(Default)]
pub(crate) struct StorageClock {
    quick: Option<(StorageAction, f32)>,
    fraction: f32,
    start_fraction: f32,
}

const QUICK: f32 = 1.65;
impl StorageClock {
    pub fn start(&mut self, action: Option<StorageAction>) {
        self.start_fraction = self.fraction;
        self.quick = action.map(|a| (a, 0.));
    }

    pub fn advance(&mut self, frame: FrameSteps) {
        self.fraction = frame.alpha as f32;
        if let Some((_, t)) = &mut self.quick {
            *t += (frame.manual_intervals().map(|(dt, _)| dt).sum::<f64>() / SPEED) as f32;
            if *t >= QUICK {
                self.quick = None;
            }
        }
    }

    pub fn sample(&self, pack: &Pack) -> Option<Motion> {
        if let Some(action) = pack.access_action() {
            let time = action.total.saturating_sub(pack.busy_s()) as f32 + self.fraction;
            // The first second may already be partly spent. Keep both
            // grips attached initially and catch up before the first zip.
            let handling = action.handling as f32;
            let time = if time < handling {
                (time - self.start_fraction).max(0.) * handling / (handling - self.start_fraction)
            } else {
                time
            };
            return Some(Motion { action, time });
        }
        self.quick.map(|(action, time)| Motion { action, time })
    }
}

// These are mesh cache keys, never continuous animation parameters.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Details {
    pub item: Article,
    pub opening: &'static str,
}

#[derive(Clone, Copy)]
pub(crate) struct Motion {
    action: StorageAction,
    time: f32,
}

impl Motion {
    pub fn quick(self) -> bool {
        self.action.total == 0
    }
    fn left(self) -> bool {
        matches!(
            self.action.slot,
            "pocket" | "coatleft" | "shortleft" | "sideleft" | "jacket"
        )
    }

    // Mirror the same arc on the way back. Extra equipment time belongs
    // between rummaging and closing, never to the shoulder movement.
    fn travel(self) -> f32 {
        (self.time.min(self.action.total as f32 - self.time) / self.action.handling.max(1) as f32)
            .clamp(0., 1.)
    }
    fn inside(self) -> f32 {
        self.time - self.action.handling as f32
    }
    fn remaining(self) -> f32 {
        self.action.total as f32 - self.time - self.action.handling as f32
    }
    fn open(self) -> f32 {
        ease(0., 0.78, self.inside().min(self.remaining()))
    }
    fn lift(self) -> f32 {
        if self.quick() {
            let t = self.time / QUICK;
            ease(0.26, 0.52, t) - ease(0.64, 0.82, t)
        } else {
            let (take, replace) = if self.action.stowing {
                (self.remaining(), self.inside())
            } else {
                (self.inside(), self.remaining())
            };
            ease(1.48, 2.24, take) * ease(0.76, 1.42, replace)
        }
    }

    pub fn sound(self) -> serde_json::Value {
        let (zip, cloth, drop) = if self.quick() {
            let t = self.time / QUICK;
            (
                0.,
                if self.action.slot == "hose" {
                    0.
                } else {
                    0.65 * (ease(0.09, 0.27, t) - ease(0.34, 0.47, t) + ease(0.67, 0.79, t)
                        - ease(0.8, 0.94, t))
                },
                false,
            )
        } else {
            let arc = self.travel();
            let rub = ease(0.16, 0.38, arc) - ease(0.61, 0.9, arc);
            let search = ease(0.64, 1., self.inside()) - ease(1.62, 2.15, self.inside());
            (
                self.open(),
                rub + search,
                (-0.2..0.22).contains(&self.inside()),
            )
        };
        serde_json::json!({"time":self.time,"zip":zip,"cloth":cloth,"drop":drop})
    }

    fn destination(self, back: Mat4, height: f32, ground: f32) -> Mat4 {
        let pivot = v(0., 1.292, -0.147);
        let swing = ease(0.3, 0.95, self.travel());
        if swing == 0. {
            return back;
        }
        let arc = (std::f32::consts::PI * swing).sin();
        let pos = back
            .transform_point3(pivot)
            .lerp(v(0.035, height + ground, 0.615), swing)
            + v(0.53, 0.19, -0.035) * arc;
        let rot = Quat::from_rotation_z(-0.42 * arc)
            * Quat::from_rotation_y(-0.56 * arc)
            * Quat::from_mat4(&back)
                .normalize()
                .slerp(Quat::IDENTITY, swing);
        Mat4::from_rotation_translation(rot, pos - rot * pivot)
    }

    fn pocket(self) -> Vec3 {
        match self.action.slot {
            "pocket" => v(0.124, 1.335, 0.171),
            "flaskright" => v(-0.124, 1.335, 0.171),
            "jacket" => v(0.085, 1.31, 0.15),
            "coatleft" => v(0.154, 1.133, 0.105),
            "coatright" => v(-0.154, 1.133, 0.105),
            "shortleft" => v(0.187, 0.927, 0.046),
            "shortright" => v(-0.187, 0.927, 0.046),
            "shortback" | "bag" => v(-0.072, 1.015, -0.151),
            "sideleft" => v(0.181, 1.17, -0.158),
            "sideright" | "strap" => v(-0.181, 1.17, -0.158),
            _ => v(-0.082, 1.073, 0.159),
        }
    }

    pub fn pose(self, rig: &Rig, pose: &mut Pose, look: Outfit, ground: f32) {
        let Some(a) = look.adventure else { return };
        if self.quick() {
            let t = self.time / QUICK;
            let weight = ease(0., 0.24, t) - ease(0.82, 1., t);
            let side = if self.left() { 1. } else { -1. };
            if self.action.slot == "hose" {
                rig.glance(pose, -0.26 * weight, -0.32 * weight);
                return;
            }
            rig.glance(
                pose,
                side * 0.16 * weight,
                -0.29 * weight + 0.38 * self.lift(),
            );
            let g = rig.globals(pose);
            let point = |name, pos| {
                rig.names
                    .iter()
                    .position(|n| n == name)
                    .map_or(pos, |i| (g[i] * rig.inverse_bind[i]).transform_point3(pos))
            };
            let pocket = if self.action.slot == "pocket" && a.bag.capacity == 2000 {
                a.flask_anchor(side)
            } else {
                self.pocket()
            };
            let src = point(
                if pocket.y < 1.05 {
                    "pelvis"
                } else {
                    "spine_03"
                },
                pocket,
            );
            let dest = if self.action.consuming {
                point("Head", v(side * 0.025, 1.568, 0.208))
            } else {
                point("spine_03", v(side * 0.23, 1.206, 0.32))
            };
            let lift = self.lift();
            let arc = (std::f32::consts::PI * lift).sin();
            rig.reach_pocket(
                pose,
                self.left(),
                src.lerp(dest, lift) + v(side * 0.185, 0.015, 0.118) * arc,
                weight,
            );
            return;
        }

        let arc = self.travel();
        let grip = ease(0.13, 0.33, arc);
        let down = ease(0.47, 0.94, arc);
        let open = self.open();
        let lift = self.lift();
        let seek = open * (1. - ease(1.4, 1.82, self.inside()));
        let wave = (self.inside() * 9.).sin() * seek;
        let height = a.bag.height();
        let reach = ease(0., 0.18, arc);
        // The camp pose reaches down to a tent peg. Keep the face clear
        // of a raised lid, especially on the expedition model.
        rig.apply_posture(pose, 0., (6. + height * 12.) * down);
        rig.pack_shelter(pose, 0.88 * down, reach, |back| {
            let bag = self.destination(back, height, ground);
            let rim = bag.transform_point3(match self.action.slot {
                "rear" | "strap" => v(0., 1.33, -0.228 - a.bag.capacity as f32 * 0.0000016),
                "sideleft" => v(0.157, 1.33, -0.155),
                "sideright" => v(-0.157, 1.33, -0.155),
                _ => v(0., a.bag.top(), -0.155),
            });
            [1., -1.].map(|s| {
                let set_down = v(s * 0.43, 1.088, 0.09);
                let strap = bag.transform_point3(v(s * 0.129, 1.393, 0.143));
                let handle = bag.transform_point3(v(s * 0.122, a.bag.top() - 0.02, -0.152));
                let follow = strap.lerp(handle, ease(if s > 0. { 0.4 } else { 0.52 }, 0.8, arc));
                let work = if s > 0. {
                    rim + v(0.127, 0.039, 0.014)
                } else {
                    let zip = rim + v(-0.117 + 0.193 * open, 0.047, -0.028);
                    let search = rim + v(-0.042 + 0.055 * wave, -0.032 + 0.041 * wave.abs(), 0.);
                    let use_item = if self.action.consuming {
                        back.transform_point3(v(-0.056, 1.568, 0.225))
                    } else {
                        rim + v(-0.123, 0.202, -0.067)
                    };
                    zip.lerp(search, open).lerp(use_item, lift)
                };
                set_down.lerp(follow, grip).lerp(work, ease(0.82, 1., arc))
            })
        });
        rig.glance(pose, 0., -0.42 * down + 0.44 * lift);
    }

    pub fn prepare(self, look: &mut Outfit) {
        let Some(a) = look.adventure.as_mut() else {
            return;
        };
        let mut item = Article::default();
        if self.action.slot != "hose" && !a.hands.iter().any(|h| h.id == self.action.id) {
            if let Some((id, kind, capacity)) = Pack::public_model(self.action.id) {
                item = Article { id, kind, capacity };
                // A tool being lifted from the loops must not remain visible
                // on the back of the bag at the same time.
                if self.lift() > 0. {
                    for attached in [
                        &mut a.strapped_spikes,
                        &mut a.strapped_poles,
                        &mut a.strapped_axe,
                    ] {
                        if *attached == id {
                            *attached = "";
                        }
                    }
                }
            }
        }
        a.handling = Some(Details {
            item,
            opening: if self.quick() { "" } else { self.action.slot },
        });
    }
}

impl Motion {
    pub fn camera(self, feet: Vec3, bearing: f32, aspect: f32) -> Option<(Vec3, f32, f32)> {
        if self.quick() {
            return None;
        }
        let down = ease(0.47, 0.94, self.travel());
        let focus = feet
            + Vec3::Y * (0.91 - 0.40 * down)
            + Quat::from_rotation_y(bearing.to_radians()) * Vec3::Z * (0.26 * down);
        Some((
            focus,
            bearing - 110.,
            (2.62 - 0.45 * down).max(1.42 / aspect.max(0.35)),
        ))
    }

    pub fn equipment(
        self,
        wardrobe: &Wardrobe,
        look: Outfit,
        joints: &mut [[f32; 16]; JOINTS],
        ground: impl Fn(f32, f32) -> f32,
    ) {
        let Some(a) = look.adventure else { return };
        let Some(details) = a.handling else { return };
        let back = Mat4::from_cols_array(&joints[BAG]);
        let lift = self.lift();
        let hand = usize::from(!self.quick() || !self.left());
        let s = if hand == 0 { 1. } else { -1. };
        let palm = Mat4::from_cols_array(&joints[wardrobe.hands[hand]]).transform_point3(v(
            s * 0.815,
            1.416,
            -0.062,
        ));
        if self.quick()
            && !details.item.id.is_empty()
            && a.pockets.iter().any(|p| p.id == details.item.id)
        {
            let at = back.transform_point3(a.flask_anchor(s));
            joints[ITEM] = Mat4::from_rotation_translation(
                Quat::from_mat4(&back)
                    .normalize()
                    .slerp(Quat::from_rotation_x(-1.35), lift),
                at.lerp(palm, ease(0., 0.4, lift)),
            )
            .to_cols_array();
        } else {
            // Pinch the edge of a small wrapper, leaving its face above
            // the fingers. Orient it towards the outside of the working arm.
            let (turn, offset) = match details.item.kind {
                "food" | "care" | "battery" => (
                    Quat::from_rotation_y(s * 1.03) * Quat::from_rotation_z(-0.2 * s),
                    v(s * 0.037, 0.037, 0.015),
                ),
                "bottle" if self.action.consuming => {
                    (Quat::from_rotation_x(-1.42 * lift), Vec3::ZERO)
                }
                "axe" | "poles" => (Quat::from_rotation_z(s * 1.1), Vec3::ZERO),
                _ => (Quat::from_rotation_y(s * 0.74), Vec3::ZERO),
            };
            let reach = if self.quick() {
                self.time / QUICK
            } else {
                self.inside()
            };
            let show = if self.quick() {
                ease(0.21, 0.29, reach) - ease(0.76, 0.84, reach)
            } else {
                let (take, replace) = if self.action.stowing {
                    (self.remaining(), reach)
                } else {
                    (reach, self.remaining())
                };
                ease(1.38, 1.65, take) * ease(0.71, 0.95, replace)
            };
            joints[ITEM] = Mat4::from_scale_rotation_translation(
                Vec3::splat(show.max(0.0001)),
                turn,
                palm + offset,
            )
            .to_cols_array();
        }
        if self.quick() {
            // Carry both pole grips in the other hand during the reach.
            // Keep the other shaft on its original walking cycle.
            if self.action.slot != "hose"
                && (!a.poles.is_empty()
                    || (!a.hands[hand].id.is_empty() && a.hands[hand].id != self.action.id))
            {
                let reach = self.time / QUICK;
                let w = ease(0., 0.17, reach) - ease(0.84, 1., reach);
                let from = Mat4::from_cols_array(&joints[LEFT + hand]);
                let to = Mat4::from_cols_array(&joints[LEFT + 1 - hand]);
                let at = from
                    .w_axis
                    .truncate()
                    .lerp(to.w_axis.truncate() + v(s * 0.045, 0., 0.02), w);
                let rot = Quat::from_mat4(&from)
                    .normalize()
                    .slerp(Quat::from_mat4(&to).normalize(), w);
                joints[LEFT + hand] = Mat4::from_rotation_translation(rot, at).to_cols_array();
            }
            return;
        }
        let arc = self.travel();
        let bag = self.destination(back, a.bag.height(), ground(0.035, 0.615));
        joints[BAG] = bag.to_cols_array();
        let loosen = ease(0.21, 0.56, arc);
        joints[STRAPS] = (bag
            * Mat4::from_translation(v(0., -0.077, -0.104) * loosen)
            * Mat4::from_scale(v(1. + 0.19 * loosen, 1., 1. - 0.62 * loosen)))
        .to_cols_array();
        let (hinge, turn) = match details.opening {
            "rear" | "strap" => (
                v(0., 1.164, -0.235),
                Quat::from_rotation_x(-0.88 * self.open()),
            ),
            "sideleft" | "sideright" => (
                v(0., 1.16, -0.155),
                Quat::from_rotation_z(
                    if details.opening == "sideleft" {
                        -0.42
                    } else {
                        0.42
                    } * self.open(),
                ),
            ),
            _ => (
                v(0., a.bag.top() - 0.077, -0.057),
                Quat::from_rotation_x(1.17 * self.open()),
            ),
        };
        joints[FLAP] = (bag
            * Mat4::from_translation(hinge)
            * Mat4::from_quat(turn)
            * Mat4::from_translation(-hinge))
        .to_cols_array();
        for (i, side) in [1., -1.].into_iter().enumerate() {
            if a.poles.is_empty() && a.hands[i].id.is_empty() {
                continue;
            }
            if self.action.stowing && a.hands[i].id == self.action.id && a.hands[i].kind != "axe" {
                let transfer = ease(0.55, 0.96, arc);
                let from = Mat4::from_cols_array(&joints[LEFT + i]).w_axis.truncate();
                let scale = 1. - ease(1.7, 2.52, self.inside());
                joints[LEFT + i] = Mat4::from_scale_rotation_translation(
                    Vec3::splat(scale.max(0.0001)),
                    Quat::IDENTITY,
                    from.lerp(palm, transfer),
                )
                .to_cols_array();
                continue;
            }
            let held = Mat4::from_cols_array(&joints[LEFT + i]);
            let x = side * 0.46;
            let y = ground(x, 0.07);
            let length = if !a.poles.is_empty() {
                a.pole_drop()
            } else if a.hands[i].kind == "axe" {
                length(a.axe, 0.6)
            } else {
                0.14
            };
            let w = ease(0., 0.18, arc);
            let pos = v(x, y + length, 0.07);
            let rot = Quat::from_mat4(&held)
                .normalize()
                .slerp(Quat::from_rotation_z(-side * 0.055), w);
            joints[LEFT + i] =
                Mat4::from_rotation_translation(rot, held.w_axis.truncate().lerp(pos, w))
                    .to_cols_array();
        }
    }
}
