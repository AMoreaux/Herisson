struct MapView {
    projection: mat4x4<f32>,
    grid: vec4<f32>,
}
@group(0) @binding(0) var<uniform> camera: MapView;
@group(0) @binding(1) var explored: texture_2d<f32>;

struct Vertex {
    @builtin(position) clip: vec4<f32>,
    @location(0) cell: vec2<f32>,
    @location(1) altitude: f32,
}

@vertex fn vertex(@location(0) world: vec3<f32>) -> Vertex {
    return Vertex(camera.projection * vec4<f32>(world, 1.),
                  (world.xz - camera.grid.xy) / camera.grid.z, world.y);
}

// Fixed in world space so the cloud banks follow the valleys while panning.
fn hash(p: vec2<f32>) -> f32 {
    var v = fract(p.xyx * vec3<f32>(0.1031, 0.1030, 0.0973));
    v += dot(v, v.yzx + 33.33);
    return fract((v.x + v.y) * v.z);
}

fn noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let u = smoothstep(vec2<f32>(0.), vec2<f32>(1.), fract(p));
    return mix(mix(hash(i), hash(i + vec2<f32>(1.,0.)), u.x),
               mix(hash(i + vec2<f32>(0.,1.)), hash(i + 1.), u.x), u.y);
}

fn coverage(p: vec2<i32>) -> f32 {
    let last = vec2<i32>(textureDimensions(explored)) - 1;
    let q = clamp(p, vec2<i32>(0), last);
    return select(0., textureLoad(explored, q, 0).r, all(p == q));
}

@fragment fn fragment(in: Vertex) -> @location(0) vec4<f32> {
    let p = in.cell;
    let i = vec2<i32>(floor(p));
    let local = fract(p);
    let near = i + vec2<i32>(sign(local - 0.5));
    let distance = min(local, 1. - local);
    // Distance to the nearest unknown rectangle, including diagonal
    // neighbours. Bound the feather to half a cell to keep seams continuous.
    let cells = vec4<f32>(coverage(i), coverage(vec2<i32>(near.x, i.y)),
                          coverage(vec2<i32>(i.x, near.y)), coverage(near));
    let known = step(vec4<f32>(0.25), cells);
    let edges = distance + known.yz;
    let margin = known.x * min(length(distance) + known.w, min(edges.x, edges.y));

    // Fade facet shading at close range. Unknown cells stay opaque at every zoom.
    let footprint = max(length(dpdx(p)), length(dpdy(p))) * camera.grid.z;
    let slope = vec2<f32>(dpdx(in.altitude), dpdy(in.altitude));
    let relief = dot(normalize(vec3<f32>(slope, 0.65)), vec3<f32>(0.12,0.16,0.))
        * smoothstep(0.45, 2.5, footprint);
    // Soften the blue veil between seen (128/255) and walked (255/255)
    // terrain using the same four samples. Unknown cells stay opaque.
    let walked = step(vec4<f32>(0.75), cells);
    let blend = 0.5 * (1. - smoothstep(vec2<f32>(0.), vec2<f32>(0.24), distance));
    let rows = mix(walked.xz, walked.yw, blend.x);
    let veil = 0.18 * (1. - mix(rows.x, rows.y, blend.y));
    let sky = vec3<f32>(0.66,0.79,0.88);
    if margin >= 0.42 {
        if veil == 0. { discard; }
        return vec4<f32>(sky, veil);
    }

    let bank = noise(p * 0.68);
    let billow = noise(p * 2.1 + bank);
    let detail = noise(p * 5.3 + billow);
    let density = 0.48 * bank + 0.32 * billow + 0.15 * detail + 0.05 * noise(p * 14.);
    let shade = smoothstep(0.18, 0.82, density);
    let mist = mix(vec3<f32>(0.055,0.13,0.23), vec3<f32>(0.32,0.51,0.68), shade);
    let cloud = mix(mist + relief, sky, smoothstep(0.,0.22,margin));
    let feather = 0.14 + 0.16 * billow + 0.12 * detail;
    return vec4<f32>(cloud, mix(1., veil, smoothstep(0., feather, margin)));
}
