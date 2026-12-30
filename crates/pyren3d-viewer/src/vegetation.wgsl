// « Végétation et rochers » (US-21), appended to shader.wgsl (frame
// uniforms, sun, shadow map, fog, srgb_to_linear) after the constants
// written by vegetation_gpu.rs (VEG_FADE_SHARE, VEG_FADE_MIN,
// VEG_HYSTERESIS, VEG_NEAR_FROM, VEG_NEAR_TO, VEG_NEVE_VOLUME).
//
// One instanced draw per model × LOD band. The vertex stage computes the
// band weights of `pyren3d_terrain::vegetation::lod` (cross-fades with 3 %
// hysteresis from the instance's band state), the fade near the camera and
// the thinning by height above ground. Trees switch as whole instances,
// realistic stones contract into their footprint and illustrated rocks
// and snow use a Bayer pattern. The fragment stage lights
// like the terrain: sun, sky, bounce, received cast shadows, haze. No
// hillshade on the elements.

struct VegDraw {
    // x kind (0 tree, 1 snag, 2 block, 3 clast, 4 névé, 5 impostor, 6 tuft),
    // y band, z threshold count, w crown sway gain (0 off, 1 calm, more
    // in the wind, US-30).
    info: vec4<f32>,
    // Distances xyz, material in w (pine, granite, grass, gravel).
    // Realistic stones use the spare y threshold for focal length in pixels.
    thresholds: vec4<f32>,
    // x height visibility, y shadow range, z flatten distance, w small-block range.
    // Tree meshes use zw for top ring offset and inverse unit crown diameter.
    params: vec4<f32>,
    // Torso xyz. w = 1 for the runner, 2 adds crown detail and lens clearance.
    // From 2 to 3, open the sightline for a ridge panorama.
    runner: vec4<f32>,
}

@group(2) @binding(0)
var<uniform> veg: VegDraw;

struct VegIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) part: f32,
    @location(3) inst_pos: vec3<f32>,
    // size, yaw, shape, LOD state
    @location(4) inst_a: vec4<f32>,
    // ground gradient east and north, random, model. Trees store crown diameter
    // in x (metres, zero for procedural trees), packed habit in y.
    @location(5) inst_b: vec4<f32>,
    @location(6) inst_tint: vec4<f32>,
}

struct VegOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    // Single-band ground geometry only.
    @location(3) fade: f32,
    // Unit-space x, y, the model id, the part (1 foliage).
    @location(4) local: vec4<f32>,
    // Stem radius in crown diameters for surveyed trees, zero otherwise.
    @location(5) @interpolate(flat) stem: f32,
    // Insertion, branch lift, yaw, model. Perspective interpolation of
    // model 6 can round it below 6 and paint dark fir pixels on a beech.
    @location(6) @interpolate(flat) tree: vec4<f32>,
}

fn veg_fade_width(t: f32) -> f32 {
    return max(t * VEG_FADE_SHARE, VEG_FADE_MIN);
}

// Progress across a threshold, as seen by an instance in band `state`.
fn veg_crossing(d: f32, t: f32, k: f32, state: f32) -> f32 {
    let h = select(-VEG_HYSTERESIS, VEG_HYSTERESIS, state <= k + 0.5);
    let w = veg_fade_width(t);
    return clamp((d - (t * (1.0 + h) - w)) / w, 0.0, 1.0);
}

fn veg_threshold(k: i32, size: f32) -> f32 {
    // Small blocks have their own, shorter range.
    if (i32(veg.info.x + 0.5) == 2 && size < 2.0) {
        return veg.params.w;
    }
    return veg.thresholds[k];
}

fn veg_solid_rock(kind: i32) -> bool {
    return (kind == 2 || kind == 3) && veg.thresholds.y > 0.;
}

// Evaluate the entire stone at its anchor, including when it casts a shadow.
// Draped scree loses its vertical relief well before its horizontal extent.
// Taper from eight pixels, then drop the last few dark samples as one unit.
fn veg_rock_scale(diameter_px: f32, coverage: f32) -> f32 {
    let scale = sqrt(coverage * smoothstep(4., 8., diameter_px));
    return select(0., scale, scale * diameter_px >= 3.);
}

fn veg_bayer(p: vec2<f32>) -> f32 {
    let x = u32(p.x) & 3u;
    let y = u32(p.y) & 3u;
    let b2_lo = ((x & 1u) ^ (y & 1u)) * 2u + (y & 1u);
    let b2_hi = (((x >> 1u) & 1u) ^ ((y >> 1u) & 1u)) * 2u + ((y >> 1u) & 1u);
    return (f32(4u * b2_lo + b2_hi) + 0.5) / 16.0;
}

// Crown base and diameter in tree heights, matching ridge_conifer.
// Keep a little space on each side for the displaced upper leader.
fn ridge_profile(model: f32) -> vec2<f32> {
    switch i32(model+0.5) {
        case 0: { return vec2<f32>(0.16,0.52); }
        case 1: { return vec2<f32>(0.27,0.59); }
        case 2: { return vec2<f32>(0.38,0.63); }
        case 3: { return vec2<f32>(0.09,0.44); }
        case 4: { return vec2<f32>(0.18,0.31); }
        default: { return vec2<f32>(0.24,0.41); }
    }
}

// Shared by needle planes and the matching distant crown. The inventory
// colour should carry across the transition, including Scots pine (9..11).
fn needle_tint(t: f32) -> vec3<f32> {
    return mix(vec3<f32>(0.025,0.074,0.046),vec3<f32>(0.108,0.209,0.072),t);
}

