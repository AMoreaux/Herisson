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
    @location(4) p: vec3<f32>, @location(5) normal: vec3<f32>,
    @location(6) finish: vec4<f32>) -> FaunaOut {
    var out: FaunaOut;
    // Rigid camp props use the shelter axes and the same lighting as camp.
    if center.w < -10. {
        let basis = mat3x3<f32>(a.xyz,b.xyz,c.xyz);
        let dye = mix(finish.rgb, vec3<f32>(a.w,b.w,c.w), finish.a);
        out.local = p;
        out.world = center.xyz + basis*p;
        out.normal = normalize(basis*normal);
        out.dye = vec4<f32>(pow(dye,vec3<f32>(2.2)),0.);
        out.clip = frame.view_proj*vec4<f32>(out.world,1.);
        return out;
    }
    // Values above the contact-shadow tag mark camp materials.
    let taper = select(select(min(center.w,0.9),0.,center.w>3.5),center.w-17.,center.w>=16.5);
    let scale = 1.0 - taper*p.z;
    var pos = center.xyz + scale * (a.xyz*p.x + b.xyz*p.y) + c.xyz*p.z;
    // Project the shared low-poly sphere onto a box for flat flysheets
    // and sleeping mats. Their thin axis is b, with both faces visible.
    out.local = p;
    if center.w == 6. || center.w == 6.25 || center.w == 9. || center.w == 16. {
        let q = p / max(max(abs(p.x),abs(p.y)),abs(p.z));
        out.local = q;
        pos = center.xyz + a.xyz*q.x + b.xyz*q.y + c.xyz*q.z;
    }
    if center.w == 12. {
        // The shared sphere has rings around Z. Put the first two
        // rings flat on the lip, then run straight down the mug wall.
        let ring = p.xy / max(length(p.xy),0.42);
        let q = vec3<f32>(ring.x,clamp(p.z*1.35,-1.,1.),ring.y);
        out.local = q;
        pos = center.xyz + a.xyz*q.x + b.xyz*q.y + c.xyz*q.z;
    }
    // Keep poles, seams and the pegged perimeter fixed. The same wind
    // and motion clock drive the trees, clothing and fly.
    if frame.cover.w>0. && (center.w==4.25 || center.w==6.25 || (center.w>=17. && center.w<=18.)) {
        let q = out.local;
        let sheet = center.w==6.25;
        let seam = min(abs(q.x-q.z),abs(q.x+q.z));
        let dome = smoothstep(0.07,0.37,q.y)*smoothstep(0.03,0.42,seam);
        let tarp = 1.-smoothstep(0.43,0.99,max(abs(q.x),abs(q.z)));
        let gust = sin(6.*q.z+frame.cover.w*6.)+0.38*sin(11.*q.x-9.*frame.cover.w);
        let air = frame.wind.xy;
        let push = 0.045*smoothstep(0.45,12.,length(air))*select(dome,tarp,sheet)*(1.+0.41*gust);
        pos += vec3<f32>(air.x,0.44*gust,air.y)*push/max(1.,length(air));
    }
    if center.w == 3. {
        let phase = frame.cover.w*13.+p.z*4.+center.x*5.;
        pos.x += 0.027*sin(phase)*(1.+p.z);
        pos.z += 0.022*cos(phase*0.8)*(1.+p.z);
    }
    let nz = p.z + taper*(1.0-2.0*p.z*p.z);
    out.normal = normalize(a.xyz*p.x/dot(a.xyz,a.xyz)+b.xyz*p.y/dot(b.xyz,b.xyz)+c.xyz*nz/dot(c.xyz,c.xyz));
    if center.w == 12. {
        let q = out.local;
        out.normal = normalize(a.xyz*q.x + c.xyz*q.z + b.xyz*select(0.,q.y*2.,abs(p.z)>0.88));
    }
    if center.w > 14. && center.w < 15. {
        // For wind-stretched snow volumes interpolate the view ray in
        // unit-sphere space. A world-space normal would make the whole
        // plume transparent when looking straight into the wind.
        let ray = frame.camera_pos.xyz - pos;
        out.normal = vec3<f32>(dot(ray,a.xyz)/dot(a.xyz,a.xyz),
            dot(ray,b.xyz)/dot(b.xyz,b.xyz),dot(ray,c.xyz)/dot(c.xyz,c.xyz));
    }
    out.world = pos;
    out.dye = vec4<f32>(pow(vec3<f32>(a.w,b.w,c.w),vec3<f32>(2.2)),center.w);
    out.clip = frame.view_proj*vec4<f32>(pos,1.0);
    return out;
}

