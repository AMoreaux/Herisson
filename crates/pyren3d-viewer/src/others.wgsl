// Other players far away (US-24, 80–400 m): a tinted impostor standing on
// a contact blob, appended to shader.wgsl (frame uniforms, fog). One
// instanced draw for all of them: 12 vertices per instance, the first 6 the
// blob flat on the ground, the last 6 a billboard turning about the
// vertical toward the camera. The silhouette is drawn in the fragment
// shader (head, torso in the outfit colour, legs in two poses), not read
// from an 8-direction atlas. Fades are dithered, like the runner's.

struct OtherIn {
    // xyz feet (east, up, north), w height of the figure, m.
    @location(0) feet: vec4<f32>,
    // Linear RGB of the outfit, w opacity.
    @location(1) colour: vec4<f32>,
    // x heading (rad), y desaturation, z stride or bank (rad),
    // w zero for walkers, ±(1 + inflation) for main (+) or reserve (−).
    @location(2) extra: vec4<f32>,
}

struct OtherOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) world: vec3<f32>,
    @location(2) colour: vec4<f32>,
    @location(3) extra: vec4<f32>,
    @location(4) blob: f32,
}

fn other_bayer(p: vec2<f32>) -> f32 {
    let x = u32(p.x) & 3u;
    let y = u32(p.y) & 3u;
    let b2_lo = ((x & 1u) ^ (y & 1u)) * 2u + (y & 1u);
    let b2_hi = (((x >> 1u) & 1u) ^ ((y >> 1u) & 1u)) * 2u + ((y >> 1u) & 1u);
    return (f32(4u * b2_lo + b2_hi) + 0.5) / 16.0;
}

@vertex
fn vs_other(@builtin(vertex_index) vi: u32, in: OtherIn) -> OtherOut {
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0),
        vec2<f32>(-1.0, 0.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0),
    );
    let c = corners[vi % 6u];
    var out: OtherOut;
    let feet = in.feet.xyz;
    let h = in.feet.w;
    var world: vec3<f32>;
    if (vi < 6u && abs(in.extra.w) > 0.5) {
        // Pilots use the contact quad for a depth-tested canopy and
        // suspension lines. Roll around the harness as on the full mesh.
        let line = normalize(frame.camera_pos.xyz - feet + vec3<f32>(0.0, 0.0, 1e-4));
        let side = normalize(vec3<f32>(line.z + 1e-5, 0.0, -line.x));
        let up = cross(line, side);
        let bank = in.extra.z * dot(side, vec3<f32>(-cos(in.extra.x), 0.0, sin(in.extra.x)));
        let span = side * cos(bank) + up * sin(bank);
        let lift = up * cos(bank) - side * sin(bank);
        let uv = vec2<f32>(5.4 * c.x, 7.6 * c.y);
        world = feet + vec3<f32>(0.0, 1.4, 0.0) + span * uv.x + lift * uv.y;
        out.uv = uv;
        out.blob = -1.0;
    } else if (vi < 6u) {
        // Blob: an ellipse 0.9 × 0.6 m along the heading, just above ground.
        let f = vec3<f32>(sin(in.extra.x), 0.0, cos(in.extra.x));
        let r = vec3<f32>(f.z, 0.0, -f.x);
        let v = c.y * 2.0 - 1.0;
        world = feet + r * (c.x * 0.32) + f * (v * 0.48) + vec3<f32>(0.0, 0.04, 0.0);
        out.uv = vec2<f32>(c.x, v);
        out.blob = 1.0;
    } else {
        let to_cam = frame.camera_pos.xyz - feet;
        let side = normalize(vec3<f32>(to_cam.z, 0.0, -to_cam.x) + vec3<f32>(1e-4, 0.0, 0.0));
        let half_w = h * 0.24;
        world = feet + side * (c.x * half_w) + vec3<f32>(0.0, c.y * h, 0.0);
        out.uv = vec2<f32>(c.x * half_w, c.y * h);
        out.blob = 0.0;
    }
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.world = world;
    out.colour = in.colour;
    out.extra = in.extra;
    return out;
}

// Distance to a segment.
fn other_seg(p: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> f32 {
    let pa = p - a;
    let ba = b - a;
    let t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * t);
}