@vertex
fn vs_veg(in: VegIn) -> VegOut {
    var out: VegOut;
    let kind = i32(veg.info.x + 0.5);
    let band = i32(veg.info.y + 0.5);
    let count = i32(veg.info.z + 0.5);
    let size = in.inst_a.x;
    let state = in.inst_a.w;
    let woody = kind == 0 || kind == 1 || kind == 5;
    let diameter = in.inst_b.x;
    let measured = (kind == 0 || kind == 5) && diameter > 0.;
    if measured {
        out.stem = min(0.45,0.018*size/diameter);
    }
    let material = i32(veg.thresholds.w);
    // A single draw carries separate frond and stump faces.
    let stump = material == 8 && in.part > 0.;
    if stump && in.inst_a.z < 0.5 {
        out.clip = vec4<f32>(2.,2.,2.,1.);
        return out;
    }
    let base = in.inst_pos;
    let d = distance(frame.camera_pos.xyz, base);

    var fade_in = 1.0;
    if (band > 0) {
        fade_in = veg_crossing(d, veg_threshold(band - 1, size), f32(band - 1), state);
    }
    var fade_out = 0.0;
    if (band < count) {
        // In school the camera can be farther from the pilot than the
        // grass budget. Fade around the same patch as the CPU, using its
        // continuous centre rather than the quantised contact shadow map.
        var range_d = d;
        if kind == 6 && frame.veg.w >= 4. {
            range_d = distance(base.xz, veg.thresholds.yz);
        }
        fade_out = 1.0 - veg_crossing(range_d, veg_threshold(band, size), f32(band), state);
    }
    // A stable threshold per stem covers both sides of each crossing.
    // Use yaw, independent of the random byte reserved for density. The
    // old screen-space mask left holes wherever the two outlines differed.
    let cut = 0.001 + 0.998*fract(in.inst_a.y*1.59154943);
    if woody {
        fade_in = select(0.,1.,cut >= 1.-fade_in);
        fade_out = select(0.,1.,cut < fade_out);
    }
    // No collision: whatever is closer than 2 m fades out by 0.8 m.
    let ground_detail = material >= 2 && size < 0.85;
    fade_out *= select(smoothstep(VEG_NEAR_FROM, VEG_NEAR_TO, d),smoothstep(0.2,0.65,d),ground_detail);
    if veg.runner.w > 1.5 && woody {
        // Fade the whole tree as its crown approaches the lens. Using
        // the base alone leaves a camera above the trail inside the fir.
        let eye = frame.camera_pos.xyz;
        let trunk = vec3<f32>(base.x,clamp(eye.y,base.y,base.y+size),base.z);
        let clearance = distance(eye,trunk) - select(0.26*size,0.5*diameter,measured);
        fade_out *= smoothstep(0.7,2.4,clearance);
    }
    if woody {
        fade_out = select(0.,1.,cut < fade_out);
    }
    // The torso fade misses low blocks at the shins. Fade the entire
    // overlapping stone rather than cutting a hole through its face.
    if veg.runner.w > 1.5 && (kind == 2 || kind == 3) && size > 0.12 {
        let feet = veg.runner.xyz - vec3<f32>(0., 1.3, 0.);
        let clearance = distance(base.xz, feet.xz) - min(0.6 * size, 1.6);
        // Preserve the tread under the boots and the shoulder of an
        // adjacent boulder. Still fade anything crossing the torso.
        var proximity = 1. - smoothstep(0.38, 0.85, clearance);
        if kind == 2 && size <= 0.38 { proximity = 0.; }
        if kind == 2 && size > 1.3 && size <= 3.1 {
            proximity = 1. - smoothstep(-0.02,0.13,clearance);
        }
        let level = 1. - smoothstep(0.7, 1.3, abs(base.y - feet.y) - size);
        fade_out *= 1. - proximity * level * smoothstep(0.12, 0.24, size);
    }
    if veg.runner.w > 2.0 && (kind == 2 || kind == 3) {
        // Fade whole foreground outcrops that would fill the narrow portrait
        // frame. Keep small stones and the distant rock field intact.
        let span = size / max(d, 0.1);
        fade_out *= 1.0 - (veg.runner.w - 2.0) * smoothstep(0.025, 0.055, span);
    }
    let solid_rock = veg_solid_rock(kind);
    var thickness = 1.;
    if kind == 3 {
        let range = veg.params.z;
        let start = select(range, 0.8 * range, solid_rock);
        let end = select(1.1 * range, 1.35 * range, solid_rock);
        thickness = max(0.08, 1. - smoothstep(start, end, d));
    }
    if solid_rock {
        let pixels = size * veg.thresholds.y / max(0.1, d);
        fade_out = veg_rock_scale(pixels * thickness, fade_out);
    }
    // Thinning by height above ground (whole instances, stable).
    // Retain the same stems across geometry and billboard bands. The
    // nearest trees frame the view, distant stands leave larger clearings.
    let conifer = (kind == 0 || kind == 5) && in.inst_b.w < 6.0;
    let stylize = select(0.,diorama(),conifer);
    let density = 1.-0.65*stylize*smoothstep(18.,65.,d);
    let thin = in.inst_b.z >= veg.params.x*density;
    var in_stream = false;
    if frame.currents.w>0. && d<185. && (kind==0 || kind==1 || kind==5 || kind==6) {
        let uv=(base.xz-frame.currents.xy)*frame.currents.z;
        in_stream=textureLoad(current_map,vec2<i32>(uv*vec2<f32>(textureDimensions(current_map))),0).r>0.36;
    }
    if (thin || in_stream || fade_in <= 0.0 || fade_out <= 0.0) {
        out.clip = vec4<f32>(2.0, 2.0, 2.0, 1.0);
        out.fade = 0.;
        return out;
    }

    let model = in.inst_b.w;
    var block_height = select(0.8 + 0.4 * in.inst_a.z, -model, model < 0.0);
    if material >= 5 { block_height = 1.; }
    if material == 2 && model>=0. { block_height = 0.36+0.66*in.inst_a.z; }
    let tint = srgb_to_linear(in.inst_tint.rgb);
    var world: vec3<f32>;
    var n = in.normal;
    // A broad, often leaning hook pine near the tree line, a narrow fir
    // lower down. Carry crown width across both meshes and the billboard.
    let spread = select(1.0,mix(0.72+0.65*in.inst_a.z,1.42+0.40*in.inst_a.z,stylize),conifer);
    let beech = (kind == 0 || kind == 5) && model >= 6. && model < 9.;
    var bare = 0.;
    if beech {
        bare = smoothstep(0.22,0.98,season_at(base.y).w + (in.inst_b.z-0.5)*0.04);
    }
    // Keep the forked skeleton visible all year.
    if beech && kind == 0 && in.part > 0.5 && bare >= 1. {
        out.clip = vec4<f32>(2.,2.,2.,1.);
        return out;
    }
    // Two signed bytes in hundredths of the height (CHM2 palette).
    var habit = vec2<f32>(0.);
    if measured {
        habit = unpack4x8snorm(u32(in.inst_b.y)).xy*1.27;
    }
    if material == 1 || (kind == 5 && !beech && frame.photo_gain.w != 0.) {
        // The same tree keeps its habit as the silhouette takes over.
        // Deep skirts on firs, a raised crown on Scots pines, shorter
        // ascending boughs near the tree line. Keep foot and leader fixed.
        let rise = select(select(0.01,-0.032,model>=3.),0.055,model>=9.);
        let lift = select(select(0.029,-0.018,model>=3.),0.012,model>=9.);
        habit += vec2<f32>(rise,lift) + vec2<f32>(in.inst_a.z-0.5,in.inst_b.z-0.5)*0.058;
        // Keep the warp strictly increasing, including on the rim.
        habit.y = clamp(habit.x+habit.y,-0.22,0.22)-habit.x;
    }
    out.tree = vec4<f32>(habit, in.inst_a.y, model);
    if (kind == 5) {
        // Impostor: a quad turned toward the camera around the vertical.
        let to_cam = normalize(vec2<f32>(frame.camera_pos.x - base.x, frame.camera_pos.z - base.z) + vec2<f32>(1.0e-4, 0.0));
        let right = vec3<f32>(to_cam.y, 0.0, -to_cam.x);
        let species = floor(model / 3.0 + 0.01);
        var width = 0.5;
        if (species < 1.5) {
            width = 0.5;
        } else if (species < 2.5) {
            width = 0.72;
        } else {
            width = 0.48;
        }
        if conifer {
            width = 1.16*ridge_profile(model).y*spread;
        }
        // The extra margin on conifer quads is cancelled in out.local.x.
        let span = select(size*width,diameter*select(1.,1.16,conifer),measured);
        world = base + right * in.position.x * span + vec3<f32>(0.0, in.position.y * size, 0.0);
        n = vec3<f32>(to_cam.x, 0.0, to_cam.y);
        out.color = tint;
    } else {
        var p = in.position;
        // A negative part marks either a procedural limb or a colour-packed
        // root of the photo pine. Only the former follows the crown.
        let root = material == 1 && in.part < 0.;
        if (measured || material == 1) && !root {
            // Warp vertically. Foot, leader and horizontal span stay fixed.
            // Distance is measured in crown radii before the LiDAR scaling.
            let r = p.xz*(2.*veg.params.w);
            let bias = habit.x + habit.y*min(1.,dot(r,r));
            let h = clamp(p.y,0.,1.);
            p.y += 4.*h*(1.-h)*bias;
        }
        if beech && in.part > 0.5 {
            p = mix(p,vec3<f32>(0.,0.65,0.),bare);
        }
        if (kind == 2) {
            if material == 2 && model>=0. {
                let width = 0.58+0.48*in.inst_b.z;
                p.z *= width;
                n.z /= width;
                n.y /= block_height;
            }
            // Tilt the fracture planes per slab, preserving flat face normals.
            if model < 0. {
                let tilt = (in.inst_b.z-0.5)*0.46;
                let width = 0.8+0.45*in.inst_a.z;
                p.y += tilt*p.x;
                p.z *= width;
                n.x -= tilt*n.y;
                n.z /= width;
            }
            p = vec3<f32>(p.x, p.y * block_height, p.z) * size;
            if model < 0. && in.part > 0. && cretes() {
                let cap_depth = alpine_pack(base.y)*min(0.42,0.053*size);
                p.y += cap_depth*min(in.part,1.35);
                p.z += cap_depth*max(0.,in.part-0.75);
            }
        } else if (kind == 3) {
            p = p * size;
            // Draped beyond the volume distance.
            p.y *= thickness;
            n.y /= thickness;
            if cretes() {
                let width = 0.60+0.55*in.inst_b.z;
                p.z *= width;
                n.z /= width;
            }
        } else if (kind == 4) {
            let keep = 1.0 - smoothstep(veg.params.z, veg.params.z * 1.1, d);
            var y = p.y * in.inst_a.z;
            if (y > 0.0) {
                y = y * max(keep, 0.15);
            }
            p = vec3<f32>(p.x * size, y, p.z * size);
        } else {
            if measured {
                // Use the uploaded mesh's own width, even across a LOD fade.
                // Keep bark thickness and roots, move the top ring with the
                // leaning crown. Negative parts are the branches.
                let scale = diameter * veg.params.w / size;
                if in.part != 0. && !root {
                    p.x *= scale;
                    p.z *= scale;
                    n.y *= scale;
                } else if in.part == 0. && p.y > 0. {
                    p.x += veg.params.z * (scale-1.);
                }
            } else if conifer {
                p.x *= spread;
                p.z *= spread;
                n.y *= 1.+0.55*stylize;
                if model < 3.0 {
                    p.x += (in.inst_b.z-0.5)*0.20*p.y*p.y;
                }
            }
            p = p * size;
        }
        if material == 3 {
            // Spread the fan without changing blade heights or root positions.
            p.x *= 1.52;
            p.z *= 1.52;
        } else if kind == 6 && material == 0 && frame.veg.w >= 4. {
            // The mobile mesh has thin triangular blades. Broaden the fan
            // as it falls below a pixel, keeping every stem on its slope.
            let far = smoothstep(0.008,0.032,d/max(frame.params.z,1.));
            p *= vec3<f32>(1.+1.8*far,1.+0.26*far,1.+1.8*far);
        }
        let c = cos(in.inst_a.y);
        let s = sin(in.inst_a.y);
        var off = vec3<f32>(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
        n = vec3<f32>(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
        if kind == 6 && !stump {
            let season = season_at(base.y);
            off.y *= 1.+0.12*season.x-0.18*season.y-0.27*season.z-0.58*season.w;
        }
        if (kind >= 2) {
            // Stones and slabs follow the slope.
            off.y = off.y + in.inst_b.x * off.x + in.inst_b.y * off.z;
            if solid_rock || material == 8 {
                if material == 0 && kind == 2 { n.y /= block_height; }
                n.x -= n.y*in.inst_b.x;
                n.z -= n.y*in.inst_b.y;
            }
            if (kind == 2 || kind == 3) && cretes() {
                // Inverse transpose of the height stretch and slope shear.
                if kind == 2 { n.y /= block_height; }
                n.x -= n.y*in.inst_b.x;
                n.z -= n.y*in.inst_b.y;
            }
        }
        world = base + off;
        if (kind == 0 && in.part < 0.5) {
            out.color = vec3<f32>(0.115, 0.075, 0.045);
        } else {
            out.color = tint;
        }
    }
    // Bend after rotation, including the distant billboard. All vertices
    // at a given stem height move together, so petals never detach.
    if (kind == 0 || kind == 5 || kind == 6) && !stump && veg.info.w > 0.5 && frame.cover.w > 0. {
        let speed = length(frame.wind.xy);
        let dir = frame.wind.xy/max(speed,0.01);
        let side = vec2<f32>(-dir.y,dir.x);
        let h = clamp(in.position.y,0.,1.25);
        let herb = kind == 6;
        let phase = frame.cover.w*select(1.48,3.2,herb)+6.28*in.inst_b.z;
        var ripple = sin(phase+dot(base.xz,vec2<f32>(0.23,0.37)));
        // The near sun pass uses -1. Keep its wind in sync with the eye pass.
        let cinematic_wind = frame.photo_gain.w != 0.;
        if cinematic_wind {
            ripple+=0.42*sin(phase*1.53+dot(base.xz,vec2<f32>(1.21,-0.48)))+
                0.21*sin(phase*3.12+base.x*6.3+base.z*4.2);
        }
        let gust = meadow_gust(base.xz);
        let force = smoothstep(0.15,12.,speed)*select(0.46,1.,veg.info.w > 1.);
        let flex = select(0.105,0.68,herb)*mix(0.75,1.15,in.inst_a.z);
        let lean = force*(0.22+0.77*gust+0.12*ripple);
        let flutter = select(0.09,0.18,herb)*ripple;
        let offset = flex*(dir*lean+side*flutter*(0.35+force)+vec2<f32>(0.09*ripple,0.));
        // Secondary bend along a bough. A continuous phase keeps the
        // needles attached and leaves the trunk and roots stationary.
        if cinematic_wind && kind == 0 {
            let branch = world.xz - base.xz;
            let reach = smoothstep(0.02, 0.23, length(branch) / max(size, 0.01));
            let swing = sin(phase * 2.3 + 4.1 * h + dot(branch, side) * 1.7);
            let bend = swing * reach * force * h * (1. - smoothstep(35., 95., distance(base, frame.camera_pos.xyz)));
            world += vec3<f32>(dir.x, 0.48, dir.y) * (0.014 * size * bend);
            n = normalize(n + vec3<f32>(side.x, 0.4, side.y) * (0.14 * bend));
        }
        let shift = offset*size*h*h;
        world += vec3<f32>(shift.x,-0.42*dot(offset,offset)*size*h*h,shift.y);
        n = normalize(n+vec3<f32>(offset.x,0.,offset.y)*h*0.42);
    }
    // The other plants have only one mesh. Taper each whole clump back
    // toward its root near the range limit, including its wind offset.
    if kind == 6 || material == 5 {
        world = mix(base,world,smoothstep(0.,1.,fade_out));
        fade_out = 1.;
    }
    if solid_rock {
        world = mix(base,world,fade_out);
    }
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.world = world;
    out.normal = n;
    out.fade = fade_out;
    out.local = vec4<f32>(in.position.x, in.position.y, model, in.part);
    if kind == 2 { out.local.x = in.part; }
    if kind == 5 {
        out.local.w = bare;
        if conifer {
            // Normalise the coordinate by crown diameter, not quad width.
            out.local.x *= 1.16;
            out.local.w = ridge_profile(model).x;
        }
    }
    if kind == 2 || kind == 3 { out.local.w = in.inst_b.z; }
    if cretes() && (kind == 0 || kind == 5) {
        // Vary foliage by stand and by individual even on distant quads.
        let foliage = kind == 5 || in.part > 0.5;
        let tint_key = 0.72*in.inst_a.z + 0.28*in.inst_b.z;
        let leaf = mix(vec3<f32>(0.62,0.86,1.12),vec3<f32>(1.73,1.25,0.71),tint_key);
        out.color *= select(vec3<f32>(1.0),leaf,foliage);
    }
    if conifer && (kind == 5 || in.part > 0.5) {
        // Tint by tree, never by screen pixel. The same seed survives every LOD.
        let age = 0.66*in.inst_b.z + 0.34*in.inst_a.z;
        out.color = mix(vec3<f32>(0.015,0.082,0.097),vec3<f32>(0.165,0.325,0.117),age);
        if model >= 3.0 { out.color *= vec3<f32>(0.65,0.84,1.04); }
    }
    if material == 1 && in.part>0.5 {
        let corner = floor(in.part)-1.;
        let end = floor(corner*0.5);
        let shade = 2.*fract(in.part);
        // Save height for the lighting ramp, and one constant key for all
        // four corners. Lateral shoots must stay fixed when the tree sways.
        out.local = vec4<f32>(corner-2.*end,end,in.position.y,1.+shade);
        out.color = needle_tint(end)*shade;
    }
    if beech && kind == 0 && in.part >= 2. {
        // A separate UV frame at each fork. Keep the height on z for the
        // common light ramp, and the same tint on all four corners.
        let corner = floor(in.part)-2.;
        let top = floor(corner*0.5);
        let uv = vec2<f32>(corner-2.*top,top)*2.-1.;
        out.local = vec4<f32>(uv,in.position.y,2.+fract(in.part));
    }
    let distant_pine = kind == 5 && !beech && frame.photo_gain.w != 0.;
    if distant_pine {
        out.color = needle_tint(0.5);
    }
    // Models shared by several taxa keep the inventory colour at every LOD,
    // including the fully textured, crossed branch planes.
    if measured && (kind == 5 || in.part > 0.5) && (conifer || material == 1 || distant_pine) {
        let shade = select(1., 2.*fract(in.part), material == 1);
        out.color = mix(out.color,tint*shade,0.55);
    }
    if material == 3 { out.color *= in.part; }
    if material > 0 && (in.part < 0. || stump) {
        let word = u32(abs(in.part)-1.);
        let rgb = vec3<f32>(vec3<u32>(word,word>>8u,word>>16u)&vec3<u32>(255u))/255.;
        let albedo = srgb_to_linear(rgb);
        if material == 2 {
            let mineral = dot(albedo,vec3<f32>(0.35,0.50,0.15));
            out.color = mix(tint,vec3<f32>(mineral*1.52)+albedo*0.19,0.64);
        } else if material == 8 {
            out.color = albedo*select(1.42, 0.95, stump);
        } else if material == 6 {
            out.color = albedo*vec3<f32>(1.28,1.68,1.08)+vec3<f32>(0.018,0.046,0.008);
        } else {
            out.color = albedo*1.44+vec3<f32>(0.023,0.013,0.007);
        }
    }
    if kind == 6 {
        // Preserve the root position for trail and water masks. The last
        // component holds blade height or the flower / shrub material ID.
        out.local = vec4<f32>(base.xz,in.position.y,select(size,in.part,in.part>1.5));
        if material == 8 { out.local.w = select(0.,1.,stump); }
    }
    return out;
}

// Blender atlas: two half-width branch sprays, then four quarter-width trees.
// The renderer reuses the same cutouts in the near sun pass. A mip-dependent
// guard keeps the neighbouring tree out of the bilinear filter at grazing angles.
fn foliage_tile(uv: vec2<f32>, pixel: vec2<f32>, column: f32, tree: bool) -> vec3<f32> {
    let size = vec2<f32>(select(512., 256., tree), 512.);
    let origin = vec2<f32>(column * size.x, select(0., 512., tree));
    let span = max(pixel.x * size.x, pixel.y * size.y);
    let lod = clamp(log2(max(1., span)) - 0.45, 0., 4.);
    let guard = vec2<f32>(exp2(lod));
    let pos = origin + clamp(uv * size, guard, size - guard);
    let rgb = textureSampleLevel(strata_maps, strata_sampler, pos / 1024., 10, lod).rgb;
    // Unpremultiply light and wood only. Coverage stays filtered.
    return vec3<f32>(rgb.r, clamp(rgb.gb / max(0.1, rgb.r), vec2<f32>(0.), vec2<f32>(1.)));
}

@fragment
fn fs_veg(in: VegOut) -> @location(0) vec4<f32> {
    // Take derivatives before any divergent discard. Subpixel detail fades
    // in the coordinates of the branch, never against a screen-space grid.
    let footprint = fwidth(in.local.xy);
    let dx = dpdx(in.world);
    let dy = dpdy(in.world);
    if frame.passage.w > 0. && distance(in.world,frame.camera_pos.xyz)<7. { discard; }
    let kind = i32(veg.info.x + 0.5);
    var cut = 0.5;
    if kind >= 2 && kind <= 4 && !veg_solid_rock(kind) {
        cut = veg_bayer(in.clip.xy);
        if cut >= in.fade { discard; }
    }
    if kind == 6 && ((frame.camp.y>0. && distance(in.local.xy,frame.camp.xz)<0.85) ||
        (frame.lantern.y>0. && distance(in.local.xy,frame.lantern.xz)<0.85)) {discard;}
    // US-22: no collision with the runner, so trees and blocks fade around
    // its torso and in the cylinder between the camera and its bust, with
    // a continuous cutout through wood and leaves. Scree and névés
    // (kinds 3 and 4) keep their place.
    if (veg.runner.w > 0.5 && kind != 3 && kind != 4) {
        let torso = veg.runner.xyz;
        var keep = smoothstep(VEG_TORSO_INNER, VEG_TORSO_OUTER, distance(in.world, torso));
        let eye = frame.camera_pos.xyz;
        let axis = torso - eye;
        let u = clamp(dot(in.world - eye, axis) / max(dot(axis, axis), 1.0e-4), 0.0, 1.0);
        let off = distance(in.world, eye + axis * u);
        keep = min(keep, smoothstep(VEG_CYLINDER_INNER, VEG_CYLINDER_OUTER, off));
        if (cut >= keep) {
            discard;
        }
    }
    let view_dir = normalize(frame.camera_pos.xyz - in.world);
    var n = normalize(in.normal);
    var color = in.color;
    let model = in.tree.w;
    let beech = model >= 6. && model < 9.;
    let sprays = kind == 0 && beech && in.local.w >= 2.;
    let photo_trees = frame.photo_gain.w != 0.;
    let far_pine = kind == 5 && !beech && photo_trees;
    var crown = kind == 0 && in.local.w > 0.5;
    let material = i32(veg.thresholds.w);
    let atlas = frame.ambient.w > 0.5;
    if atlas && (sprays || (material == 1 && crown)) {
        let scale = select(1., 0.5, sprays);
        var uv = select(in.local.xy, 0.5 + 0.5 * in.local.xy, sprays);
        if fract(in.local.w * 19.7) > 0.5 { uv.x = 1. - uv.x; }
        uv.y = 1. - uv.y;
        let leaf = foliage_tile(uv, footprint * scale, select(1., 0., sprays), false);
        let small = smoothstep(0.012, 0.16, max(footprint.x,footprint.y) * scale);
        if leaf.r < mix(0.45, 0.19, small) { discard; }
        let exposure = 0.37 + 1.22 * leaf.g;
        let variation = select(1., 0.69 + fract(in.local.w) * 0.94, sprays);
        color *= vec3<f32>(0.95, 0.95, 0.84) * exposure * variation;
        color = mix(color, vec3<f32>(0.067,0.043,0.026), leaf.b);
        n = normalize(n + vec3<f32>(0.26 * (uv.x - 0.5), 0.62 * leaf.g, 0.24 * (uv.y - 0.5)));
    } else if sprays {
        // Overlapping groups rather than solid shells. Filter out the
        // smallest leaves as the spray recedes or turns edge-on.
        let uv = in.local.xy;
        let key = in.local.w-2.;
        let pixel = max(footprint.x,footprint.y);
        let group_noise = ridge_noise(uv*3.4+key*41.);
        let leaves = ridge_noise(uv*9.3+key*89.)*(1.-smoothstep(0.045,0.19,pixel));
        let lobes = 0.38*group_noise + 0.39*leaves;
        if dot(uv,uv) > 0.74+lobes { discard; }
        let light = max(0.26,0.57+key*1.28+lobes*0.56+0.24*leaves);
        color *= vec3<f32>(0.87,0.98,0.86)*light;
        n = normalize(n+vec3<f32>(uv.x*0.32,lobes+0.18,uv.y*0.32));
    }
    if !atlas && material == 1 && crown {
        // Stagger the shoots in branch coordinates. The broad lobes merge
        // into one envelope before a group becomes smaller than a pixel.
        let u = (in.local.x-0.5)*2.;
        let v = in.local.y;
        let x = abs(u);
        let key = in.local.w * 19.7 + in.tree.z;
        let arc = v - x*(0.13+0.08*x);
        let pixel = footprint.y + 0.56*footprint.x;
        let lobes = 1.-smoothstep(0.025,0.105,pixel);
        let fine = 1.-smoothstep(0.009,0.033,pixel);
        var cluster = 0.;
        if lobes > 0. {
            cluster = lobes*ridge_noise(vec2<f32>(arc*13.4+key,1.8*u-key));
        }
        var needles = 0.;
        if fine > 0. {
            // Long, narrow groups follow the side shoots. Open a few
            // gaps nearly to the stem instead of painting a solid fan.
            needles = fine*ridge_noise(vec2<f32>(arc*36.+key+0.53*cluster,3.8*u-key));
        }
        let taper = (1.-0.92*v*v)*smoothstep(-0.09,0.14,arc);
        let width = (0.66 + 0.16*veg.info.y + 0.56*cluster + 0.58*needles)*taper;
        if x>max(0.025*(1.-v),width) { discard; }
        // The exposed tips transmit more light than the woody centre.
        color *= 1.04+0.28*cluster+0.32*needles+0.25*x;
        n = normalize(n+vec3<f32>(0.32*u,0.26*cluster,0.32*needles));
        color = mix(color,vec3<f32>(0.12,0.075,0.04),fine*(1.-smoothstep(0.,0.028,x+v*0.026)));
    }
    if (kind == 5) {
        // Silhouette of the species, lit with a rounded fake normal.
        let x = in.local.x;
        // Invert h + 4*bias*h*(1-h) for the billboard. This form is
        // well-conditioned even when the taxon has no vertical offset.
        let bias = in.tree.x + in.tree.y*min(1.,4.*x*x);
        let a = 1.+4.*bias;
        let y = 2.*in.local.y/(a+sqrt(max(0.,a*a-16.*bias*in.local.y)));
        let phase = in.tree.z;
        let species = floor(model / 3.0 + 0.01);
        var inside = false;
        var nx = 0.0;
        var trunk = false;
        let stem = select(0.035,in.stem,in.stem > 0.);
        if atlas {
            // Fixed per-tree variation, including when the camera orbits.
            // Sample the silhouette in the same height space as the near mesh.
            let variant = select(0., 1., sin(phase * 3.) > 0.);
            let column = select(0., 2., far_pine) + variant;
            let u = 0.5 + select(x, -x, cos(phase) < 0.);
            let tile = foliage_tile(vec2<f32>(u, 1. - y), footprint, column, true);
            let cutoff = mix(0.42, 0.23, smoothstep(0.012, 0.09, footprint.y));
            inside = abs(x) <= 0.5 && tile.x > cutoff;
            trunk = inside && tile.z > 0.55;
            let radius = select(0.48, 0.48 * pow(max(0.,1. - y), 0.63), far_pine);
            nx = x / max(0.045, radius);
            let sunward = 0.31 + 1.26 * tile.y;
            color *= vec3<f32>(0.98, 0.94, 0.86) * sunward;
            if trunk { color = vec3<f32>(0.067,0.043,0.026); }
        } else if far_pine {
            // Same insertion, taper and leaning leader as build_pine.
            // Stagger the boughs on the two sides of the trunk.
            let h = clamp((y-0.115)/0.885,0.,1.);
            let axis = 0.067*y*cos(phase);
            let side = select(-1.,1.,x>axis);
            let detail = 1.-smoothstep(0.026,0.105,footprint.y);
            var tier = 0.;
            if detail > 0. {
                tier = detail*ridge_noise(vec2<f32>(h*15.2+phase+abs(x)*2.1,phase+side));
            }
            let radius = 0.535*pow(1.-h,0.65)*(0.79+0.23*tier);
            inside = h>0. && abs(x-axis)<radius;
            nx = (x-axis)/max(radius,0.02);
            color *= (0.57+0.27*h+0.18*tier);
        } else if (species < 1.5) {
            let start = in.local.w;
            let h = clamp((y-start)/(1.-start),0.,1.);
            let pine = species < 0.5;
            let taper = select(1.-h,1.-h*h,pine);
            let bend = select(0.06,0.17,pine)*h*h*sin(phase);
            let side = select(-1.,1.,x>bend);
            let tier = fract(h*select(6.,4.5,pine)+side*0.19+0.22*phase);
            let edge = 0.71+0.29*(1.-abs(2.*tier-1.));
            let radius = 0.54*taper*edge*(0.95+0.07*sin(phase+side*h*14.));
            inside = y > start && abs(x-bend) < radius;
            nx = (x-bend)/max(radius,0.02);
        } else {
            let cy = select(0.67,0.81,species > 2.5);
            let e = vec2<f32>(x * 2., (y - cy) / (1.-cy));
            let lobes = sin(15.*x+phase)*cos(8.*e.y-phase);
            var envelope = 0.91+0.23*lobes;
            if photo_trees {
                let relief = ridge_noise(e*3.7+phase)*(1.-smoothstep(0.08,0.22,footprint.x));
                envelope += 0.22*relief;
                color *= vec3<f32>(0.87,0.98,0.86)*(0.91+0.29*relief+0.17*lobes);
            }
            inside = dot(e,e) < envelope;
            nx = e.x;
        }
        // A forked silhouette replaces the distant crown in winter.
        if species == 2. && in.local.w > 0. {
            let bare = in.local.w;
            let shrinking = length(vec2<f32>(x*2.,(y-0.66)/0.32));
            inside = inside && shrinking < 1.-bare;
            let fork = abs(y-0.42-abs(x)*0.91);
            trunk = trunk || (y < 0.93 && abs(x)<stem*(0.023/0.035)) || (abs(x)<0.42 && fork < 0.025);
        }
        if (!inside) {
            trunk = trunk || (!atlas && y < 0.74 && abs(x) < stem);
            if (!trunk) {
                discard;
            }
            color = vec3<f32>(0.115, 0.075, 0.045);
            nx = x / stem;
        }
        let right = vec3<f32>(n.z, 0.0, -n.x);
        let k = clamp(nx, -1.0, 1.0);
        n = normalize(right * k * 0.8 + vec3<f32>(0.0, 0.35, 0.0) + n * sqrt(max(1.0 - k * k, 0.05)));
        crown = !trunk;
        if (!trunk) {
            color = color * mix(0.65, 1.0, clamp(y * 1.2, 0.0, 1.0));
        }
    } else {
        if (dot(n, view_dir) < 0.0) {
            n = -n;
        }
        if (kind == 4) {
            // A névé is lit like the snow it lies on: no dark rim.
            n = normalize(mix(n, vec3<f32>(0.0, 1.0, 0.0), 0.65));
        }
        if (kind == 0 && in.local.w > 0.5) {
            // Inner crown darker toward the bottom.
            let height = select(in.local.y,in.local.z,sprays || material == 1);
            color = color * mix(0.6, 1.0, clamp(height * 1.25, 0.0, 1.0));
        }
    }
    var leaf_tone = vec3<f32>(1.);
    if crown {
        // Three variants per species. Only beech (6..8) sheds its leaves.
        leaf_tone = canopy(season_at(in.world.y),select(0.,1.,beech),fract(model*0.618));
    }
    let sun = normalize(frame.sun_dir.xyz);
    let ndl = dot(n, sun);
    let wrap = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
    let ambient = frame.ambient.rgb + frame.bounce.rgb * clamp(n.y, 0.0, 1.0);
    let dist = distance(in.world, frame.camera_pos.xyz);
    if frame.photo_gain.w<0. {return vec4<f32>(0.);}
    let pixel = length(abs(dx) + abs(dy));
    let facet = cross(dx, dy);
    if cretes() {
        let day = daylight();
        let sunlight = ridge_visibility(in.world,n,sun);
        let beam = frame.sun_light.r * sunlight;
        let plane = 0.6*smoothstep(0.06,0.25,ndl)+0.4*max(ndl,0.0);
        let warm = mix(vec3<f32>(0.6,0.34,0.3),vec3<f32>(1.0,0.97,0.83),day);
        var painted = color*(0.48+1.05*plane*beam)*warm;
        if kind == 6 {
            let foot = in.local.xy;
            // Keep the entire clump out of lakes, the guide, snow and scree.
            if frame.lake.w > 0.0 {
                let uv = (foot-frame.lake.xy)*frame.lake.z;
                let mask = textureLoad(lake_mask,vec2<i32>(uv*vec2<f32>(textureDimensions(lake_mask))),0).rg;
                if mask.r > 0.0 || mask.g > 0.18 { discard; }
            }
            if frame.cover.z > 0.0 {
                let uv = (foot-frame.cover.xy)*frame.cover.z;
                let land = textureLoad(land_cover,vec2<i32>(uv*vec2<f32>(textureDimensions(land_cover))),0);
                if any(land.gba>vec3<f32>(0.5)) { discard; }
            }
            let buried = snow_cover(in.world.y) > 0.2+0.7*clamp(in.local.z,0.,1.);
            if select(in.world.y > frame.atmosphere.z-30.,buried,frame.cloud_sheet.w>0.5) { discard; }
            let top = smoothstep(0.0,0.75,in.local.z);
            let season = season_at(in.world.y);
            let tint = mix(vec3<f32>(0.16,0.42,0.093),vec3<f32>(0.62,0.68,0.17),smoothstep(0.21,0.62,in.local.w));
            let sunlit = warm*(0.62+0.69*beam);
            painted = mix(vec3<f32>(0.026,0.067,0.045),tint,0.12+0.88*top)*pasture(season)*sunlit;
            if in.local.w > 2.5 {
                let crown_light = 0.53+0.52*top+0.35*plane;
                let leaves = mix(vec3<f32>(0.012,0.053,0.053),vec3<f32>(0.17,0.37,0.13),top);
                painted = leaves*pasture(season)*sunlit*crown_light;
            } else if in.local.w > 1.5 {
                let bloom = 1.-smoothstep(0.14,0.68,season.z+season.w);
                painted = mix(painted,color*(0.84+0.69*beam)*warm,bloom);
            }
        } else if kind == 2 || kind == 3 {
            // Blue-grey cut faces, warmer cap, darker contact with the soil.
            let cap = smoothstep(0.30,0.88,n.y);
            let toe = smoothstep(-0.02,0.25,in.local.y);
            let mineral = mix(vec3<f32>(0.097,0.112,0.163),vec3<f32>(0.32,0.31,0.29),cap);
            let sunlit = mix(vec3<f32>(0.29,0.25,0.25),vec3<f32>(0.63,0.55,0.44),cap);
            let bounce = 0.89 + 0.18 * dot(n,vec3<f32>(-0.60,0.64,0.48));
            let vein = mix(vec3<f32>(0.78,0.84,0.96),vec3<f32>(1.18,1.04,0.88),in.local.w);
            painted = mix(mineral*bounce,sunlit*warm,plane*beam)*(0.38+0.62*toe)*vein;
            if kind == 2 && dist < frame.contact.w {
                let uv = (in.world.xz-frame.contact.xy)*frame.contact.z+0.5;
                let cell = vec2<i32>(uv*vec2<f32>(textureDimensions(contact_map)));
                let pocket = textureLoad(contact_map,cell,0).g;
                let foot = (1.-smoothstep(0.02,0.34,in.local.y))*(1.-smoothstep(frame.contact.w*0.63,frame.contact.w,dist));
                painted *= 1.-vec3<f32>(0.32,0.27,0.18)*foot*pocket;
            }
            if kind == 2 && dist < 75. {
                painted *= mix(vec3<f32>(1.),mineral_tint(in.world,pixel),1.-smoothstep(12.,75.,dist));
            }
        } else if (kind == 0 || kind == 5) && crown {
            // Alternating whorls on the simpler pine meshes give way to the
            // silhouette at distance. Keep trunks and hardwoods distinct.
            let whorl = fract(in.local.y*5.0+model*0.16+0.42*in.local.x);
            let pine = model < 6.0 && (kind == 5 || in.local.w > 0.5);
            let tiers = select(1.0,0.88+0.24*smoothstep(0.2,0.7,whorl),pine);
            let tips = smoothstep(0.12,0.91,in.local.y);
            let green = mix(vec3<f32>(0.013,0.034,0.048),vec3<f32>(0.024,0.121,0.098),tips);
            let variation = fract(model*0.618);
            let edge = smoothstep(1770.0,2260.0,in.world.y);
            let needles = mix(vec3<f32>(0.64,0.81,1.0),vec3<f32>(1.37,1.22,0.62),variation);
            let foliage = mix(needles,vec3<f32>(1.55,1.18,0.76),0.50*edge);
            let tint = mix(vec3<f32>(0.33,0.39,0.57),vec3<f32>(1.0),day);
            painted = green*tint*foliage + color*warm*(0.32+plane*beam*1.72);
            if model < 6. {
                // Dark lower boughs, light-catching upper planes. Use the
                // same height ramp for the distant camera-facing trees.
                let high = smoothstep(0.17,0.98,in.local.y);
                let top = mix(vec3<f32>(0.39,0.61,0.76),vec3<f32>(1.32,1.22,0.86),high);
                let light = 0.39+0.46*high+beam*(0.21+0.78*plane);
                let needles_lit = color*top*light*warm;
                painted = needles_lit+green*(0.41+0.25*high);
            }
            painted *= leaf_tone*mix(1.0,tiers,1.0-smoothstep(80.0,250.0,dist));
            if kind == 0 {
                // Relieve the interior of a crown against the lit ends of its boughs.
                let face = facet*inverseSqrt(max(1.e-16,dot(facet,facet)));
                let up = select(-face.y,face.y,dot(face,n)>0.);
                painted *= 0.91+0.22*up+0.09*n.y;
            }
        } else if kind == 4 {
            painted = mix(vec3<f32>(0.25,0.30,0.43),warm,0.2+0.8*plane*beam);
        }
        if veg.runner.w > 1.5 && crown && kind == 0 && dist < 75. {
            // Light on the tips of the boughs, deeper green below.
            let tuft = ridge_noise(in.world.xz*1.7 + in.world.y*vec2<f32>(0.6,2.9));
            let edge = (0.37*tuft + 0.18*n.y)*(1.-smoothstep(24.,75.,dist));
            painted *= vec3<f32>(1.+edge,1.+edge*0.9,1.+edge*0.52);
        }
        if diorama() > 0. {
            let face = facet*inverseSqrt(max(1.e-16,dot(facet,facet)));
            let cut = cut_light(dot(select(-face,face,dot(face,n)>0.),sun),beam);
            if kind == 2 || kind == 3 {
                painted = mix(painted,cut_stone(cut),0.94*diorama());
            } else if (kind == 0 || kind == 5) && crown && !beech {
                let fir = mix(vec3<f32>(0.009,0.034,0.042),vec3<f32>(0.092,0.26,0.145),cut);
                let grove = mix(fir,vec3<f32>(0.043,0.146,0.12),
                    0.68*smoothstep(85.,420.,distance(frame.camera_pos.xyz,in.world)));
                painted = mix(painted,grove,select(0.92,0.68,in.stem>0.)*diorama());
            }
        }
        painted *= 1.0-0.24*frame.pad1.w;
        var frost = snow_cover(in.world.y)*smoothstep(0.35,0.92,n.y);
        var powder = vec3<f32>(0.39,0.46,0.56);
        if kind == 2 || kind == 3 {
            let pack = alpine_pack(in.world.y);
            let ledge = select(0.,smoothstep(0.78,1.22,in.local.x),kind==2 && in.local.z<0.);
            let skirt = 1.-smoothstep(0.015,0.145+0.06*in.local.w,in.local.y);
            let cap = smoothstep(0.49,0.86,n.y+0.22*(in.local.w-0.5));
            frost = pack*max(max(cap,ledge),0.72*skirt);
            powder = snow_palette(day,mix(vec3<f32>(1.),frame.disc.rgb,0.32*beam),plane*beam+0.08*ledge);
            powder *= 1.-0.24*skirt;
        }
        let incidence = sunlight*max(ndl,0.);
        var surface = face_light(mix(painted,powder,frost),incidence);
        if dist < 450. && (kind == 2 || kind == 3 || kind == 0) {
            let uv = horizon_uv(in.world);
            let horizon = textureSampleLevel(terrain_horizons,horizon_sampler,uv,0.);
            let toe = 1.-smoothstep(0.,0.38,in.local.y);
            let cavity = toe*select(0.76,0.45,kind==0);
            let lit = basin_light(surface,in.world,n,horizon,uv,incidence,cavity);
            surface = mix(lit,surface,smoothstep(220.,450.,dist));
        }
        if kind == 2 || kind == 3 {
            surface *= runner_shade(in.world,ndl,sunlight);
        }
        let faded = ridge_haze(ridge_tone(surface),dist);
        let local = 0.43*camp_light(in.world)+headlamp_light(in.world,n)*(color+vec3<f32>(0.21));
        let shaded = mix(faded+local,ridge_sky(-view_dir),fog_amount(in.world));
        return vec4<f32>(through_valley(sun_air(shaded,-view_dir,dist),in.world),1.0);
    }
    var visibility = 1.0;
    if (dist < veg.params.y) {
        visibility = ridge_visibility(in.world, n, sun);
    }
    let lambert = max(ndl, 0.0) / 1.3;
    let tail = wrap - lambert;
    let direct = lambert * visibility + tail * mix(0.4, 1.0, visibility);
    let school_blade = kind == 6 && material == 0 && frame.veg.w >= 4.;
    if material == 3 || school_blade {
        let tip = smoothstep(0.,1.05,in.local.z);
        color *= mix(vec3<f32>(0.43,0.54,0.48),vec3<f32>(1.09,1.04,0.99),tip);
    } else if material == 8 {
        let fleck = ridge_noise(in.world.xz*12.+in.world.y*4.);
        let moss = smoothstep(0.25,0.83,fleck)*(1.-smoothstep(0.06,0.32,in.local.z));
        color = mix(color,vec3<f32>(0.049,0.095,0.023),0.65*moss*in.local.w);
        color *= 0.88+0.22*fleck;
    } else if kind == 6 {
        let tip = smoothstep(-0.15,0.9,in.local.z);
        color *= mix(vec3<f32>(0.18,0.24,0.14),vec3<f32>(1.28,1.14,0.71),tip);
    }
    if (kind==2 || kind==3) && dist<48. {
        let surface = in.world.xz+in.world.y*vec2<f32>(0.74,0.53);
        color *= 0.94+0.23*ridge_noise(surface*16.)+0.18*ridge_noise(surface*82.);
    }
    if ((material == 1 && !crown) || (atlas && kind == 0 && !crown) || material == 5) && dist < 38. {
        let along = in.world.xz+in.world.y*vec2<f32>(0.027,0.05);
        let bark = ridge_noise(along*19.)+0.42*ridge_noise(along*57.+in.world.y*4.);
        color *= 0.68+0.43*bark;
        let moss = smoothstep(0.54,0.93,ridge_noise(in.world.xz*4.8+in.world.y*1.42)+0.23*bark);
        color = mix(color,vec3<f32>(0.065,0.098,0.022),0.54*moss*(1.-smoothstep(0.,0.19,in.local.y)));
    }
    if material == 2 && dist<28. {
        let q = in.world.xz+vec2<f32>(0.43,-0.79)*in.world.y;
        let vein = ridge_noise(q*8.)+0.3*ridge_noise(q*33.);
        color *= mix(vec3<f32>(0.66,0.68,0.76),vec3<f32>(1.11,1.,0.88),0.5+0.36*vein);
        color *= 1.-0.28*smoothstep(0.31,0.48,abs(vein));
    }
    if material == 2 && dist<15. {
        let p = in.world.xz+vec2<f32>(0.8,0.28)*in.world.y;
        let patches = ridge_noise(p*4.1)+0.26*ridge_noise(p*57.);
        let lichen = smoothstep(0.72,0.86,patches)*smoothstep(0.15,0.83,n.y);
        color = mix(color,color*vec3<f32>(0.92,1.08,0.58),lichen);
        color *= 1.-0.29*frame.pad1.w;
    }
    if material!=1 && crown && !sprays && dist<80. {
        let leaf = ridge_noise(in.world.xz*4.2+in.world.y*3.);
        color *= vec3<f32>(0.77,1.15,0.81)*(1.05+0.25*leaf);
    }
    var lit = color * leaf_tone * (ambient + frame.sun_light.rgb * direct);
    if material == 3 || school_blade {
        // A blade transmits sunlight and keeps a bright tip even edge-on.
        let light = ambient+frame.sun_light.rgb*(0.28+0.46*abs(ndl));
        lit = color*light;
        if material == 3 { lit *= canopy_shade(in.world,sun); }
    }
    if material == 4 {
        let fleck = ridge_noise(in.world.xz*32.);
        lit *= (0.52+0.32*in.local.w+0.16*fleck)*vec3<f32>(0.95,0.94,1.02);
    }
    if (material == 1 || sprays || far_pine) && crown {
        let transmitted = pow(max(dot(-view_dir,sun),0.),4.);
        let light = select(0.14+0.60*transmitted,0.038+0.31*transmitted,sprays);
        lit += color * frame.sun_light.rgb*light*visibility;
    }
    if frame.photo_gain.w>=4. && (kind==2 || kind==3) && dist<53. {
        let rock = mineral_layer(lit, in.world, n, visibility, ground_uv(dx), ground_uv(dy), 6);
        // Preserve the granite hue instead of transferring brown sandstone.
        let mineral = mix(rock, dot(rock, vec3<f32>(0.30,0.59,0.11)) * vec3<f32>(1.,1.02,1.05), 0.56);
        let toe = 1. - smoothstep(-0.02, 0.21, in.local.y);
        let cavity = toe * (1. - max(n.y, 0.));
        lit = mix(lit, mineral * (1. - 0.34 * cavity), 1. - smoothstep(25., 53., dist));
    }
    if frame.photo_gain.w>0. && dist<190. {
        let flecks=ridge_noise(in.world.xz*4.3+in.world.y*2.);
        let cap=snow_cover(in.world.y)*smoothstep(0.38,0.91,n.y+0.21*flecks);
        lit=mix(lit,vec3<f32>(0.69,0.78,0.87)*(ambient+frame.sun_light.rgb*direct),cap);
    }
    if material == 2 || material >= 4 {
        lit *= canopy_shade(in.world,sun);
    }
    if kind == 2 || kind == 3 {
        lit *= runner_shade(in.world,ndl,visibility);
    }
    lit *= sail_shade(in.world, sun, visibility);
    let fog = fog_amount(in.world);
    lit = through_valley(mix(lit+0.43*camp_light(in.world)+headlamp_light(in.world,n)*(color+vec3<f32>(0.21)), haze_color(-view_dir), fog),in.world);
    return vec4<f32>(lit, 1.0);
}
