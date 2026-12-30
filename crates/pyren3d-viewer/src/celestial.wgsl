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
    return (1.-0.74*lunar_power())*glow*veil*grain*darkness*smoothstep(0.,0.23,dir.y)*(1.-smoothstep(0.65,0.99,frame.atmosphere.x));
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
    if distance(dir,frame.moon.xyz) < lunar_radius() { return out; }
    var trans = smoothstep(0.,0.19,dir.y)*(1.-smoothstep(0.58,0.99,frame.atmosphere.x));
    if frame.atmosphere.x > 0. {
        let field = cloud_bank(frame.camera_pos.xyz,dir);
        trans *= 1.-cloud_mask(field,dir.y).opacity;
    }
    trans *= 1.-valley_cloud(frame.camera_pos.xyz+dir*30000.).a;
    trans *= 1.-lunar_power()*(0.2+0.58*faint);
    let quad = array<vec2<f32>,6>(vec2<f32>(-1.,-1.),vec2<f32>(1.,-1.),vec2<f32>(1.,1.),
                                  vec2<f32>(-1.,-1.),vec2<f32>(1.,1.),vec2<f32>(-1.,1.));
    out.uv = quad[i];
    // Keep even the faint cores wide enough to cross pixel boundaries
    // smoothly when the camera turns on a single-density display.
    let radius = (3.0 + 2.3*(1.-faint))*clamp(frame.params.w,1.,2.);
    let offset = out.uv*2.*radius/frame.params.yz;
    out.clip = vec4<f32>(clip.xy+offset*clip.w,0.998*clip.w,clip.w);
    let tint = mix(vec3<f32>(0.66,0.82,1.),vec3<f32>(1.,0.76,0.52),smoothstep(-0.18,1.65,data.w));
    out.color = tint*dark*trans*3.1*exp2(-0.57*data.z);
    return out;
}

@fragment
fn fs_star(in: StarOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.uv,in.uv);
    let profile = exp(-18.*r2)+0.086*exp(-4.8*r2);
    return vec4<f32>(in.color*profile,0.);
}

// Keep the true upper-limb crossing at the horizon, then give phases
// enough pixels to read at the viewer's wide field of view.
fn lunar_radius() -> f32 {
    return frame.moon.w*mix(1.,3.6,smoothstep(0.,0.07,frame.moon.y));
}

// A narrow crescent contributes very little light to the landscape.
fn lunar_power() -> f32 {
    let fraction = frame.moon_light.w;
    return fraction*fraction*fraction*smoothstep(0.,0.22,frame.moon.y)
        *(1.-smoothstep(-0.15,-0.035,frame.sun_dir.y))
        *(1.-smoothstep(0.1,0.98,frame.atmosphere.x));
}

fn lunar_sky(sky: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
    let m = frame.moon.xyz;
    let r = lunar_radius();
    let delta = dir-m;
    let d = length(delta);
    if m.y < -r || dir.y < 0. || d > 0.32 || r <= 0. { return sky; }
    let fraction = frame.moon_light.w;
    let rise = smoothstep(-r,r,m.y);
    let tint = mix(vec3<f32>(1.,0.58,0.28),vec3<f32>(0.87,0.93,1.),smoothstep(0.,0.24,m.y));
    let glow = 0.24*exp(-42.*d)+0.031*exp(-12.*d)*(1.-smoothstep(0.2,0.32,d));
    let background = sky+tint*glow*rise*fraction*fraction*night();
    // Recover the visible lunar hemisphere. The terminator follows the
    // real Sun even when it lies below the local horizon.
    let edge = min(0.65,0.85/(frame.params.z*r));
    let p = (delta-m*dot(delta,m))/r;
    let rr = dot(p,p);
    if rr > 3. { return background; }
    let face = sqrt(max(0.,1.-rr));
    let normal = p-m*face;
    let cosine = dot(normal,frame.moon_light.xyz);
    let lit = smoothstep(-edge,edge,cosine);
    let maria = 0.86+0.24*noise_d(normal*4.).x+0.12*noise_d(normal*11.).x;
    let surface = tint*maria*(0.69+0.53*max(0.,cosine));
    let earthshine = mix(sky,vec3<f32>(0.021,0.029,0.052),0.8*night());
    let disc = mix(earthshine,surface,lit);
    return mix(background,disc,(1.-smoothstep(1.-edge,1.+edge,d/r))*smoothstep(0.,0.035,fraction));
}

