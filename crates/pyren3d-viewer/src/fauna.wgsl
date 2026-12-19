// Per-instance tapered volumes, lit in the same pass as terrain and runners.
struct FaunaOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) dye: vec4<f32>,
    @location(3) local: vec3<f32>,
}

@vertex
fn vs_fauna(@location(0) center: vec4<f32>, @location(1) a: vec4<f32>,
    @location(2) b: vec4<f32>, @location(3) c: vec4<f32>,
    @location(4) p: vec3<f32>) -> FaunaOut {
    var out: FaunaOut;
    let taper = min(center.w, 0.9);
    let scale = 1.0 - taper*p.z;
    let pos = center.xyz + scale * (a.xyz*p.x + b.xyz*p.y) + c.xyz*p.z;
    let nz = p.z + taper*(1.0-2.0*p.z*p.z);
    out.normal = normalize(a.xyz*p.x/dot(a.xyz,a.xyz)+b.xyz*p.y/dot(b.xyz,b.xyz)+c.xyz*nz/dot(c.xyz,c.xyz));
    out.world = pos;
    out.local = p;
    out.dye = vec4<f32>(pow(vec3<f32>(a.w,b.w,c.w),vec3<f32>(2.2)),center.w);
    out.clip = frame.view_proj*vec4<f32>(pos,1.0);
    return out;
}

@fragment
fn fs_fauna(in: FaunaOut) -> @location(0) vec4<f32> {
    let n = normalize(in.normal);
    let view = normalize(frame.camera_pos.xyz - in.world);
    let sun = normalize(frame.sun_dir.xyz);
    let speckle = fract(52.982 * fract(dot(in.clip.xy,vec2<f32>(0.06711,0.00583))));
    if in.dye.w > 1.0 {
        if speckle > 0.57 * (1.0 - dot(in.local.xz,in.local.xz)) {discard;}
        return vec4<f32>(0.027,0.022,0.018,1.0);
    }
    if cretes() {
        let beam = frame.sun_light.rgb * ridge_visibility(in.world,n,sun);
        let tone = vec3<f32>(0.26,0.25,0.36)+0.70*beam*smoothstep(0.04,0.10,dot(n,sun));
        let fur = ridge_tone(in.dye.rgb*tone + vec3<f32>(0.012,0.012,0.028));
        return vec4<f32>(through_valley(mix(fur,ridge_sky(-view),fog_amount(in.world)),in.world),1.0);
    }
    let light = frame.ambient.rgb * (0.76 + 0.24*n.y) + frame.bounce.rgb * max(n.y,0.0)
         + frame.sun_light.rgb * (0.09+0.91*ridge_visibility(in.world,n,sun)) * max(0.0,0.23+0.77*dot(n,sun));
    let rim = pow(1.0-clamp(dot(view,n),0.0,1.0),3.0);
    let coat = in.dye.rgb * (0.95+0.1*speckle);
    let lit = (coat+rim*(0.016+0.17*coat)) * light;
    return vec4<f32>(through_valley(mix(lit,haze_color(-view),fog_amount(in.world)),in.world),1.0);
}
