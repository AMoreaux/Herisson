struct MapView {
    projection: mat4x4<f32>,
    grid: vec4<f32>,
}
@group(0) @binding(0) var<uniform> camera: MapView;
@group(0) @binding(1) var explored: texture_2d<f32>;

struct Vertex {
    @builtin(position) clip: vec4<f32>,
    @location(0) cell: vec2<f32>,
}

@vertex fn vertex(@location(0) world: vec3<f32>) -> Vertex {
    return Vertex(camera.projection * vec4<f32>(world, 1.),
                  (world.xz - camera.grid.xy) / camera.grid.z);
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

fn known(p: vec2<i32>) -> f32 {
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
    // Distance to the nearest unvisited rectangle, including diagonal
    // neighbours. Bound the feather to half a cell to keep seams continuous.
    let eastWest = distance.x + known(vec2<i32>(near.x, i.y));
    let northSouth = distance.y + known(vec2<i32>(i.x, near.y));
    let diagonal = length(distance) + known(near);
    let margin = known(i) * min(diagonal, min(eastWest, northSouth));
    if margin >= 0.42 { discard; }

    let bank = noise(p * 0.68);
    let billow = noise(p * 2.1 + bank);
    let detail = noise(p * 5.3 + billow);
    let density = 0.48 * bank + 0.32 * billow + 0.15 * detail + 0.05 * noise(p * 14.);
    let shade = smoothstep(0.18, 0.82, density);
    let cloud = mix(vec3<f32>(0.22,0.35,0.51), vec3<f32>(0.95,0.97,1.), shade);
    let feather = 0.14 + 0.16 * billow + 0.12 * detail;
    return vec4<f32>(cloud, 1. - smoothstep(0., feather, margin));
}
