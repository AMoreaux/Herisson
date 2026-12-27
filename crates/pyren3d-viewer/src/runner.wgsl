// Trail runner (US-22), appended to shader.wgsl (frame uniforms, sun,
// shadow map, fog, srgb_to_linear). GPU skinning: four joints per vertex,
// joint matrices in the uniform below. One material: the trail outfit baked as vertex colours
// by tools/build_runner_glb.mjs (US-23), whose alpha is the tee-shirt mask:
// there the colour is `runner.tee`. Lit like the vegetation: sun with the
// terrain's cast shadows, sky ambient, bounce, haze.
//
// The shadow pipeline (`vs_runner_shadow`) draws the LOD1 mesh flattened
// along the sun onto the ground plane under the runner, with depth writes,
// so overlapping triangles darken once.

struct RunnerU {
    model: mat4x4<f32>,
    // Linear RGB of the tee-shirt, w: Outfit::detail_mask for the local runner.
    tee: vec4<f32>,
    // x fade-in alpha (dithered), y shadow opacity, z desaturation (other
    // players paused or without signal, US-24; 0 for the local runner).
    params: vec4<f32>,
    // Ground plane under the runner: xyz normal, w = dot(normal, point).
    plane: vec4<f32>,
    // Garment left/right, then pack left/right. Zero outside Aventure.
    snow: vec4<f32>,
    // RGB and trim, sleeve length, lower hem in undeformed coordinates.
    garment: array<vec4<f32>, 3>,
    // Sweat, mud, snow, and pull (-1..1) or jacket zipper (2..3).
    patina: vec4<f32>,
    // Per cell: pressure, rib displacement (m), brake travel (m), pitch (rad).
    wing: array<vec4<f32>, 44>,
    // Inertial lift in [0].x, then terrain height relative to the pilot
    // at 1 m intervals across the slope and 1.25 m uphill.
    launch: array<vec4<f32>, 27>,
    joints: array<mat4x4<f32>, 64>,
}

@group(2) @binding(0)
var<uniform> runner: RunnerU;

struct RunnerIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) joints: vec4<u32>,
    @location(3) weights: vec4<f32>,
    // Linear RGB. Alpha stores the jersey mask or a negative material tag.
    @location(4) color: vec4<f32>,
}

struct RunnerOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) powder: vec4<f32>,
    @location(4) @interpolate(flat) body: u32,
    @location(5) @interpolate(flat) finish: vec3<f32>,
    @location(6) sail: vec2<f32>, // span in cells, chord fraction
    @location(7) middle: vec3<f32>,
    @location(8) across: vec3<f32>, // from the visible skin to its opposite
}

fn runner_skin(in: RunnerIn) -> mat4x4<f32> {
    if in.color.a <= -2.25 { return runner.joints[in.joints.x]; }
    return runner.joints[in.joints.x] * in.weights.x
        + runner.joints[in.joints.y] * in.weights.y
        + runner.joints[in.joints.z] * in.weights.z
        + runner.joints[in.joints.w] * in.weights.w;
}

fn runner_bayer(p: vec2<f32>) -> f32 {
    let x = u32(p.x) & 3u;
    let y = u32(p.y) & 3u;
    let b2_lo = ((x & 1u) ^ (y & 1u)) * 2u + (y & 1u);
    let b2_hi = (((x >> 1u) & 1u) ^ ((y >> 1u) & 1u)) * 2u + ((y >> 1u) & 1u);
    return (f32(4u * b2_lo + b2_hi) + 0.5) / 16.0;
}

// The simulator samples cell centres. Adjacent skins share a rib and must
// sample exactly the same state on both sides of each stitched crease.
fn wing_cell(u: f32) -> vec4<f32> {
    let station = clamp(21.5 + 22. * u, 0., 43.);
    let i = u32(station);
    return mix(runner.wing[i], runner.wing[min(i + 1u, 43u)], fract(station));
}

fn ground_pair(i: u32, j: u32) -> vec2<f32> {
    let k = 1u + 2u*i + j/4u;
    return vec2<f32>(runner.launch[k][j%4u], runner.launch[k+2u][j%4u]);
}

fn launch_ground(p: vec2<f32>) -> f32 {
    let grid = clamp(vec2<f32>(p.x + 6., -p.y / 1.25), vec2<f32>(0.), vec2<f32>(12., 7.));
    let i = min(u32(grid.x), 11u);
    let j = min(u32(grid.y), 6u);
    let row = mix(ground_pair(i, j), ground_pair(i, j+1u), grid.y - f32(j));
    return mix(row.x, row.y, grid.x - f32(i));
}

