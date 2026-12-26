// The water sheet follows an arc from the upstream lip to the downstream
// bed. The terrain depth buffer clips the sheet on irregular rock faces.
struct FallOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) spray: f32,
    @location(3) fade: f32,
}

@vertex
fn vs_fall(@builtin(vertex_index) vertex:u32, @location(0) lip:vec4<f32>, @location(1) toe:vec4<f32>) -> FallOut {
    var corners = array<vec2<f32>,6>(vec2<f32>(-1,0),vec2<f32>(1,0),vec2<f32>(1,1),
                                      vec2<f32>(-1,0),vec2<f32>(1,1),vec2<f32>(-1,1));
    let corner = corners[vertex%6u];
    let section = f32(vertex/6u);
    let downstream = normalize(toe.xz-lip.xz);
    let across = vec3<f32>(downstream.y,0.,-downstream.x);
    let width = lip.w;
    let t = frame.cover.w;
    var out:FallOut;
    var pos:vec3<f32>;
    if section<12.0 {
        let u = (section+corner.y)/12.;
        let fall = lip.y-toe.y;
        let progress = mix(u,u*u,clamp(fall*0.095,0.12,0.92));
        pos = mix(lip.xyz,toe.xyz,u);
        pos.y = mix(lip.y,toe.y,progress)+0.13;
        pos += across*(width*corner.x*(0.38+0.44*u+0.065*sin(20.*u-5.*t)));
        out.uv = vec2<f32>(corner.x,u);
        out.spray = 0.;
    } else {
        // Small overlapping, independently drifting fans of spray at impact.
        let seed = hash33(vec3<f32>(toe.xz,section));
        let age = fract(t*(0.56+0.16*seed.x)+section*0.38197);
        let forward = normalize(frame.camera_pos.xyz-toe.xyz+vec3<f32>(0.001));
        let side = normalize(vec3<f32>(forward.z,0.,-forward.x)+vec3<f32>(0.0001,0.,0.));
        let up = cross(forward,side);
        let radius = min(width,3.8)*(0.38+0.66*age);
        pos = toe.xyz + across*seed.y*width*0.45 + vec3<f32>(0.,0.15+1.4*age,0.);
        pos += vec3<f32>(downstream.x,0.,downstream.y)*age + vec3<f32>(frame.wind.x,0.,frame.wind.y)*age*0.07;
        out.uv = vec2<f32>(corner.x,2.*corner.y-1.);
        pos += radius*(side*out.uv.x+up*out.uv.y);
        out.spray = 0.001+sin(age*3.141593);
    }
    out.world=pos;
    out.clip=frame.view_proj*vec4<f32>(pos,1.);
    out.fade=1.-smoothstep(380.,700.,toe.w);
    return out;
}

@fragment
fn fs_fall(in:FallOut)->@location(0) vec4<f32> {
    let uv=in.uv;
    let t=frame.cover.w;
    var alpha:f32;
    var whiteness:f32;
    if in.spray>0. {
        let cloud = ridge_noise(in.world.xz*1.6+vec2<f32>(0.,-t));
        alpha = (1.-smoothstep(0.05,1.,length(uv)))*in.spray*(0.49+0.22*cloud);
        whiteness=1.;
    } else {
        let streaks = ridge_noise(uv*vec2<f32>(9.,3.4)-vec2<f32>(0.,3.6*t));
        let spray = ridge_noise(uv*vec2<f32>(24.,8.)-vec2<f32>(0.,8.*t));
        alpha = (1.-smoothstep(0.62,1.,abs(uv.x)+0.13*streaks))*(0.84+0.14*spray);
        // Broken silver threads widen into foam where the sheet lands.
        let thread = 1.-smoothstep(0.025,0.19,abs(streaks+0.19*spray));
        let impact = smoothstep(0.62,1.,uv.y+0.12*spray);
        whiteness=clamp(0.28+0.38*streaks+0.22*spray+0.42*thread+0.63*impact,0.,1.);
    }
    if !cretes() {
        let filaments = ridge_noise(uv*vec2<f32>(53.,11.)-vec2<f32>(0.,t*12.));
        let beam = pow(max(0.,dot(normalize(in.world-frame.camera_pos.xyz),frame.sun_dir.xyz)),6.);
        whiteness = clamp(whiteness+filaments*0.19+beam*0.15,0.,1.);
        alpha *= 0.87+0.13*filaments;
    }
    let pixel = fwidth(uv);
    if frame.photo_gain.w>0. {
        let beads=ridge_noise(uv*vec2<f32>(61.,37.)-vec2<f32>(0.,11.*t));
        if in.spray>0. {
            // Thin, windborne droplets catch low backlight. Keep the edge
            // inside the existing radial envelope of each spray particle.
            let backlight = max(0.,dot(normalize(in.world-frame.camera_pos.xyz),frame.sun_dir.xyz));
            alpha *= (0.76+0.42*backlight*backlight)*(1.+0.19*beads);
        } else {
            let spray=smoothstep(0.65,1.,uv.y+0.16*beads);
            // A falling streak takes less time to cross the lower sheet.
            let travel=sqrt(0.04+uv.y);
            let veil=ridge_noise(vec2<f32>(uv.x*16.,travel*6.-t*4.5));
            let thin=1.-smoothstep(0.02,0.07,pixel.x);
            whiteness=mix(whiteness,1.,spray*0.75);
            alpha *= 1.+thin*(0.21*veil+0.18*spray*max(0.,beads));
        }
        alpha=clamp(alpha,0.,1.);
    }
    let froth = mix(vec3<f32>(0.018,0.32,0.43),vec3<f32>(0.90,0.98,1.),whiteness);
    let light = select(frame.ambient.rgb+0.62*frame.sun_light.rgb, vec3<f32>(1.), cretes());
    let color = select(froth*light,ridge_tone(froth),cretes());
    let haze = ridge_sky(normalize(in.world-frame.camera_pos.xyz));
    return vec4<f32>(through_valley(mix(color,haze,fog_amount(in.world)),in.world),alpha*in.fade);
}
