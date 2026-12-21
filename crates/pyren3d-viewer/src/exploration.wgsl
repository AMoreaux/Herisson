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

@fragment fn fragment(in: Vertex) -> @location(0) vec4<f32> {
    let cell = in.cell;
    if all(cell >= vec2<f32>(0.)) && all(cell < vec2<f32>(textureDimensions(explored))) {
        if textureLoad(explored, vec2<i32>(cell), 0).r > 0.5 { discard; }
    }
    let fade = clamp(in.clip.y * 0.0007, 0., 1.);
    return vec4<f32>(mix(vec3<f32>(0.021,0.054,0.087), vec3<f32>(0.007,0.019,0.034), fade),1.);
}