// Local +Z points forward. Match the arc, sweep and chord of section() in
// tools/paraglider.py. Return pilot space, including the rotation at the risers.
fn wing_position(p: vec3<f32>, u: f32) -> vec3<f32> {
    let cell = wing_cell(u);
    let a = u * u;
    let chord = 2.95 * sqrt(1. - 0.963 * a);
    let pivot = vec3<f32>(5.25 * sin(1.13 * u) / sin(1.13),
        8.67 - 1.74 * a - 0.71 * a * a * a + chord * 0.0144,
        0.095 - 0.90 * a + chord * 0.15);
    var q = p - pivot;
    let t = clamp(0.30 - q.z / chord, 0., 1.);
    let lift = clamp(runner.launch[0].x, 0., 1.);
    let spread = smoothstep(0.10, 0.88, lift);
    // Compression closes the intake along its rib. Folds have fixed places
    // in the cloth and only deepen as the local cell loses pressure.
    let slack = 1. - smoothstep(0.04, 0.74, cell.x);
    let fold = chord * slack * (1. - smoothstep(0., 0.40, t));
    let pull = cell.z * smoothstep(0.52, 1., t);
    let thickness = vec2<f32>(q.x, q.y + 0.048 * q.z);
    var crease = 0.;
    if slack > 0. || lift < 1. {
        let seam = vec2<f32>(u * 22., t);
        let gather = ridge_noise(seam * vec2<f32>(0.54, 2.1));
        let pucker = ridge_noise(seam * vec2<f32>(1.86, 4.) + gather * 0.54);
        crease = 0.72 * gather + 0.28 * pucker;
    }
    q -= vec3<f32>(thickness * (0.93 * (1. - cell.x)), 0.);
    q.x -= u * (0.20 + 0.92 * a) * slack * spread;
    // Let a deflated nose curl under and a loaded trailing edge roll down.
    let curl = fold * (0.18 + 0.07 * crease);
    q.y += slack * chord * 0.085 * crease - curl - pull;
    q.z += 0.25 * pull - 0.16 * fold - 0.25 * slack * q.z;
    let c = cos(cell.w);
    let s = sin(cell.w);
    let section = pivot + vec3<f32>(q.x, cell.y + c*q.y + s*q.z, c*q.z - s*q.y);
    var point = (runner.joints[30] * vec4<f32>(section, 1.)).xyz;
    // A soft ear follows the pressurised centre around the same pivot.
    // At launch the trailing edge stays on the grass after the nose rises.
    let deficit = max(0., wing_cell(0.).x - cell.x);
    let delay = min(0.64, 0.27*a + 0.105*t + 0.55*deficit);
    let released = clamp((lift - delay) / (1. - delay), 0., 1.);
    let lag = 1.28 * (lift - released) + spread * min(0.46, 0.84 * deficit) * a;
    let r = point.yz - vec2<f32>(1.8, 0.15);
    point.y = 1.8 + cos(lag)*r.x + sin(lag)*r.y;
    point.z = 0.15 + cos(lag)*r.y - sin(lag)*r.x;
    if lift >= 1. { return point; }

    // Spread the sail in a crescent on the sampled launch strip. The
    // undersurface and upper skin retain a few centimetres of separation.
    let laid = vec2<f32>(pivot.x * 0.94 + 0.054 * crease + 0.10 * thickness.x,
        -6.62 + 2.06*a + chord * (t - 0.35) * 0.72 + 0.09 * crease);
    let ridge = 0.058 + 0.13 * abs(crease) + 0.13 * thickness.y;
    let contact = smoothstep(0., 0.27, released);
    let xz = mix(laid, point.xz, contact);
    let floor_y = launch_ground(xz) + ridge;
    let y = mix(floor_y, max(floor_y, point.y), contact);
    return vec3<f32>(xz.x, mix(y, point.y, smoothstep(0.84, 1., lift)), xz.y);
}

// A shallow parabolic arc gains 8 * bow² / (3 * span) in length.
// Keep only the component of its weight perpendicular to the strand.
fn line_bow(axis: vec3<f32>, rest: f32, u: f32) -> vec3<f32> {
    let low = 1. - smoothstep(0., 0.52, runner.launch[0].x);
    let loose = 1. - smoothstep(0.1, 0.85, wing_cell(u).x);
    if max(low, loose) == 0. { return vec3<f32>(0.); }
    let span = max(length(axis), 0.001);
    let drop = min(0.20 * span, sqrt(0.375 * span * max(0., rest - span)));
    let gravity = vec3<f32>(0., -1., -0.28);
    let tangent = axis / span;
    return (gravity - tangent * dot(gravity, tangent)) *
        (drop * max(low, loose) + 0.042 * span * low);
}

fn line_position(p: vec3<f32>, station: vec2<f32>) -> vec3<f32> {
    if p.y <= 1.801 { return p; }
    if runner.wing[0].x < 0. { return (runner.joints[30] * vec4<f32>(p, 1.)).xyz; }
    if station.y == 1. { return wing_position(p, station.x); }
    let foot = vec3<f32>(sign(p.x)*0.31, 1.8, 0.15);
    let anchor = foot + (p - foot) / station.y;
    let top = wing_position(anchor, station.x);
    let bow = line_bow(top - foot, length(anchor - foot), station.x);
    var fork = mix(foot, top, station.y) + 4. * station.y * (1. - station.y) * bow;
    if runner.launch[0].x < 0.74 { fork.y = max(fork.y, launch_ground(fork.xz) + 0.035); }
    return fork;
}

// Apply the same expansion to the jacket and shadow. Keep shoulders,
// hands and poles attached to the original pose.
fn runner_position(in:RunnerIn,index:u32) -> vec3<f32> {
    let p = in.position;
    if in.color.a == -3. && runner.wing[0].x >= 0. { return wing_position(p, in.weights.y); }
    // The top eyelets stay put as the two lace ends are pulled apart.
    if in.color.a == -2. {
        return p+max(-runner.patina.w,0.)*vec3<f32>(sign(p.x-0.096)*0.085,0.054,0.);
    }
    if runner.params.w<=0. { return p; }
    let chest = smoothstep(1.09,1.36,p.y)*(1.-smoothstep(1.41,1.51,p.y))
        *(1.-smoothstep(0.135,0.229,abs(p.x)))*smoothstep(-0.02,0.085,p.z);
    var flutter = vec3<f32>(0.);
    if index < u32(runner.params.w) && frame.cover.w>0. && runner.garment[1].w!=0. {
        let breeze = smoothstep(0.35,11.,length(frame.wind.xy));
        let hem = smoothstep(1.04,1.10,p.y)*(1.-smoothstep(1.10,1.33,p.y));
        let gust = sin(27.*p.x+12.*p.z+frame.cover.w*8.)+0.42*sin(13.*frame.cover.w-34.*p.z);
        flutter = in.normal*(0.012*breeze*hem*gust);
    }
    return p+flutter+vec3<f32>(0.,0.002,0.005)*chest*sin(frame.cover.w*2.7);
}