fn moonlight(world: vec3<f32>, n: vec3<f32>, snow: f32) -> vec3<f32> {
    let power = lunar_power();
    let m = frame.moon.xyz;
    let beam = power*max(0.,dot(n,m));
    if beam < 0.0001 { return vec3<f32>(0.); }
    let visibility = ridge_visibility(world,n,m);
    return vec3<f32>(0.69,0.83,1.)*beam*visibility*mix(0.038,0.48,snow);
}

// A short, tapered wake in angular coordinates. Draw before cloud, fog
// and terrain. A zero animation clock denotes reduced motion.
fn meteor_streak(dir: vec3<f32>) -> vec3<f32> {
    let head = frame.meteor_head;
    let path = frame.meteor_path;
    if head.w <= 0. || frame.cover.w == 0. || frame.cloud_sheet.w < 0.5 ||
       frame.sun_dir.y >= -0.07 || dir.y <= 0. || frame.atmosphere.x >= 0.98 ||
       dot(dir,head.xyz) < 0.97 { return vec3<f32>(0.); }
    let back = -dot(dir,path.xyz);
    let along = clamp(back,0.,path.w);
    let fade = 1.-along/max(0.0001,path.w);
    let side = dot(dir,cross(head.xyz,path.xyz));
    let width = max(0.00068,0.83/frame.params.z);
    let d = length(vec2<f32>(side,back-along))/width;
    let core = exp(-d*d*1.6)*fade*fade;
    let glow = exp(-d*d*0.095)*fade*0.085;
    let tip = exp(-0.3*dot(dir-head.xyz,dir-head.xyz)/(width*width));
    let visibility = (1.-smoothstep(-0.24,-0.07,frame.sun_dir.y))*smoothstep(0.,0.22,dir.y)
        *(1.-0.65*lunar_power())*(1.-smoothstep(0.56,0.98,frame.atmosphere.x));
    return (vec3<f32>(0.56,0.81,1.)*(core+glow)+vec3<f32>(1.,0.95,0.83)*tip)*head.w*visibility;
}

// Piecewise linear displacement gives the channel sharp, irregular elbows.
fn bolt_noise(seed: f32, t: f32) -> f32 {
    let a = vec3<f32>(floor(t),seed,0.63);
    return mix(hash33(a).x,hash33(a+vec3<f32>(1.,0.,0.)).x,fract(t));
}

// Horizon-local discharge behind the ridges. Keep its forks fixed for
// the entire pulse, even if the player turns or speeds up the scene.
fn lightning(dir: vec3<f32>) -> vec3<f32> {
    let strike = frame.strike;
    if strike.w <= 0. || dir.y < 0. || dot(dir.xz,strike.xy)<0.55 {
        return vec3<f32>(0.);
    }
    let seed = strike.z;
    let x = dot(dir.xz,vec2<f32>(strike.y,-strike.x));
    let y = dir.y;
    let height = 0.39+0.07*sin(seed*4.3);
    let p = vec2<f32>(x,y-height);
    let folds = ridge_noise(p*10.+seed) + 0.44*ridge_noise(p*28.) + 0.17*ridge_noise(p*61.);
    let glow = exp(-dot(p*p,vec2<f32>(9.,19.)))*max(0.,0.43+0.39*folds);
    let t = height-y;
    let bend = 0.043*bolt_noise(seed,t*14.)+0.014*bolt_noise(seed+8.,t*52.)
        +0.005*bolt_noise(seed+2.,t*152.);
    let axis = x - bend - 0.21*t;
    let fork = max(0.,t-0.058);
    let branch = axis+fork*(0.62+0.14*bolt_noise(seed+3.,fork*55.));
    let spur = max(0.,t-0.126);
    let twig = axis-spur*(0.94+0.28*bolt_noise(seed+9.,spur*64.));
    let width = max(0.0009,0.91/frame.params.z);
    let bolt = exp(-abs(axis)/width)
        + 0.52*exp(-abs(branch)/width)*smoothstep(0.,0.012,fork)*(1.-smoothstep(0.07,0.15,fork))
        + 0.37*exp(-abs(twig)/width)*smoothstep(0.,0.009,spur)*(1.-smoothstep(0.04,0.11,spur));
    let channel = (3.4*bolt+0.32*exp(-abs(axis)*62.))*(1.-smoothstep(height-0.045,height+0.03,y));
    return vec3<f32>(0.62,0.71,1.)*strike.w*(glow+channel)*smoothstep(0.,0.04,y);
}