@fragment
fn fs_other(in: OtherOut) -> @location(0) vec4<f32> {
    let alpha = in.colour.w;
    if (in.blob > 0.5) {
        let r2 = dot(in.uv, in.uv);
        let a = alpha * 0.45 * clamp(1.0 - r2, 0.0, 1.0);
        if (r2 > 1.0 || other_bayer(in.clip.xy) >= a) {
            discard;
        }
        return vec4<f32>(0.02, 0.03, 0.05, 1.0);
    }
    if (other_bayer(in.clip.xy) >= alpha) {
        discard;
    }
    let p = in.uv;
    var colour = in.colour.rgb;
    if (in.blob < -0.5) {
        let reserve = in.extra.w < 0.0;
        let width = select(5.3, 3.7, reserve);
        let x = abs(p.x) / width;
        let height = 0.6 + 6.4 * (abs(in.extra.w) - 1.0);
        let arc = select(1.5 * x*x + 0.8 * x*x*x*x, 2.8 * x*x, reserve);
        let top = height - arc;
        let depth = select(0.87 - 0.48 * x*x, 2.9 - arc, reserve);
        if (x <= 1.0 && p.y <= top && p.y >= top - depth) {
            let edge = x > 0.88;
            let stripe = select(x > 0.81 && !edge, fract(x * 4.0) > 0.5, reserve);
            colour = select(vec3<f32>(1.0, 0.17, 0.02), vec3<f32>(0.01, 0.09, 0.15), edge);
            if (stripe) { colour = vec3<f32>(1.0, 0.91, 0.69); }
        } else {
            let start = vec2<f32>(0.14, 0.0);
            let end = vec2<f32>(width * 0.92, height - 2.1);
            let cord = other_seg(vec2<f32>(abs(p.x), p.y), start, end);
            if (cord > 0.04 || height < 2.1) { discard; }
            colour = vec3<f32>(0.03, 0.09, 0.12);
        }
    } else {
        // Silhouette in metres (a 1.75 m figure).
        let stride = select(0.04, 0.16, in.extra.z > 0.5 && abs(in.extra.w) < 0.5);
        let head = length(p - vec2<f32>(0.0, 1.62)) - 0.11;
        let torso = other_seg(p, vec2<f32>(0.0, 1.0), vec2<f32>(0.0, 1.42)) - 0.15;
        let leg_l = other_seg(p, vec2<f32>(-0.06, 0.95), vec2<f32>(-stride, 0.04)) - 0.065;
        let leg_r = other_seg(p, vec2<f32>(0.06, 0.95), vec2<f32>(stride, 0.04)) - 0.065;
        let arm_l = other_seg(p, vec2<f32>(-0.17, 1.38), vec2<f32>(-0.2 - stride * 0.5, 0.98)) - 0.05;
        let arm_r = other_seg(p, vec2<f32>(0.17, 1.38), vec2<f32>(0.2 + stride * 0.5, 0.98)) - 0.05;
        let legs = min(leg_l, leg_r);
        let body = min(min(torso, min(arm_l, arm_r)), min(head, legs));
        if (body > 0.0) {
            discard;
        }
        if (head <= 0.0) {
            colour = vec3<f32>(0.55, 0.36, 0.26);
        } else if (legs <= 0.0 && torso > 0.0) {
            colour = vec3<f32>(0.035, 0.04, 0.05);
        }
    }
    let luma = dot(colour, vec3<f32>(0.2126, 0.7152, 0.0722));
    colour = mix(colour, vec3<f32>(luma), clamp(in.extra.y, 0.0, 1.0));
    let sun = normalize(frame.sun_dir.xyz);
    let view_dir = normalize(frame.camera_pos.xyz - in.world);
    let facing = clamp(dot(normalize(vec3<f32>(view_dir.x, 0.0, view_dir.z)), vec3<f32>(sun.x, 0.0, sun.z)), -1.0, 1.0);
    let direct = max(sun.y, 0.0) * 0.4 + (facing * 0.5 + 0.5) * 0.6;
    var lit = colour * (frame.ambient.rgb + frame.sun_light.rgb * direct);
    lit = through_valley(mix(lit, haze_color(-view_dir), fog_amount(in.world)),in.world);
    return vec4<f32>(lit, 1.0);
}