@vertex
fn vs_runner(in: RunnerIn, @builtin(vertex_index) index: u32) -> RunnerOut {
    var out: RunnerOut;
    let m = runner.model * runner_skin(in);
    let p = runner_position(in,index);
    out.normal = (m * vec4<f32>(in.normal, 0.0)).xyz;
    var depth = 0.;
    if any(runner.snow > vec4<f32>(0.)) {
        // Virtual collar and pack joints from outfit.rs. On the original
        // body mesh only the upper sleeves collect snow.
        let side = smoothstep(-0.035,0.035,p.x);
        var amount = 0.;
        if in.joints.x == 29u {
            amount = mix(runner.snow.w,runner.snow.z,side) * smoothstep(1.38,1.465,p.y);
        } else if in.joints.x == 28u {
            amount = mix(runner.snow.y,runner.snow.x,side);
        } else if p.y > 1.40 && p.y < 1.55 && abs(p.z) < 0.14 {
            let shoulder = smoothstep(0.10,0.16,abs(p.x)) * (1.-smoothstep(0.22,0.30,abs(p.x)));
            amount = mix(runner.snow.y,runner.snow.x,side) * shoulder;
        }
        depth = amount * smoothstep(0.16,0.78,normalize(out.normal).y);
    }
    out.powder = vec4<f32>(select(p, in.position, in.color.a == -3.),depth);
    var world = (m * vec4<f32>(p + in.normal * (depth * 0.009), 1.)).xyz;
    if in.color.a == -3. && runner.wing[0].x >= 0. {
        world = (runner.model * vec4<f32>(p, 1.)).xyz;
        // Deform the paired point with the same pressure, twist, brakes and
        // rise. Omit the model translation to retain precision on the massif.
        let u = in.weights.y;
        let chord = 2.95 * sqrt(1. - 0.963*u*u);
        let t = 0.45 + (0.095 - 0.90*u*u - in.position.z) / chord;
        var other = p;
        if in.weights.w != 0. {
            other = wing_position(in.position + vec3<f32>(in.weights.zw, 0.), u);
        }
        out.sail = vec2<f32>(22. * (u + 1.), t);
        out.middle = (runner.model * vec4<f32>((p + other) * 0.5, 0.)).xyz;
        out.across = (runner.model * vec4<f32>(other - p, 0.)).xyz;
    }
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.clip.z *= 1.-0.995*smoothstep(0.19,0.82,frame.passage.w);
    out.world = world;
    out.color = in.color;
    // The local wardrobe appends separate triangles for hair, tools and packs.
    out.body = select(0u,1u,index < u32(runner.params.w));
    out.finish = select(vec3<f32>(0.68,0.,0.), vec3<f32>(in.joints.yzw)/63., in.color.a <= -2.25);
    return out;
}

// All measurements are in metres in the unposed mesh. Feather the edges
// by the projected pixel footprint so the trim stays stable during a stride.
fn stripe(d: f32, radius: f32, aa: f32) -> f32 {
    return 1.-smoothstep(radius-aa,radius+aa,abs(d));
}

// A triangle can straddle two materials. Interpolate the rest position
// instead of the vertex colours so the hem stays put during deep flexion.
fn shirt_edge(p: vec3<f32>) -> f32 {
    let neck = length(vec2<f32>(p.x,0.92*(p.z+0.042)));
    let collar = max(neck - 0.090,1.478-p.y);
    let push = select(0.,max(0.,runner.patina.w)*0.132,p.x>0. && runner.patina.w<=1.);
    return min(collar,abs(runner.garment[1].w)-push-abs(p.x));
}

fn garment_color(p: vec3<f32>, base: vec3<f32>, aa: f32) -> vec3<f32> {
    let skin = runner.garment[0];
    let top = runner.garment[1];
    let bottom = runner.garment[2];
    let x = abs(p.x);
    let y = p.y;
    let ink = vec3<f32>(0.009,0.018,0.038);
    let ice = vec3<f32>(0.76,0.90,0.98);
    let mitten = select(32u,16u,p.x>0.);
    if (u32(runner.tee.w) & mitten)!=0u && x>0.661 && y>1.31 {
        return mix(ink,top.rgb,0.2+0.65*stripe(x-0.678,0.008,aa));
    }
    if y>=1.55 || x>=0.741 || y<0.17 { return base; }
    if y<1.045 {
        // Preserve the shoes and socks of the original mesh.
        if y<bottom.w - 0.125 { return base; }
        let edge = y-bottom.w;
        let hem = 1.-smoothstep(0.018-aa,0.018+aa,edge);
        let belt = smoothstep(1.017-aa,1.017+aa,y);
        var fabric = mix(bottom.rgb,ink,0.85*max(hem,belt));
        if bottom.w<0.80 {
            let outer = smoothstep(0.12,0.15,x);
            fabric = mix(fabric,ink,0.38*outer*stripe(p.z+0.010,0.031,aa));
            fabric = mix(fabric,ice,0.68*outer*stripe(edge-0.037,0.004,aa));
        }
        let leg = select(skin.rgb,vec3<f32>(0.012,0.34,0.39),bottom.w<0.2);
        return mix(leg,fabric,smoothstep(-aa,aa,edge));
    }
    if top.w==0. {
        // The Adventure starter top uses the avatar's underwear swatch.
        // On a bare torso both colours are identical.
        let band = min(0.195-x,min(y-1.24,1.37-y));
        let strap = min(0.028-abs(x-0.104),min(y-1.36,1.53-y));
        return mix(skin.rgb,top.rgb,smoothstep(-aa,aa,max(band,strap)));
    }
    let edge = shirt_edge(p);
    let trim = mix(ink,ice,skin.w);
    let cuff = 1.-smoothstep(0.016-aa,0.016+aa,edge);
    let hem = 1.-smoothstep(1.068-aa,1.068+aa,y);
    var fabric = select(top.rgb,runner.tee.rgb,top.w<0.);
    fabric = mix(fabric,ink,0.70*max(hem,cuff));
    fabric = mix(fabric,trim,stripe(edge-0.017,0.003,aa));
    if top.w>0.6 && p.z>0. {
        let zip = select(1.,runner.patina.w-2.,runner.patina.w>=2.);
        let opening = max(0.,y-(1.09+0.46*zip))*0.31;
        fabric = mix(fabric,ink,1.-smoothstep(-aa,aa,x-opening));
        fabric = mix(fabric,trim,stripe(x-opening,0.006,aa));
    }
    return mix(skin.rgb,fabric,smoothstep(-aa,aa,edge));
}

