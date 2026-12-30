// OpenStreetMap trails (US-19), appended to shader.wgsl (frame uniforms,
// fog, `pull_toward_camera`) after the constants written by trails_gpu.rs:
// TRAIL_CASING (linear RGBA), TRAIL_CASING_EXTRA_PX, TRAIL_HALO_PX.
//
// One instance per segment; six corners make the two triangles of a quad
// widened in screen space, like the GPX ribbons (constant pixel width, pulled
// toward the camera, depth-tested, not lit). Dashes and dots are in screen
// pixels: the path distance (metres from the start of the segment's chunk)
// times the chunk's pixels per metre (its screen chord over its world chord).

struct TrailIn {
    @builtin(vertex_index) vertex: u32,
    @location(0) a: vec3<f32>,
    @location(1) b: vec3<f32>,
    @location(2) chunk_a: vec3<f32>,
    @location(3) chunk_b: vec3<f32>,
    @location(4) d: vec2<f32>,
    // Width, dash (or dot) and gap in CSS pixels; w 0 solid, 1 dashes, 2 dots.
    @location(5) style: vec4<f32>,
    @location(6) color: vec4<f32>,
}

struct TrailOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) color: vec4<f32>,
    @location(1) world: vec3<f32>,
    // Pixels along the line and across it, each times w, then w: dividing
    // after interpolation gives values linear on screen.
    @location(2) pattern: vec3<f32>,
    // Device pixels: dash, gap, line half width, growth of the dashes (the
    // casing's dashes are 1 px longer at each end).
    @location(3) @interpolate(flat) dash: vec4<f32>,
    // 0 solid, 1 dashes, 2 dots.
    @location(4) @interpolate(flat) kind: f32,
}

fn trail_vertex(in: TrailIn, extra_px: f32, color: vec4<f32>, solid: bool) -> TrailOut {
    var ends = array<f32, 6>(0.0, 0.0, 1.0, 0.0, 1.0, 1.0);
    var sides = array<f32, 6>(-1.0, 1.0, 1.0, -1.0, 1.0, -1.0);
    let corner = in.vertex % 6u;
    let at_b = ends[corner] > 0.5;
    let side = sides[corner];

    var pa = frame.view_proj * vec4<f32>(pull_toward_camera(in.a), 1.0);
    var pb = frame.view_proj * vec4<f32>(pull_toward_camera(in.b), 1.0);
    var da = in.d.x;
    var db = in.d.y;
    // Clip to the near plane (z = 0), distances with the ends.
    if (pa.z < 0.0 && pb.z > 0.0) {
        let t = pa.z / (pa.z - pb.z) + 1.0e-4;
        pa = mix(pa, pb, t);
        da = mix(da, db, t);
    }
    if (pb.z < 0.0 && pa.z > 0.0) {
        let t = pb.z / (pb.z - pa.z) + 1.0e-4;
        pb = mix(pb, pa, t);
        db = mix(db, da, t);
    }
    let half_vp = 0.5 * frame.params.yz;
    let sa = pa.xy / pa.w * half_vp;
    let sb = pb.xy / pb.w * half_vp;
    var dir = sb - sa;
    let len = length(dir);
    if (len > 1.0e-4) {
        dir = dir / len;
    } else {
        dir = vec2<f32>(1.0, 0.0);
    }
    let normal = vec2<f32>(-dir.y, dir.x);
    let dpr = frame.params.w;
    let line_half = 0.5 * in.style.x * dpr;
    let half_w = 0.5 * (in.style.x + extra_px) * dpr;

    // Device pixels per metre of path: the chunk's chord, else the segment.
    var scale = len / max(abs(db - da), 1.0e-3);
    let ca = frame.view_proj * vec4<f32>(in.chunk_a, 1.0);
    let cb = frame.view_proj * vec4<f32>(in.chunk_b, 1.0);
    let chord_m = length(in.chunk_b - in.chunk_a);
    if (ca.z > 0.0 && cb.z > 0.0 && chord_m > 1.0) {
        scale = length(cb.xy / cb.w * half_vp - ca.xy / ca.w * half_vp) / chord_m;
    }

    let p = select(pa, pb, at_b);
    // Sideways by half the width, and outward by as much to close the joins.
    let along = select(-half_w, half_w, at_b);
    // Cover half a device pixel outside the line for fragment coverage.
    let extent = half_w + 0.5;
    let offset_px = normal * side * extent + dir * along;
    let u = select(da, db, at_b) * scale + along;

    var out: TrailOut;
    out.clip = vec4<f32>(p.xy + offset_px / half_vp * p.w, p.z, p.w);
    out.color = color;
    out.world = select(in.a, in.b, at_b);
    out.pattern = vec3<f32>(u * p.w, side * extent * p.w, p.w);
    out.dash = vec4<f32>(in.style.y * dpr, in.style.z * dpr, line_half, 0.5 * extra_px * dpr);
    out.kind = select(in.style.w, 0.0, solid && in.style.w >= 0.0);
    return out;
}

