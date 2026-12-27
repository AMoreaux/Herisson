//! Three local film characters. No roster entries, broadcasts or saved activity.
use super::App;
use crate::{
    outfit::{actor, Outfit},
    parenthese::ascent::Runner,
    runner_gpu::RunnerUniform,
};
use glam::{Mat4, Vec3};
use pyren3d_terrain::trail_mode::spec::ANIM_BLEND_S;

impl App {
    pub(super) fn ascent_team(&mut self, team: [Runner; 3]) {
        // Reuse the two secondary mesh slots for the duration of this shot.
        // The regular body pass resets their visibility on the next frame.
        let Some(gpu) = &mut self.gpu else { return };
        gpu.set_impostors(&[]);
        gpu.runner.visible = false;
        for other in &mut gpu.runner.others {
            other.visible = false;
        }
        let Some(rig) = &self.trail.rig else {
            return;
        };
        let light = &gpu.lighting;
        let shadow = if light.casts_shadows {
            0.32 * ((light.elevation_deg - 2.) / 6.).clamp(0., 1.)
        } else {
            0.
        };
        for (i, runner) in team.into_iter().enumerate() {
            let p = runner.point;
            let d = runner.direction;
            let ground = |at: glam::DVec2| self.trail_ground_at(at.x, at.y);
            let slope = ((ground(p + d) - ground(p - d)) * 0.5).atan().to_degrees();
            let feet = Vec3::new(p.x as f32, ground(p) as f32, p.y as f32);
            let model = Mat4::from_translation(feet)
                * Mat4::from_rotation_y(d.x.atan2(d.y) as f32)
                * Mat4::from_scale(Vec3::new(-1., 1., 1.));
            // Sample the clip from the film clock so a seek or a paused
            // orbit preserves each runner's stance, including on the ridge.
            let stride = actor::Stride::new(runner.speed, slope, false);
            let mut pose = rig.blend(stride.target, [runner.phase.fract() as f32; 4]);
            let mut posture = (0., 0.);
            stride.posture(&mut posture, ANIM_BLEND_S);
            rig.apply_posture(&mut pose, posture.0 as f32, posture.1 as f32);
            let height = |x: f32, z: f32| {
                let point = model.transform_point3(Vec3::new(x, 0., z));
                self.trail_surface(point.x.into(), point.z.into())
                    .unwrap_or(feet.y)
                    - feet.y
            };
            let normal = |x: f32, z: f32| {
                Vec3::new(
                    height(x - 0.5, z) - height(x + 0.5, z),
                    1.,
                    height(x, z - 0.5) - height(x, z + 0.5),
                )
                .normalize()
            };
            rig.foot_ik(
                &mut pose,
                &|x, z| height(x, z).clamp(-0.5, 0.5),
                &normal,
                1.,
            );
            if !self.weather.reduced {
                actor::balance(rig, &mut pose, posture.1, stride.target, 1.);
            }
            let n = model.transform_vector3(normal(0., 0.));
            let mut joints = actor::skin(rig, &pose);
            let secondary = match i {
                0 => Some(0),
                1 => None,
                _ => Some(1),
            };
            let mut body = 0.;
            let look = Outfit::ascent(i).styled(self.mobile.is_some());
            let Some(gpu) = &mut self.gpu else { return };
            if let Some(wardrobe) = &mut self.trail.wardrobe {
                body = wardrobe.body_vertices() as f32;
                if let Some(slot) = secondary {
                    gpu.dress_other_runner(slot, wardrobe, Some(look), &mut joints);
                } else if let Some(mesh) = wardrobe.update(look, &mut joints, |_, _| 0.) {
                    gpu.dress_runner(&mesh);
                }
            }
            let details = f32::from(look.detail_mask());
            let uniform = RunnerUniform {
                model: model.to_cols_array(),
                tee: [
                    [1., 0.52, 0.013, details],
                    [0.88, 0.039, 0.068, details],
                    [0.035, 0.23, 0.85, details],
                ][i],
                params: [1., shadow, 0., body],
                plane: [n.x, n.y, n.z, n.dot(feet)],
                snow: [0.; 4],
                garment: look.garment(),
                patina: [0.; 4],
                wing: RunnerUniform::NO_WING,
                launch: RunnerUniform::NO_LAUNCH,
                joints,
            };
            if let Some(slot) = secondary {
                gpu.write_other_runner(slot, &uniform);
                let other = &mut gpu.runner.others[slot];
                other.visible = true;
                other.lod0 = true;
                other.shadow_on = shadow > 0.01;
            } else {
                gpu.write_runner(&uniform);
                gpu.runner.visible = true;
                gpu.runner.shadow_on = shadow > 0.01;
            }
        }
    }
}