// Only the original scalp uses this mask. Keep the hairline in the same
// bind space as the brows, even on a large triangle across the temple.
fn scalp_color(p: vec3<f32>, hair: vec3<f32>, aa: f32) -> vec3<f32> {
    let temple = smoothstep(0.052,0.115,p.z);
    let hairline = 1.695 + 0.063*temple - 0.046*(1.-smoothstep(-0.09,0.005,p.z))
        + 0.006*smoothstep(0.006,0.052,abs(p.x));
    let sideburn = min(0.011-abs(p.z-0.037),p.y-1.656);
    let edge = max(p.y-hairline,sideburn);
    return mix(runner.garment[0].rgb,hair,smoothstep(-aa,aa,edge));
}

fn trail_details(p: vec3<f32>, base: vec3<f32>, aa: f32) -> vec3<f32> {
    let kit = u32(runner.tee.w);
    let x = abs(p.x);
    let y = p.y;
    let z = p.z;
    let ink = vec3<f32>(0.016,0.038,0.059);
    let ivory = vec3<f32>(0.99,0.85,0.58);
    let amber = vec3<f32>(1.,0.43,0.046);
    var c = base;
    if y > 1.54 {
        if (kit & 8u) != 0u {
            // The stock cap has its own dark material, independent of hair.
            if y > 1.71 && base.r < 0.035 {
                c = mix(mix(amber,runner.tee.rgb,0.36),ink,1.-smoothstep(1.738-aa,1.738+aa,y));
                if z < -0.07 { c = mix(c,ivory,stripe(x,0.032,aa)*stripe(y-1.742,0.009,aa)); }
            } else if z < -0.018 {
                c = mix(c,vec3<f32>(0.058,0.027,0.022),smoothstep(1.647-aa,1.667+aa,y+0.22*x));
            }
        }
    } else if (kit & 1u)!=0u && y>=1.045 && x<0.44 {
        let shirt = smoothstep(-aa,aa,shirt_edge(p));
        let shoulder = smoothstep(1.372-aa,1.372+aa,y-0.36*min(x,0.18));
        let side = smoothstep(0.113,0.142,x)*(1.-smoothstep(0.174,0.20,x))*(1.-smoothstep(1.21,1.37,y));
        var cloth = mix(c,ink,0.50*shoulder+0.77*side);
        cloth = mix(cloth,ink,stripe(y-1.083,0.022,aa));
        if abs(runner.garment[1].w)<0.6 {
            cloth = mix(cloth,ivory,stripe(x-0.346,0.007,aa));
        }
        if z < -0.045 && x<0.108 {
            // Twin peaks and a short reflective tab at the lower back.
            let ridge = max(1.315-0.85*abs(p.x+0.027),1.295-0.94*abs(p.x-0.046));
            let mark = stripe(y-ridge,0.012,aa)*smoothstep(1.232,1.253,y);
            let tab = stripe(x,0.056,aa)*stripe(y-1.119,0.008,aa);
            cloth = mix(cloth,ivory,max(tab,mark));
        } else if z>0.055 {
            cloth = mix(cloth,ink,stripe(x,0.009,aa)*smoothstep(1.29,1.315,y));
            cloth = mix(cloth,ivory,stripe(p.x-0.082,0.026,aa)*stripe(y-1.36,0.009,aa));
        }
        c = mix(c,cloth,shirt);
    } else if (kit & 4u)!=0u && y>runner.garment[2].w && y<1.045 {
        let edge = y-runner.garment[2].w;
        let panel = mix(ink,vec3<f32>(0.025,0.16,0.17),smoothstep(0.135,0.16,x));
        c = mix(c,mix(ink,panel,smoothstep(0.033,0.045,edge)),smoothstep(0.,aa,edge));
        c = mix(c,amber,stripe(edge-0.063,0.01,aa)*smoothstep(0.116,0.148,x));
    } else if (kit & 2u)!=0u && y<0.113 {
        let heel = 1.-smoothstep(-0.066,-0.032,z);
        let toe = smoothstep(0.128,0.155,z);
        c = mix(c,ink,0.86*max(heel,toe));
        let saddle = stripe(z-0.38*y,0.032,aa);
        c = mix(c,ink,0.82*saddle);
        let laces = stripe(abs(z-0.053)-0.02,0.006,aa)*smoothstep(0.062,0.081,y);
        c = mix(c,ivory,laces);
        c = mix(c,amber,heel*stripe(x-0.096,0.017,aa));
        c = mix(c,ivory,stripe(y-0.033,0.011,aa));
        c = mix(ink,c,smoothstep(0.016-aa,0.016+aa,y));
    } else if (kit & 6u)==6u && y<0.265 {
        c = mix(ink,ivory,stripe(y-0.241,0.009,aa));
        c = mix(c,amber,stripe(y-0.211,0.007,aa));
    }
    return c;
}