// Water beads are anchored to the fabric rather than the screen. The
// sheltered face collects condensation at night and in damp weather.
fn wet_fly(base:vec3<f32>,uv:vec2<f32>,inside:bool, range:f32)->vec3<f32> {
    let rain=select(0.,frame.weather.w*(2.-frame.weather.y),frame.weather.y>=1.);
    let dew=night()*(0.32+0.52*frame.atmosphere.x);
    let wet=select(rain,max(dew,0.61*rain),inside)*(1.-smoothstep(3.,9.,range));
    if wet<=0. {return base;}
    let grid=uv*vec2<f32>(54.,28.);
    let col=floor(grid.x);
    let speed=select(0.72+0.4*sin(col),0.,inside);
    let cell=vec2<f32>(grid.x,grid.y+speed*frame.cover.w);
    let seed=fract(sin(dot(floor(cell),vec2<f32>(14.78,72.11)))*471.19);
    let d=fract(cell)-vec2<f32>(0.29+0.4*seed,0.5);
    let drop=(1.-smoothstep(0.045,0.18,length(d*vec2<f32>(1.,0.72))))*smoothstep(0.5,0.8,seed);
    return base*(1.-wet*0.19)+vec3<f32>(0.46,0.68,0.79)*wet*drop;
}

@fragment
fn fs_fauna(in: FaunaOut) -> @location(0) vec4<f32> {
    if frame.photo_gain.w<0. {if in.dye.w==2. || in.dye.w==3. {discard;} return vec4<f32>(0.);}
    let n = normalize(in.normal);
    let view = normalize(frame.camera_pos.xyz - in.world);
    let sun = normalize(frame.sun_dir.xyz);
    let speckle = fract(52.982 * fract(dot(in.clip.xy,vec2<f32>(0.06711,0.00583))));
    // Screen-door transparency keeps the real depth test and the shared
    // opaque batch. Use the same mask on both sides of the fly.
    if in.dye.w >= 9. && in.dye.w <= 11. {
        let p = in.local;
        let entry = length(vec2<f32>(p.x*1.72,p.y*1.35));
        let dome = in.dye.w == 11.;
        if dome && (p.y < -0.07 || (p.z > 0. && entry < 1.)) { discard; }
        let rim = 1. - abs(dot(n,view));
        let edge = select(max(abs(p.x),abs(p.z)) > 0.965,
            rim > 0.82 || (p.z > 0. && entry < 1.055), dome);
        let solid = in.dye.w == 10. || edge;
        if !solid && speckle > 0.44 { discard; }
        let tint = in.dye.rgb * (0.62 + 0.31 * abs(n.y) + 0.26 * rim);
        return vec4<f32>(select(tint, mix(in.dye.rgb,vec3<f32>(1.),0.32),solid),1.);
    }
    // Blend only the near face. The wisps test depth without writing it.
    if in.dye.w >= 13. && in.dye.w <= 14. {
        let density = (in.dye.w - 13.) * pow(max(0.,dot(n,view)),2.);
        return vec4<f32>(in.dye.rgb * (0.9 - 0.5 * night()),density*0.36);
    }
    if in.dye.w > 14. && in.dye.w < 15. {
        // Keep the grains and the ragged edge of each curl attached to
        // the volume as it moves. Distant banners fade into the same mist.
        let q = in.local.xy * vec2<f32>(2., 4.) + in.local.z * 2.;
        let edge = pow(max(0.,dot(normalize(in.local),n)), 2.);
        let dust = clamp(0.49 + 0.51 * ridge_noise(q) + 0.16 * speckle,0.,1.);
        let glow = frame.ridge_rim.w*smoothstep(-0.2,0.8,dot(-view,sun));
        let tint = in.dye.rgb * (0.98 - 0.78 * night())*mix(vec3<f32>(0.87,0.94,1.),vec3<f32>(1.32,0.81,0.57),glow);
        let alpha = (in.dye.w - 14.) * edge * dust * (1. - fog_amount(in.world));
        return vec4<f32>(through_valley(tint,in.world),alpha * 0.78);
    }
    if in.dye.w == 12. {
        let p = in.local;
        let enamel = vec3<f32>(0.018,0.102,0.118);
        let band = abs(p.y) > 0.84 || abs(p.y + 0.56) < 0.032;
        var color = select(in.dye.rgb,enamel,band);
        if p.y > 0.98 && length(p.xz) < 0.85 {
            color = mix(vec3<f32>(0.045,0.012,0.006),vec3<f32>(0.35,0.15,0.05),smoothstep(0.68,0.85,length(p.xz)));
        }
        let light = 0.54 + 0.3*n.y + 0.52*max(0.,dot(n,sun));
        return vec4<f32>(through_valley(color*light*(1.-0.68*night())+camp_light(in.world)*0.4,in.world),1.);
    }
    if in.dye.w == 8. {
        let q = in.world.xz + in.world.y*vec2<f32>(0.31,-0.43);
        let ripple = ridge_noise(q*vec2<f32>(3.,1.4)-frame.film.x*vec2<f32>(0.78,2.1));
        let froth = smoothstep(0.65,0.96,ripple+0.12*ridge_noise(q*7.+frame.film.x));
        let reflection = mix(vec3<f32>(0.09,0.22,0.27),vec3<f32>(0.34,0.55,0.59),clamp(ripple,0.,1.));
        let water = mix(reflection,vec3<f32>(0.66,0.84,0.87),froth*0.74);
        return vec4<f32>(through_valley(water*(1.-0.73*night()),in.world),1.);
    }
    if in.dye.w >= 16.5 {
        let rim = pow(1.-clamp(dot(n,view),0.,1.),3.);
        let moon = max(0.,dot(n,normalize(vec3<f32>(-0.6,0.8,0.25))));
        let coat = in.dye.rgb * vec3<f32>(0.54,0.61,0.79)*(0.48+0.48*moon+0.24*rim);
        return vec4<f32>(through_valley(mix(coat,haze_color(-view),fog_amount(in.world)),in.world),1.);
    }
    if in.dye.w == 15. || in.dye.w == 16. {
        let moon = 0.56 + 0.31*n.y + 0.18*dot(n,view);
        let dye = in.dye.rgb * moon + 0.28*camp_light(in.world);
        return vec4<f32>(through_valley(mix(dye,haze_color(-view),fog_amount(in.world)),in.world),1.);
    }
    if in.dye.w == 7. {
        let bulb = in.dye.rgb * (1.45 + 0.45 * abs(dot(n,view)));
        return vec4<f32>(through_valley(mix(bulb,haze_color(-view),fog_amount(in.world)),in.world),1.);
    }
    if in.dye.w == 6. || in.dye.w == 6.25 {
        let uv = abs(in.local.xz);
        let edge = smoothstep(0.94,0.98,max(uv.x,uv.y));
        var canvas = in.dye.rgb * (0.44 + 0.60*max(0.,dot(n,sun)) + 0.22*n.y) * (1.-0.65*edge)*(1.-0.72*night());
        if in.dye.w==6.25 {
            canvas=wet_fly(canvas,vec2<f32>(in.local.z,-abs(in.local.x)),in.local.y<0.,distance(frame.camera_pos.xyz,in.world));
        }
        return vec4<f32>(through_valley(mix(canvas+0.48*camp_light(in.world),haze_color(-view),fog_amount(in.world)),in.world),1.);
    }
    if in.dye.w > 2.5 {
        var color = vec3<f32>(2.,0.38,0.035);
        if in.dye.w < 3.5 {
            color = mix(vec3<f32>(2.1,1.18,0.31),vec3<f32>(1.25,0.074,0.006),smoothstep(-0.65,0.92,in.local.z));
        } else if in.dye.w < 4.5 || (in.dye.w >= 17. && in.dye.w <= 18.) {
            let p = in.local;
            let sunlit = max(0.,dot(n,sun));
            let seam = min(abs(p.x-p.z),abs(p.x+p.z));
            let unzipping = in.dye.w >= 17.;
            let adventure = in.dye.w == 4.25 || unzipping;
            let entry = length(vec2<f32>(p.x*select(2.35,1.72,adventure),p.y*1.35));
            // An open fly reveals the actual bedding. Shade the inside wall.
            if adventure && p.y < -0.07 { discard; }
            if adventure && p.z > 0. && entry < 1. {
                if !unzipping { discard; }
                // A fine inner mesh parts behind the descending slider.
                let opening = in.dye.w - 17.;
                let slider = 0.56 - 0.38 * opening;
                let gap = min(0.61, opening * max(0., p.y - slider) * 1.72 + smoothstep(.7,1.,opening)*.61);
                let seam_distance = abs(p.x) - gap;
                if seam_distance < 0. { discard; }
                if seam_distance < .019 {
                    let teeth = select(0.035, 0.36, seam_distance < .007 && fract(p.y * 68.) < .54);
                    return vec4<f32>(vec3<f32>(teeth), 1.);
                }
                if speckle > 0.23 { discard; }
                return vec4<f32>(0.055, 0.065, 0.076, 1.);
            }
            let canvas = in.dye.rgb*(0.43+0.6*sunlit+0.24*n.y);
            let lantern = vec3<f32>(0.46,0.16,0.024)*(1.-0.5*abs(p.x))*(1.15-0.65*p.y);
            // Only decorative tents have a permanent glow.
            let glow = select(0.,night(),in.dye.w == 4.);
            color = mix(canvas,lantern+0.26*in.dye.rgb,glow);
            if adventure {
                color *= (1.-0.72*night())*select(0.15,1.,dot(view,n)>=0.);
            }
            if p.z>0. && entry<1. {
                color = mix(vec3<f32>(0.038,0.027,0.03),vec3<f32>(1.,0.48,0.095),glow*smoothstep(0.01,0.12,abs(p.x)));
            }
            if seam<0.043 || p.y<0.13 || (p.z>0. && abs(entry-1.)<0.065) {color *= 0.16;}
            if !cretes() {
                let fold = sin(p.y*59.+p.x*8.+ridge_noise(p.xz*7.)*4.);
                let weave = ridge_noise(p.xy*128.+p.z*38.);
                color *= 0.95+0.10*weave+0.08*fold*(1.-abs(p.y));
                color += frame.sun_light.rgb*0.048*pow(1.-abs(clamp(dot(n,view),-1.,1.)),4.);
            }
            if adventure {
                color=wet_fly(color,vec2<f32>(p.x+p.z*0.43,p.y),dot(n,view)<0.,distance(frame.camera_pos.xyz,in.world));
            }
            color += camp_light(in.world)*0.46;
        }
        return vec4<f32>(through_valley(mix(color,haze_color(-view),fog_amount(in.world)),in.world),1.);
    }
    if in.dye.w > 1.0 {
        if speckle > 0.57 * (1.0 - dot(in.local.xz,in.local.xz)) {discard;}
        return vec4<f32>(0.027,0.022,0.018,1.0);
    }
    if cretes() {
        let beam = frame.sun_light.rgb * ridge_visibility(in.world,n,sun);
        let tone = vec3<f32>(0.26,0.25,0.36)+0.70*beam*smoothstep(0.04,0.10,dot(n,sun));
        let fur = ridge_tone(in.dye.rgb*tone + vec3<f32>(0.012,0.012,0.028));
        return vec4<f32>(through_valley(mix(fur+0.34*camp_light(in.world),ridge_sky(-view),fog_amount(in.world)),in.world),1.0);
    }
    let light = frame.ambient.rgb * (0.76 + 0.24*n.y) + frame.bounce.rgb * max(n.y,0.0)
         + frame.sun_light.rgb * (0.09+0.91*ridge_visibility(in.world,n,sun)) * max(0.0,0.23+0.77*dot(n,sun));
    let rim = pow(1.0-clamp(dot(view,n),0.0,1.0),3.0);
    // Local grain follows each muscle or flight feather through its arc.
    let axis = in.local.xy + vec2<f32>(0.12,0.35)*in.local.z;
    let nap = ridge_noise(axis*vec2<f32>(58.,13.));
    let tufts = ridge_noise(axis*vec2<f32>(17.,6.) + nap*0.24);
    let coat = in.dye.rgb * (0.86+0.21*tufts+0.13*nap+0.11*rim);
    let lit = (coat+rim*(0.016+0.17*coat)) * light;
    return vec4<f32>(through_valley(mix(lit+0.34*camp_light(in.world),haze_color(-view),fog_amount(in.world)),in.world),1.0);
}