// Dark casing under every line, 1 px wider on each side (dashes included).
@vertex
fn vs_trail_casing(in: TrailIn) -> TrailOut {
    return trail_vertex(in, TRAIL_CASING_EXTRA_PX, TRAIL_CASING, false);
}

@vertex
fn vs_trail_line(in: TrailIn) -> TrailOut {
    return trail_vertex(in, 0.0, in.color, false);
}

// Soft solid halo under the open trail.
@vertex
fn vs_trail_halo(in: TrailIn) -> TrailOut {
    let extra = max(TRAIL_HALO_PX - in.style.x, 0.0);
    return trail_vertex(in, extra, vec4<f32>(in.color.rgb, 0.35), true);
}

@fragment
fn fs_trail(in: TrailOut) -> @location(0) vec4<f32> {
    let across = in.pattern.y / in.pattern.z;
    let radius = in.dash.z + in.dash.w;
    var coverage = clamp(radius+0.5-abs(across),0.,1.);
    // The GPS overlay is already scoped to Carte. Keep its casing and
    // progress colours in both styles, including near the runner.
    if in.kind < -1.5 { return vec4<f32>(in.color.rgb,in.color.a*coverage); }
    // Without a selected route, extend all painted ways past the local mask.
    // Difficulty dashes are map symbols and would break the distant dirt path.
    let network = frame.lake.w == 3.0;
    if in.kind > 0.5 && !network {
        let u = in.pattern.x / in.pattern.z;
        let dash = in.dash.x;
        let period = max(dash + in.dash.y, 1.0);
        // Signed distance along the line to the centre of the nearest dash.
        var a = u - 0.5 * dash;
        a = a - period * floor(a / period + 0.5);
        if (in.kind < 1.5) {
            coverage *= clamp(0.5*dash+in.dash.w+0.5-abs(a),0.,1.);
        } else {
            coverage = clamp(radius+0.5-length(vec2<f32>(a,across)),0.,1.);
        }
    }
    if coverage <= 0. { discard; }
    let alpha = in.color.a*coverage;
    if network || (cretes() && frame.lake.w > 1.5) {
        let dist = distance(in.world.xz,frame.swimmer.xy);
        let light = 0.44*frame.atmosphere.x + frame.sun_light.r*max(frame.sun_dir.y,0.0);
        // Let the terrain show through where the distant ribbon is buried.
        // The ribbon only has the frame textures, not the ortho sampler.
        var snow = alpine_pack(in.world.y);
        let uv = (in.world.xz-frame.cover.xy)*frame.cover.z;
        if frame.cover.z > 0. && all(uv >= vec2<f32>(0.)) && all(uv < vec2<f32>(1.)) {
            let cell = vec2<i32>(uv * vec2<f32>(textureDimensions(land_cover,0)));
            snow = max(snow,textureLoad(land_cover,cell,0).a);
        }
        var earth = ridge_path(light);
        var opacity = alpha*(1.-0.90*snow);
        if network && !cretes() {
            // No map casing on the hillside. Leave rock visible between the bends.
            if in.dash.w > 0. { discard; }
            let wear = ridge_noise(in.world.xz * 0.21);
            earth = trail_soil(light, wear);
            opacity *= 0.52 + 0.16 * wear;
        }
        let ink = mix(ridge_haze(earth,dist),vec3<f32>(0.),snow);
        if in.kind < 0.0 || network {
            let fade = smoothstep(56.0,85.0,dist);
            let visible = (1.-valley_cloud(in.world).a)*(1.0-fog_amount(in.world))*(1.0-smoothstep(200.0,TRAIL_FADE_END_M,dist));
            return vec4<f32>(ink, opacity*fade*visible);
        }
        return vec4<f32>(ink,opacity*0.08*smoothstep(5.0,15.0,dist)*(1.0-smoothstep(80.0,250.0,dist)));
    }
    // A share of the terrain's height fog, like the GPX ribbons.
    let fog = fog_amount(in.world) * 0.55;
    let haze = haze_color(normalize(in.world - frame.camera_pos.xyz));
    return vec4<f32>(mix(in.color.rgb, haze, fog), alpha);
}