// Invert the deformed local frame [screen dx, screen dy, skin separation].
// The first two coordinates give the distance travelled towards the sun
// across the mid-surface for one crossing of the cavity. Work in cells
// and chord fractions so the shadow stays attached to the sewn cloth.
fn sun_crossing(in: RunnerOut, sun: vec3<f32>) -> vec4<f32> {
    let dx = dpdx(in.middle);
    let dy = dpdy(in.middle);
    let sx = dpdx(in.sail);
    let sy = dpdy(in.sail);
    if abs(in.color.a + 3.) > 0.5 { return vec4<f32>(0.); }
    let normal = cross(dx, dy);
    let area = max(length(normal), 1.e-10);
    let cosine = dot(normal, sun);
    let depth = dot(normal, in.across) / area;
    let incidence = cosine * sign(depth) / area;
    // At grazing incidence the ray runs out of the side of the panel.
    let denom = sign(depth) / (area * max(incidence, 0.12));
    let right = dot(sun, cross(dy, in.across));
    let down = dot(sun, cross(in.across, dx));
    return vec4<f32>((sx*right + sy*down) * denom,
        smoothstep(0.018, 0.085, abs(depth)) * smoothstep(0., 0.18, incidence),
        min(1., abs(sx.x) + abs(sy.x)));
}

// Same three elliptical crossports as tools/paraglider_ribs.py. A rib
// projects an interval, not a line: only light through the ports clears it.
fn rib_light(sail: vec2<f32>, ray: vec4<f32>) -> f32 {
    let s = sail.x;
    let width = abs(ray.x);
    let aa = 0.018 + 0.65 * ray.w;
    let blur = aa + 0.085 + 0.11 * width;
    let span = select(-1., 1., ray.x > 0.);
    let first = select(floor(s), ceil(s), span > 0.);
    var light = 1.;
    // Beyond three walls the directional part is mostly diffuse. The
    // bounded loop also keeps the cost constant for a very low sun.
    for (var i = 0; i < 3; i++) {
        let rib = first + f32(i) * span;
        let d = abs(rib - s);
        if d > width + blur || rib < 1. || rib > 43. { break; }
        let h = d / max(0.001, width);
        let chord = sail.y + h * ray.y;
        let x = (chord - vec3<f32>(0.245,0.475,0.705)) / vec3<f32>(0.060,0.065,0.050);
        let y = (h - 0.5) / 0.285;
        let r2 = min(x.x*x.x, min(x.y*x.y, x.z*x.z)) + y*y;
        // The windward skin diffuses the incoming beam before it passes
        // through a port. Blur the image of the opening on the second skin.
        let port = 0.57 * exp(-1.24*r2) * smoothstep(aa, 4.*aa, width);
        let blocked = smoothstep(-blur, blur, width - d) * smoothstep(0.08,0.13,chord)
            * (1. - smoothstep(0.95,1.,chord));
        light *= 1. - 0.48 * blocked * (1. - port);
    }
    let seam = abs(fract(s + 0.5) - 0.5);
    let tape = 1. - smoothstep(0.01, aa + 0.068, seam);
    let detail = 1. - smoothstep(0.16, 0.55, ray.w);
    return mix(pow(0.52, min(width, 3.)), light * (1. - 0.60*tape), detail);
}

// Both sides of the cloth share the same daylight as the landscape.
// The curved underside sees mostly reflected light and the sun through
// two skins. Keep the fabric opaque for depth and line occlusion.
fn flight_light(in: RunnerOut, ray: vec4<f32>, base: vec3<f32>, n: vec3<f32>, eye: vec3<f32>,
                sun: vec3<f32>, visibility: f32, footprint: f32) -> vec3<f32> {
    let fabric = in.color.a < -2.5;
    let optics = in.finish;
    let roughness = optics.x;
    let metal = optics.y;
    let transmission = optics.z;
    let facing = dot(n, sun);
    let incidence = clamp(dot(eye, n), 0., 1.);
    let sky_share = 0.5 + 0.5 * n.y;
    let dusk = (1. - night()) * (1. - daylight());
    let horizon = frame.horizon.rgb * (0.065 + 0.10 * dusk);
    let ground = frame.bounce.rgb * (0.72 * (1. - sky_share));
    let ambient = frame.ambient.rgb * (0.72 + 1.05 * sky_share) + ground + horizon;
    let beam = frame.sun_light.rgb * visibility;
    let grazing = pow(1. - incidence, 3.);
    let halfway = sun + eye;
    let h = halfway * inverseSqrt(max(1.e-6, dot(halfway, halfway)));
    let nh = clamp(dot(n, h), 0., 1.);
    var lit: vec3<f32>;
    if fabric {
        let uv = in.powder.xz + in.powder.y * vec2<f32>(0.12,0.07);
        let weave = 1. - smoothstep(0.008,0.035,footprint);
        let crinkle = ridge_noise(uv * vec2<f32>(53., 6.));
        let cloth = base * (1. + 0.09 * weave * crinkle);
        // The large, rounded leading edge scatters across the terminator.
        // Soften the transition between reflected and transmitted light.
        let spread = sqrt(facing * facing + 0.074 * (1. - facing * facing));
        let front = 0.5 * (spread + facing) * (1. - 0.46 * transmission);
        let back = 0.5 * (spread - facing);
        let alignment = clamp(dot(-eye, sun), 0., 1.);
        let forward = pow(alignment, 6.);
        var scatter = transmission * (0.10 + 1.06 * back + 0.24 * forward);
        var glow = vec3<f32>(0.);
        if ray.z > 0. {
            let light = rib_light(in.sail, ray);
            let clear = 1. - smoothstep(0.42, 0.93, frame.atmosphere.x);
            let sunlit = frame.disc.w * clear * smoothstep(0., 0.065, sun.y);
            // A diffuse lobe survives the internal walls. The narrow forward
            // lobe only reaches the eye along the actual solar direction.
            let direct = transmission * back * sunlit * ray.z;
            scatter += direct * (1.81 * light - 0.98);
            let angle = 1. - alignment;
            let core = exp(-angle * 9200.);
            let halo = 0.88 * exp(-angle*54.) + 3.2 * exp(-angle*535.) + 6. * core;
            let warm = mix(cloth, vec3<f32>(1.,0.88,0.65), 0.58);
            glow = mix(warm, vec3<f32>(1.), core) * (direct * light * halo);
        }
        let diffuse = ambient + transmission * (0.65 * frame.ambient.rgb + 0.65 * horizon);
        lit = cloth * (diffuse + beam * (front + scatter)) + beam * glow;
        // A broad textile sheen follows the convex ribs in raking light.
        lit += mix(cloth, vec3<f32>(1.), 0.25) * grazing * (1. - roughness)
            * (0.22 * ambient + 0.16 * beam);
        lit += beam * (0.10 * front * (1. - roughness) * pow(nh, 15.));
    } else {
        // The wing shades the pilot only when it crosses the sun ray.
        let open = sail_shade(in.world, sun, visibility);
        let filtered = beam * mix(vec3<f32>(1.,0.46,0.19),vec3<f32>(1.),open);
        let wrapped = max(0., (facing + 0.34) / 1.34);
        let sky = normalize(vec3<f32>(sun.x, 0.42, sun.z));
        let indirect = ambient + frame.ambient.rgb * (0.10 + 0.68 * max(0., dot(n, sky)) + 0.15 * grazing);
        lit = base * (indirect + filtered * wrapped * open) * (1. - 0.55 * metal);
        // Painted shell, brushed hardware and webbing use their Blender
        // roughness. Widen very small highlights rather than letting them blink.
        let r = min(1., roughness + 0.18 * smoothstep(0.004,0.035,footprint));
        let highlight = pow(nh, 4. / max(0.025,r*r));
        let specular = mix(vec3<f32>(0.045), base, metal);
        let sun_glint = filtered * open * max(facing,0.) * highlight * (1.6 / max(0.15,r));
        let reflected = mix(ground + horizon, frame.zenith.rgb, smoothstep(-0.2,0.6,reflect(-eye,n).y));
        lit += specular * (sun_glint + reflected * (1. - r));
        lit += grazing * (0.065 * indirect + 0.09 * filtered * wrapped);
        if in.body != 0u {
            // The helmet lip and chin shelter the brow and neck. Use rest
            // coordinates so these soft shadows follow the animated head.
            let p = in.powder.xyz;
            let neck = 1. - smoothstep(0.018, 0.078, abs(p.y - 1.529));
            let brim = smoothstep(1.605, 1.696, p.y) * smoothstep(0.01, 0.064, p.z);
            lit *= 1. - (0.30 * neck + 0.28 * brim) * (1. - smoothstep(0.068, 0.117, abs(p.x)));
        }
    }
    // Compress only bright highlights, scaling RGB together to keep the
    // orange and ivory panels distinct even under the midday sun.
    let peak = max(lit.r, max(lit.g, lit.b));
    if peak > 0.67 {
        // Keep even the centre of a transmitted solar highlight below
        // the display's last sRGB code, with no per-channel clipping.
        lit *= min(0.992, 1. - 0.33 * exp((0.67 - peak) / 0.33)) / peak;
    }
    return lit;
}

