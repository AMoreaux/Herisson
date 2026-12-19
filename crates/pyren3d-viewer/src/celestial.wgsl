// North galactic pole and galactic centre in J2000 equatorial coordinates.
// The dust lanes are painted in equatorial space so they turn with the stars.
fn milky_way(dir: vec3<f32>) -> vec3<f32> {
    let darkness = 1.0-smoothstep(-0.29,-0.10,frame.sun_dir.y);
    if darkness <= 0.0 || dir.y <= 0.0 || frame.atmosphere.x >= 0.99 {
        return vec3<f32>(0.);
    }
    let eq = (transpose(frame.sky_rotation)*vec4<f32>(dir,0.)).xyz;
    let latitude = dot(eq,vec3<f32>(-0.867666,-0.198076,0.455984));
    if abs(latitude) > 0.55 { return vec3<f32>(0.); }
    let core = max(0.,dot(eq,vec3<f32>(-0.054876,-0.873437,-0.483835)));
    let folds = noise_d(eq*9.).x + 0.55*noise_d(eq*29.).x;
    let dust = noise_d(eq*86.).x + 0.5*noise_d(eq*210.).x;
    let b = latitude + folds*0.055;
    let lane = exp(-920.*b*b) * smoothstep(-0.46,0.18,folds+0.35*dust);
    let veil = (0.32*exp(-20.*b*b)+0.68*exp(-88.*b*b))*(1.-0.85*lane);
    let grain = max(0.,1.+1.45*folds+0.68*dust);
    let glow = vec3<f32>(0.022,0.033,0.062)+vec3<f32>(0.11,0.073,0.042)*pow(core,12.);
    return glow*veil*grain*darkness*smoothstep(0.,0.23,dir.y)*(1.-smoothstep(0.65,0.99,frame.atmosphere.x));
}

struct StarOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec3<f32>,
}

// One screen-aligned quad per catalogue entry. Project a direction (w=0)
// to remove camera translation. The terrain is drawn over this pass.
@vertex
fn vs_star(@location(0) data: vec4<f32>, @builtin(vertex_index) i: u32) -> StarOut {
    var out: StarOut;
    out.clip = vec4<f32>(2.,2.,2.,1.);
    let eq = vec3<f32>(cos(data.x)*cos(data.y),sin(data.x)*cos(data.y),sin(data.y));
    let dir = (frame.sky_rotation*vec4<f32>(eq,0.)).xyz;
    let clip = frame.view_proj*vec4<f32>(dir,0.);
    let faint = smoothstep(0.,6.5,data.z);
    let dark = 1.-smoothstep(-0.15-0.14*faint,-0.035-0.13*faint,frame.sun_dir.y);
    if dark <= 0. || dir.y <= 0. || clip.w <= 0. || any(abs(clip.xy)>vec2<f32>(clip.w*1.1)) { return out; }
    var trans = smoothstep(0.,0.24,dir.y)*(1.-smoothstep(0.58,0.99,frame.atmosphere.x));
    if frame.atmosphere.x > 0. {
        trans *= 1.-smoothstep(-0.09,0.09,cloud_bank(frame.camera_pos.xyz,dir));
    }
    trans *= 1.-valley_cloud(frame.camera_pos.xyz+dir*30000.).a;
    let quad = array<vec2<f32>,6>(vec2<f32>(-1.,-1.),vec2<f32>(1.,-1.),vec2<f32>(1.,1.),
                                  vec2<f32>(-1.,-1.),vec2<f32>(1.,1.),vec2<f32>(-1.,1.));
    out.uv = quad[i];
    let radius = (2.1 + 3.2*(1.-faint))*clamp(frame.params.w,1.,2.);
    let offset = out.uv*2.*radius/frame.params.yz;
    out.clip = vec4<f32>(clip.xy+offset*clip.w,0.998*clip.w,clip.w);
    let tint = mix(vec3<f32>(0.59,0.76,1.),vec3<f32>(1.,0.65,0.37),smoothstep(-0.18,1.65,data.w));
    out.color = tint*dark*trans*1.65*exp2(-0.64*data.z);
    return out;
}

@fragment
fn fs_star(in: StarOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.uv,in.uv);
    let profile = exp(-18.*r2)+0.086*exp(-4.8*r2);
    return vec4<f32>(in.color*profile,0.);
}
