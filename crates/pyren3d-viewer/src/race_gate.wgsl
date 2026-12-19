@group(1) @binding(0) var gate_print: texture_2d<f32>;
@group(1) @binding(1) var gate_sampler: sampler;

struct GateOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) dye: vec3<f32>,
    @location(3) focus: vec3<f32>,
    @location(4) uv: vec2<f32>,
}

@vertex
fn vs_arch(@location(0) pos: vec3<f32>, @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>, @location(3) focus: vec3<f32>) -> GateOut {
    var out: GateOut;
    out.world = pos;
    out.normal = normal;
    out.focus = focus;
    out.dye = vec3<f32>(1.);
    out.uv = uv * vec2<f32>(0.5, 1.);
    out.clip = frame.view_proj * vec4<f32>(pos, 1.);
    return out;
}

@vertex
fn vs_gate(@builtin(vertex_index) vertex: u32,
    @location(0) center: vec3<f32>, @location(1) x: vec3<f32>,
    @location(2) y: vec3<f32>, @location(3) z: vec3<f32>,
    @location(4) tint: vec4<f32>, @location(5) shoulder: vec3<f32>,
    @location(6) focus: vec3<f32>, @location(7) taper: f32) -> GateOut {
    let c = tint.a;
    var ring = array<vec2<f32>, 8>(
        vec2<f32>(1.,-c), vec2<f32>(1.,c), vec2<f32>(c,1.), vec2<f32>(-c,1.),
        vec2<f32>(-1.,c), vec2<f32>(-1.,-c), vec2<f32>(-c,-1.), vec2<f32>(c,-1.));
    let side = vertex / 12u;
    let a = ring[side];
    let b = ring[(side + 1u) % 8u];
    // Two triangles on the wall and one triangle on each cap.
    let j = vertex % 12u;
    let top = j == 2u || j == 4u || j == 5u || j >= 9u;
    let height = select(-1., 1., top);
    let at = select(a, b, j == 1u || j == 2u || j == 4u || j == 8u || j == 11u);
    let radius = select(1. - taper * height, 0., j == 6u || j == 9u);
    var world = center + y * height + radius * (x * at.x + z * at.y);
    let edge = x * (b.x - a.x) + z * (b.y - a.y);
    var n = normalize(select(cross(y - taper * (x * a.x + z * a.y), edge), y * height, j >= 6u));

    if any(shoulder != vec3<f32>(0.)) {
        // Swing the upper arm, sleeve and hand as one around a shared pivot.
        // cover.w already honours reduced motion, independently of race speed.
        let axis = normalize((focus - shoulder) * vec3<f32>(1., 0., 1.));
        let phase = dot(shoulder.xz, vec2<f32>(2.8, 3.4));
        let angle = 0.145 * sin(phase + frame.cover.w * 5.4);
        let q = vec4<f32>(axis * sin(0.5 * angle), cos(0.5 * angle));
        let arm = world - shoulder;
        world += 2. * cross(q.xyz, cross(q.xyz, arm) + q.w * arm);
        n += 2. * cross(q.xyz, cross(q.xyz, n) + q.w * n);
    }
    var out: GateOut;
    out.uv = vec2<f32>(-1.);
    out.world = world;
    out.normal = n;
    out.dye = srgb_to_linear(tint.rgb);
    out.focus = focus;
    out.clip = frame.view_proj * vec4<f32>(world, 1.);
    return out;
}

@fragment
fn fs_gate(in: GateOut) -> @location(0) vec4<f32> {
    let fabric = textureSample(gate_print, gate_sampler, in.uv).rgb;
    let arch = in.uv.x >= 0.;
    let dye = select(in.dye, fabric, arch);
    // Fade things crossing the sight line to the runner during the orbit.
    let eye = frame.camera_pos.xyz;
    let ray = in.focus - eye;
    let along = clamp(dot(in.world - eye, ray) / max(dot(ray,ray), 0.0001), 0., 1.);
    let off = distance(in.world, eye + ray * along);
    let keep = smoothstep(0.85, 1.45, off);
    let noise = fract(52.982 * fract(dot(in.clip.xy,vec2<f32>(0.06711,0.00583))));
    if noise >= keep { discard; }

    let sun = normalize(frame.sun_dir.xyz);
    let n = normalize(in.normal);
    let beam = max(dot(n, sun), 0.);
    let view = normalize(in.world - eye);
    // A broad highlight along the curved fabric keeps the bends legible
    // even when the sun is behind the ridge.
    let gloss = select(0., 0.095 * pow(max(dot(n, normalize(sun - view)), 0.), 18.)
        + 0.05 * pow(1. - abs(clamp(dot(n, view), -1., 1.)), 3.), arch);
    // Warm fill from the event lights keeps the gate legible at night.
    let fill = vec3<f32>(0.5, 0.46, 0.45) * (1. - daylight());
    if cretes() {
        let light = 0.48 + 0.21 * n.y + 0.27 * frame.atmosphere.x;
        let direct = frame.sun_light.rgb * ridge_visibility(in.world,n,sun) * smoothstep(0.02,0.15,beam);
        let color = ridge_tone(dye * (fill + light + direct * 0.75) + vec3<f32>(0.008,0.011,0.029) + vec3<f32>(gloss));
        return vec4<f32>(mix(color, ridge_sky(view), fog_amount(in.world)), 1.);
    }
    let light = frame.ambient.rgb + frame.bounce.rgb * max(n.y,0.) + fill
        + frame.sun_light.rgb * (0.18 + 0.82 * beam * sun_visibility(in.world,n,sun));
    return vec4<f32>(mix(dye * light + vec3<f32>(gloss), haze_color(view), fog_amount(in.world)), 1.);
}