@fragment
fn fs_runner(in: RunnerOut) -> @location(0) vec4<f32> {
    if frame.photo_gain.w<0. {return vec4<f32>(0.);}
    // Hide the local head and headwear in bind space for body cameras.
    // Arms raised to the mouth, hand-held props and the cast shadow remain.
    if (u32(runner.tee.w) & 64u)!=0u && in.powder.y>1.525 && abs(in.powder.x)<0.26 {
        discard;
    }
    if (runner_bayer(in.clip.xy) >= runner.params.x) {
        discard;
    }
    let view_dir = normalize(frame.camera_pos.xyz - in.world);
    var n = normalize(in.normal);
    let face = cross(dpdx(in.world),dpdy(in.world));
    let facet = face * inverseSqrt(max(1.e-20,dot(face,face)));
    let dx = dpdx(in.powder.xyz);
    let dy = dpdy(in.powder.xyz);
    if in.color.a < -2.5 && in.color.a > -3.5 && runner.wing[0].x >= 0. {
        // Transfer just the change of slope onto the smooth Blender normal.
        // At full pressure and zero input the original shading is unchanged.
        let m = runner.model * runner.joints[30];
        let rest = cross((m * vec4<f32>(dx,0.)).xyz, (m * vec4<f32>(dy,0.)).xyz);
        let reference = rest * inverseSqrt(max(1.e-20,dot(rest,rest)));
        let tilt = (facet - reference) * sign(dot(n,reference));
        n = normalize(n + tilt);
    }
    if runner.params.w > 0. && diorama()>0. {
        n = normalize(mix(n,select(-facet,facet,dot(facet,n)>0.),0.82*diorama()));
    }
    if (dot(n, view_dir) < 0.0) {
        n = -n;
    }
    var color = mix(in.color.rgb, runner.tee.rgb, clamp(in.color.a, 0.0, 1.0));
    let in_flight = runner.wing[0].x >= 0. || runner.launch[0].x > 0. || in.color.a <= -2.25;
    let footprint = max(length(dx),length(dy));
    var bind = in.powder.xyz;
    if diorama()>0. && bind.y > 1.54 {
        let neck = vec3<f32>(0.,1.56,0.);
        bind = neck + (bind-neck)/vec3<f32>(1.39,1.25,1.3);
    }
    if in.body != 0u {
        let aa = clamp(0.56*footprint,0.001,0.012);
        if in.color.a < 0. {
            color = scalp_color(bind,in.color.rgb,aa);
        } else {
            color = garment_color(in.powder.xyz,color,aa);
        }
    }
    if in.body != 0u && diorama()>0. && footprint<0.05 {
        let aa = clamp(0.56*footprint,0.001,0.016);
        let detail = trail_details(bind,color,aa);
        color = mix(color,detail,diorama()*(1.-smoothstep(0.02,0.05,footprint)));
    }
    if !cretes() && runner.params.w > 0. && footprint < 0.04 {
        let p = in.powder.xyz;
        let q = p.xz + p.y*vec2<f32>(0.57,0.92);
        let fine = 1.-smoothstep(0.002,0.014,footprint);
        let grain = ridge_noise(q*129.);
        let cloth = ridge_noise(q*vec2<f32>(54.,25.));
        if in.body != 0u {
            let trim = trail_details(p,color,clamp(footprint*0.58,0.001,0.015));
            color = mix(color,trim,0.39*(1.-smoothstep(0.014,0.04,footprint)));
        }
        if runner.garment[1].w!=0. && p.y>1.02 && p.y<1.53 && abs(p.x)<0.31
            && (!in_flight || (in.body!=0u && shirt_edge(p)>0.)) {
            let creases = sin(144.*p.y+11.*p.x+4.*cloth);
            let relief = select(fine, 0.38*fine, in_flight);
            color *= 1.+(grain-0.5)*0.21*relief+0.068*creases*relief-0.13*frame.pad1.w;
        }
    }
    // Marks are attached to the unposed cloth and boot coordinates, so a
    // print neither swims while walking nor stays behind after washing.
    if footprint<0.05 && any(runner.patina.xyz>vec3<f32>(0.)) {
        let p=in.powder.xyz;
        if in.body!=0u && runner.garment[1].w!=0. && p.y>1.02 && p.y<1.53 && abs(p.x)<0.31 {
            let wet=ridge_noise(p.xy*30.);
            let spine=1.-smoothstep(0.038,0.173,abs(p.x)+wet*0.047);
            let pit=1.-smoothstep(0.03,0.095,length(vec2<f32>(abs(p.x)-0.175,p.y-1.346)));
            color*=1.-0.42*runner.patina.x*max(pit,spine*smoothstep(1.07,1.34,p.y));
        } else if p.y>0. && p.y<0.54 && abs(p.x)<0.204 && p.z> -0.14 && p.z<0.23 &&
                    (in.body!=0u || p.y<0.2) && (runner.patina.y+runner.patina.z)>0. {
            let uv=p.xz+p.y*vec2<f32>(0.65,0.91);
            let speck=ridge_noise(uv*115.);
            let clump=ridge_noise(uv*33.);
            let dirt=smoothstep(0.29,0.70,clump+speck*0.58-1.45*p.y);
            let crust=smoothstep(0.26,0.62,speck+clump*0.44-1.9*p.y);
            color=mix(color,vec3<f32>(0.098,0.049,0.018),dirt*runner.patina.y*0.84);
            color=mix(color,vec3<f32>(0.76,0.84,0.89),crust*runner.patina.z*0.92);
        }
    }
    if frame.photo_gain.w>0. && in.body!=0u && footprint<0.019 {
        let p=in.powder.xyz;
        let fibre=sin(p.x*980.+p.z*563.)*sin(p.y*903.+p.z*120.);
        let fold=ridge_noise(vec2<f32>(p.x+p.z,p.y)*vec2<f32>(13.,82.));
        let cloth=smoothstep(0.32,0.74,p.y)*(1.-smoothstep(1.46,1.54,p.y));
        color*=1.+cloth*(0.14*fold+0.085*fibre*(1.-smoothstep(0.001,0.004,footprint)));
    }
    if in.powder.w > 0. {
        // Bind-space grain stays attached to the fabric during the stride.
        let p = in.powder.xyz;
        let q = p.xz + p.y * vec2<f32>(0.38,0.62);
        let grain = ridge_noise(q * 43.) + 0.42 * ridge_noise(q * 132.);
        let settled = smoothstep(0.03,0.72,in.powder.w * (1. + 0.66 * grain));
        color = mix(color,vec3<f32>(0.84,0.92,1.) + grain * 0.07,settled);
    }
    let luma = dot(color, vec3<f32>(0.2126, 0.7152, 0.0722));
    color = mix(color, vec3<f32>(luma), clamp(runner.params.z, 0.0, 1.0));
    let sun = normalize(frame.sun_dir.xyz);
    var local_light = vec3<f32>(0.);
    if frame.lantern.w != 0. {
        let delta = frame.lantern.xyz - in.world;
        let towards = delta / max(0.01, length(delta));
        local_light = lantern_light(in.world) * (0.10 + 0.90 * max(0., dot(n, towards)));
    }
    if frame.camp.w > 0. {
        let delta = frame.camp.xyz - in.world;
        let towards = delta / max(0.01, length(delta));
        local_light += hearth_light(in.world) * (0.10 + 0.90 * max(0., dot(n, towards)));
    }
    local_light *= color + vec3<f32>(0.12);
    let beam_light = headlamp_light(in.world,n)*(color+vec3<f32>(0.12));
    let ndl = dot(n, sun);
    let rim_light = 1.-smoothstep(0.08,0.5,abs(dot(n,view_dir)));
    let cave = color*(0.19+0.12*abs(n.y))+vec3<f32>(0.048,0.055,0.069)*rim_light;
    if cretes() {
        let plane = smoothstep(0.10,0.16,ndl);
        let edge = (1.0-smoothstep(0.04,0.29,dot(n,view_dir)))*smoothstep(0.1,0.7,ndl);
        let shade = mix(vec3<f32>(0.21,0.16,0.24),vec3<f32>(0.52),daylight());
        let beam = frame.sun_light.rgb * ridge_visibility(in.world,n,sun);
        let sky = (0.27+0.36*max(n.y,0.0))*frame.atmosphere.x;
        let fill = mix(vec3<f32>(1.),vec3<f32>(0.94,1.02,1.12)*(1.08+0.29*n.y+0.13*n.x),diorama());
        let ink = color * (shade*fill+sky+0.72*beam*plane) + vec3<f32>(0.008,0.011,0.029);
        let rim = edge*beam*0.52 + sky*0.09*smoothstep(0.66,1.0,1.0-dot(n,view_dir));
        return vec4<f32>(mix(ridge_tone(ink + rim + local_light)+beam_light,cave,frame.passage.w),1.0);
    }
    let wrap = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
    let ambient = frame.ambient.rgb + frame.bounce.rgb * clamp(n.y, 0.0, 1.0);
    let fabric = in.color.a < -2.5 && in.color.a > -4.5;
    let visibility = ridge_visibility(in.world, select(n, -n, fabric && ndl < 0.), sun);
    var lit = local_light + beam_light;
    let ray = sun_crossing(in, sun);
    if in_flight {
        lit += flight_light(in, ray, color, n, view_dir, sun, visibility, footprint);
    } else {
        let lambert = max(ndl, 0.0) / 1.3;
        let tail = wrap - lambert;
        let direct = lambert * visibility + tail * mix(0.4, 1.0, visibility);
        let rim = pow(1.0 - clamp(dot(n, view_dir), 0.0, 1.0), 3.0) * 0.052;
        lit += color * (ambient + frame.sun_light.rgb * direct) + vec3<f32>(rim);
    }
    lit = mix(through_valley(mix(lit, haze_color(-view_dir), fog_amount(in.world)),in.world),cave,frame.passage.w);
    return vec4<f32>(lit, 1.0);
}

