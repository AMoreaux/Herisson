
// Short-range contact shadow and sun projection of the nearest site.
// Test the ground-to-sun segment against each oriented footprint.
fn refuge_shade(world: vec3<f32>) -> f32 {
    let strength = frame.refuge_shadows[1].w;
    if strength <= 0.0 || distance(world.xz,frame.refuge_shadows[0].xy) > 85.0 {
        return 1.0;
    }
    let sun = frame.sun_dir.xyz;
    let light = smoothstep(0.0,0.3,sun.y) * (1.0-0.8*frame.atmosphere.x);
    var amount = 0.0;
    for (var i = 0; i < 12; i += 2) {
        let rect = frame.refuge_shadows[i];
        if rect.z == 0.0 { break; }
        let wing = frame.refuge_shadows[i+1];
        let axis = wing.xy;
        let perp = vec2<f32>(-axis.y,axis.x);
        let delta = world.xz-rect.xy;
        let p = vec2<f32>(dot(delta,axis),dot(delta,perp));
        let d = vec2<f32>(dot(sun.xz,axis),dot(sun.xz,perp))
            * clamp((wing.z-world.y)/max(0.15,sun.y),0.0,25.0);
        let gap = max(abs(p)-rect.zw,vec2<f32>(0.0));
        let contact = 0.38*(1.0-smoothstep(0.,2.2,length(gap)));
        let side = abs(p+d*0.5)-abs(d)*0.5-rect.zw;
        let lateral = vec2<f32>(-d.y,d.x) / max(length(d),0.01);
        let edge = max(max(side.x,side.y),abs(dot(lateral,p))-dot(abs(lateral),rect.zw));
        amount = max(amount, max(contact,0.43*light*(1.-smoothstep(-0.2,0.75,edge))));
    }
    return 1.-strength*amount;
}

fn site_shade(world: vec3<f32>) -> f32 {
    let hut = refuge_shade(world);
    let stand = frame.station_shadows[0];
    let p = world.xz-stand.xy;
    if dot(stand.zw,stand.zw) < 0.5 || dot(p,p)>100. {return hut;}
    let local = vec2<f32>(dot(p,stand.zw)-3.89,dot(p,vec2<f32>(-stand.w,stand.z)));
    let edge = abs(local)-vec2<f32>(1.65,2.32);
    var shade = 0.4*(1.-smoothstep(-0.2,0.65,max(edge.x,edge.y)));
    var d = 1.;
    for (var i = 1; i < 6; i++) {
        let pair = frame.station_shadows[i];
        let a = p-pair.xy;
        let b = p-pair.zw;
        d = min(d, min(dot(a,a), dot(b,b)));
    }
    shade = max(shade, 0.5*(1.-smoothstep(0.01,0.22,d)));
    return min(hut,1.-shade);
}

struct BuildingOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) finish: vec4<f32>,
    @location(4) opacity: f32,
}

@vertex
fn vs_building(@location(0) pos: vec3<f32>, @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>, @location(3) finish: vec4<f32>,
    @location(4) placement: vec4<f32>) -> BuildingOut {
    var out: BuildingOut;
    out.world = pos + placement.xyz;
    // Spectators' forearms use UV for the horizontal excursion from the
    // elbow to the hand. The shared clock freezes for reduced motion.
    let motion = round(finish.w*255.)-8.;
    if motion>=0. && motion<6. {
        let wave = sin(frame.cover.w*(5.+0.73*motion)+motion*2.39);
        out.world += vec3<f32>(uv.x,0.,uv.y)*wave;
    }
    out.clip = frame.view_proj*vec4<f32>(out.world,1.0);
    out.normal = normal;
    out.uv = uv;
    out.finish = vec4<f32>(srgb_to_linear(finish.rgb),finish.w*255.);
    out.opacity = placement.w;
    return out;
}

@fragment
fn fs_building(in: BuildingOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let n = normalize(in.normal);
    let view = normalize(frame.camera_pos.xyz-in.world);
    let sun = normalize(frame.sun_dir.xyz);
    let kind = i32(round(in.finish.w));
    let fine = 1.-smoothstep(0.045,0.28,length(fwidth(uv)));
    let speckle = fract(52.982 * fract(dot(in.clip.xy,vec2<f32>(0.06711,0.00583))));
    if speckle > in.opacity { discard; }
    var color = in.finish.rgb;
    if kind == 5 {
        // Dark recess, pale jambs, transom and reflected sky.
        let edge = abs(uv-0.5);
        let border = max(edge.x,edge.y);
        let sash = min(edge.x,abs(uv.y-0.68));
        color = mix(color,vec3<f32>(0.31,0.44,0.56),0.53*uv.y);
        color = mix(color,vec3<f32>(0.64,0.58,0.48),fine*select(0.,1.,sash<0.022 || border>0.418));
        color = mix(color,vec3<f32>(0.026,0.022,0.024),select(0.,1.,border>0.462));
    } else if fine > 0.0 && kind < 7 {
        if kind == 1 {
            // Staggered courses of irregular, slightly different stones.
            let st = uv*vec2<f32>(1.84,3.8) + 0.16*ridge_noise(uv*5.);
            let row = floor(st.y);
            let q = vec2<f32>(st.x+hash33(vec3<f32>(row,0.,0.)).x,st.y);
            let block = hash33(vec3<f32>(floor(q),1.));
            let edge = abs(fract(q)-0.5);
            let mortar = smoothstep(0.39,0.5,max(edge.x,edge.y)+0.24*min(edge.x,edge.y));
            color *= 1.+fine*(0.25*block.x+0.12*block.y*vec3<f32>(1.,0.,-1.)-0.38*mortar+0.16*(speckle-0.5));
        } else if kind > 1 {
            let slate = kind == 2;
            let solar = kind == 6;
            let spacing = select(select(0.18,0.48,kind==4),0.32,slate);
            let panel = vec2<f32>(uv.x/spacing,uv.y/0.21);
            let rib = fract(panel.x+select(0.,0.5*floor(panel.y),slate));
            let seam = min(rib,select(1.,fract(panel.y),slate || solar));
            let grain = hash33(vec3<f32>(floor(panel.x),floor(panel.y)*select(0.,1.,slate),0.)).x;
            color *= 1.+fine*(0.095*grain+select(-0.32,0.44,solar)*(1.-smoothstep(0.025,0.095,seam)));
        }
    }
    let snow = smoothstep(-55.,65.,in.world.y-frame.atmosphere.z)*smoothstep(0.46,0.88,n.y);
    if kind < 7 {
        color = mix(color*(1.-0.16*frame.pad1.w),vec3<f32>(0.9,0.94,1.),snow);
    }
    let light = max(0.,dot(n,sun))*ridge_visibility(in.world,n,sun);
    let direct = frame.sun_light.rgb*(0.06+light);
    let sky = frame.ambient.rgb*(0.78+0.22*n.y)+frame.bounce.rgb*0.34;
    var lit = color*(sky+direct);
    if cretes() {
        let shade = vec3<f32>(0.34,0.32,0.42)+vec3<f32>(0.08)*n.y;
        lit = ridge_tone(color*(shade+direct)+vec3<f32>(0.009,0.009,0.016));
        lit = ridge_haze(lit,distance(in.world,frame.camera_pos.xyz));
        return vec4<f32>(mix(lit,ridge_sky(-view),fog_amount(in.world)),1.);
    }
    return vec4<f32>(mix(lit,haze_color(-view),fog_amount(in.world)),1.);
}