@vertex
fn vs_runner_shadow(in: RunnerIn,@builtin(vertex_index) index:u32) -> @builtin(position) vec4<f32> {
    let m = runner.model * runner_skin(in);
    let world = (m * vec4<f32>(runner_position(in,index), 1.0)).xyz;
    let sun = normalize(frame.sun_dir.xyz);
    let n = runner.plane.xyz;
    let along = max(dot(n, sun), 0.08);
    let t = (dot(n, world) - runner.plane.w) / along;
    let flat = world - sun * t + n * 0.03;
    return frame.view_proj * vec4<f32>(flat, 1.0);
}

@fragment
fn fs_runner_shadow() -> @location(0) vec4<f32> {
    return vec4<f32>(0.02, 0.03, 0.05, runner.params.y);
}

// Each suspension segment is a screen-facing ribbon. Keep signed distance
// and radius linear in pixels even for lines pointing towards the pilot.
struct SuspensionOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) @interpolate(linear) edge: vec2<f32>,
    @location(1) color: vec4<f32>,
}

// Pin both ends exactly, including where two or more strands meet.
fn hanging_line(a: vec3<f32>, b: vec3<f32>, bow: vec3<f32>, t: f32) -> vec3<f32> {
    if t <= 0. { return a; }
    if t >= 1. { return b; }
    var p = mix(a, b, t) + 4. * t * (1.-t) * bow;
    if runner.launch[0].x < 0.74 {
        p.y = max(p.y, launch_ground(p.xz) + 0.025);
    }
    return p;
}

@vertex
fn vs_suspension(in: RunnerIn) -> SuspensionOut {
    // normal stores the full end-start vector. Both ends follow the exact
    // same brake deformation as the fabric, including at a branching point.
    let end = in.joints.y != 0u;
    let a = line_position(select(in.position, in.position - in.normal, end), in.weights.xy);
    let b = line_position(select(in.position + in.normal, in.position, end), in.weights.zw);
    let step = f32(in.joints.z);
    let steps = f32(in.joints.w);
    var bow = vec3<f32>(0.);
    if runner.wing[0].x >= 0. {
        // Most of the sag is already accounted for at the forks. Carry
        // the same curvature across the shorter arcs between them.
        bow = line_bow(b - a, length(in.normal), in.weights.z) *
            (in.weights.w - in.weights.y);
    }
    let start = hanging_line(a, b, bow, step / steps);
    let finish = hanging_line(a, b, bow, (step + 1.) / steps);
    var p = frame.view_proj * (runner.model * vec4<f32>(start, 1.));
    var q = frame.view_proj * (runner.model * vec4<f32>(finish, 1.));
    // The pilot can look straight up between the risers. Clip before
    // perspective division so a hidden end never flips the ribbon.
    if p.z <= 0. && q.z <= 0. {
        return SuspensionOut(vec4<f32>(0.,0.,-1.,1.), vec2<f32>(0.), vec4<f32>(0.));
    }
    if p.z < 0. { p = mix(p, q, p.z / (p.z - q.z)); }
    if q.z < 0. { q = mix(q, p, q.z / (q.z - p.z)); }
    let half_view = 0.5 * frame.params.yz;
    let axis = (q.xy / q.w - p.xy / p.w) * half_view;
    let direction = axis * inverseSqrt(max(1.e-6, dot(axis, axis)));
    let side = select(-1., 1., in.color.a == -6.);
    let point = select(p, q, end);
    let dpi = clamp(frame.params.w, 1., 2.);
    let radius = clamp(0.0016 * frame.params.z / point.w, 0.40 * dpi, 1.25 * dpi);
    let offset = side * (radius + 0.5);
    let across = vec2<f32>(-direction.y, direction.x) * offset;
    let xy = point.xy + (across + direction * select(-0.3, 0.3, end)) * point.w / half_view;
    let light = frame.ambient.rgb + 0.3 * frame.bounce.rgb + 0.52 * frame.sun_light.rgb;
    let fade = runner.params.x * (1. - smoothstep(25., 95., point.w));
    return SuspensionOut(vec4<f32>(xy, point.zw), vec2<f32>(offset, radius),
        vec4<f32>(in.color.rgb * light, 0.87 * fade));
}

@fragment
fn fs_suspension(in: SuspensionOut) -> @location(0) vec4<f32> {
    // Overlap of the strand and a one-pixel box. Subpixel strands keep
    // their total opacity as they slide between two rows of pixels.
    let coverage = clamp(0.5 + in.edge.y - abs(in.edge.x), 0., min(1., 2. * in.edge.y));
    return vec4<f32>(in.color.rgb, coverage * in.color.a);
}
