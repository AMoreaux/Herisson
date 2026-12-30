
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
        let gap = length(max(abs(p)-rect.zw,vec2<f32>(0.0)));
        let contact = 0.32*(1.-smoothstep(0.,0.9,gap)) + 0.24*(1.-smoothstep(0.,3.8,gap));
        let side = abs(p+d*0.5)-abs(d)*0.5-rect.zw;
        let lateral = vec2<f32>(-d.y,d.x) / max(length(d),0.01);
        let edge = max(max(side.x,side.y),abs(dot(lateral,p))-dot(abs(lateral),rect.zw));
        amount = max(amount, max(contact,0.46*light*(1.-smoothstep(-0.35,1.45,edge))));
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
    var shade = 0.53*(1.-smoothstep(-0.25,1.05,max(edge.x,edge.y)));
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
    @location(5) height: f32,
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
    let world = vec4<f32>(out.world,1.);
    out.clip = frame.view_proj * world;
    // Keep centimetre-scale separation between the shell and its trim.
    out.clip.z = out.clip.w + dot(frame.depth_delta, world);
    if motion>=7. {
        // The procedural interior and the runner share a depth range in
        // front of the DEM, including when a hillside fills the corridor.
        out.clip.z *= 1.-0.995*smoothstep(0.19,0.82,frame.passage.w);
    }
    out.normal = normal;
    out.uv = uv;
    out.finish = vec4<f32>(srgb_to_linear(finish.rgb),finish.w*255.);
    out.opacity = placement.w;
    out.height = pos.y;
    return out;
}

// Arches and aid stands share the same soft highlights and evening fill.
fn race_shade(world: vec3<f32>, n: vec3<f32>, dye: vec3<f32>, fabric: bool) -> vec4<f32> {
    let sun = normalize(frame.sun_dir.xyz);
    let beam = max(dot(n, sun), 0.);
    let view = normalize(world - frame.camera_pos.xyz);
    // A broad highlight along the curved fabric keeps the bends legible
    // even when the sun is behind the ridge.
    let gloss = select(0., 0.095 * pow(max(dot(n, normalize(sun - view)), 0.), 18.)
        + 0.05 * pow(1. - abs(clamp(dot(n, view), -1., 1.)), 3.), fabric);
    // Warm fill from the event lights keeps the gate legible at night.
    let fill = vec3<f32>(0.5, 0.46, 0.45) * (1. - daylight());
    if cretes() {
        let light = 0.48 + 0.21 * n.y + 0.27 * frame.atmosphere.x;
        let direct = frame.sun_light.rgb * ridge_visibility(world,n,sun) * smoothstep(0.02,0.15,beam);
        let color = ridge_tone(dye * (fill + light + direct * 0.75) + vec3<f32>(0.008,0.011,0.029) + vec3<f32>(gloss));
        return vec4<f32>(mix(color, ridge_sky(view), fog_amount(world)), 1.);
    }
    let light = frame.ambient.rgb + frame.bounce.rgb * max(n.y,0.) + fill*frame.night.surface
        + frame.sun_light.rgb * (0.18 + 0.82 * beam * ridge_visibility(world,n,sun));
    return vec4<f32>(mix(dye * light + vec3<f32>(gloss*frame.night.surface), haze_color(view), fog_amount(world)), 1.);
}

@fragment
fn fs_building(in: BuildingOut) -> @location(0) vec4<f32> {
    if frame.photo_gain.w<0. {return vec4<f32>(0.);}
    let uv = in.uv;
    let n = normalize(in.normal);
    let view = normalize(frame.camera_pos.xyz-in.world);
    let sun = normalize(frame.sun_dir.xyz);
    let kind = i32(round(in.finish.w));
    let footprint = max(fwidth(uv),vec2<f32>(0.0001));
    let fine = 1.-smoothstep(0.035,0.16,length(footprint));
    let speckle = fract(52.982 * fract(dot(in.clip.xy,vec2<f32>(0.06711,0.00583))));
    if speckle > in.opacity { discard; }
    // Race fabric never uses the building finishes. Keep it out of the
    // material branches to avoid a Metal compiler failure on WebGPU.
    if kind == 14 {
        // The car park and driveway sit above the terrain mesh.
        let pavement = race_shade(in.world,n,in.finish.rgb,true);
        let beam = headlamp_light(in.world,n)*(in.finish.rgb+vec3<f32>(0.18));
        let shade = runner_shade(in.world,dot(n,sun),ridge_visibility(in.world,n,sun));
        return vec4<f32>((pavement.rgb+beam)*shade, pavement.a);
    }
    var glow = vec3<f32>(0.);
    var color = in.finish.rgb;
    // From outside, the far end of the hairpin can poke through the cliff.
    if kind == 17 && frame.passage.w == 0. { discard; }
    if kind == 15 || kind == 16 || kind == 17 {
        let edge = smoothstep(3.,7.,abs(uv.x));
        let local = in.world - frame.passage.xyz;
        // Fractured bedding, with the same daylight and snow as the slope.
        let strata = vec2<f32>(uv.x+uv.y,in.height+0.23*uv.y);
        let grain = ridge_noise(strata*2.7);
        let band = ridge_noise(strata*vec2<f32>(0.95,6.)+0.48*grain);
        let rock = color * (0.64+0.35*grain+0.32*band+0.18*ridge_noise(strata*19.));
        let exposed = smoothstep(0.35,0.87,abs(n.y))*snow_cover(in.world.y);
        let exterior = ridge_tone(mix(rock,vec3<f32>(0.72,0.76,0.84),exposed)
            *(0.66+0.26*abs(n.y)+0.4*abs(dot(n,sun))));
        if kind == 16 {
            let mouth = length(vec2<f32>(uv.y,in.height-1.48));
            return vec4<f32>(mix(rock*0.035,exterior,0.12+0.88*smoothstep(1.25,3.8,mouth)),1.);
        }
        // Only indirect light at the elbow, independent of either sky.
        let bounce = vec3<f32>(0.38,0.27,0.18)*exp(-0.15*dot(local,local));
        let sky = vec3<f32>(0.14,0.16,0.21) + vec3<f32>(0.12,0.15,0.20)*edge;
        let foot = smoothstep(0.06,0.75,length(local.xz));
        let inner = mix(0.36,1.,foot)*rock*(bounce+sky)*(0.55+0.45*abs(dot(n,view)));
        return vec4<f32>(mix(inner,exterior,edge*(1.-frame.passage.w)*0.58),1.);
    }
    if kind == 5 {
        // A single inset pane with a soft reflection. Resolve the trim only
        // when there are enough pixels for it, especially on the long bays.
        let edge = abs(uv-0.5);
        let border = max(edge.x,edge.y);
        let aa = clamp(max(footprint.x,footprint.y)*0.68,0.008,0.15);
        let rim = smoothstep(0.395-aa,0.395+aa,border) - smoothstep(0.457-aa,0.457+aa,border);
        let glass = mix(vec3<f32>(0.033,0.079,0.119),vec3<f32>(0.24,0.35,0.43),
            smoothstep(0.13,0.91,uv.y+0.18*uv.x));
        color = mix(glass,vec3<f32>(0.026,0.036,0.046),smoothstep(0.37-aa,0.47+aa,border));
        color = mix(color,vec3<f32>(0.39,0.34,0.26),rim*fine*0.80);
        // Keep the frame dark. Upstairs rooms are quieter than the common room.
        let pane = 1.-smoothstep(0.39-aa,0.42+aa,border);
        let warmth = mix(vec3<f32>(0.78,0.25,0.055),vec3<f32>(1.,0.63,0.22),uv.y);
        let room = in.finish.r * (1.-0.45*smoothstep(2.4,4.4,in.height));
        glow = warmth * pane * night() * room;
        if !cretes() {
            let ray = reflect(-view,n);
            let reflection = mix(vec3<f32>(0.041,0.064,0.049),frame.zenith.rgb,smoothstep(0.08,0.41,ray.y));
            let fresnel = pow(1.-clamp(abs(dot(view,n)),0.,1.),4.);
            color = mix(color,reflection,pane*(0.29+0.52*fresnel));
            glow += frame.sun_light.rgb*pane*pow(max(dot(ray,sun),0.),68.)*0.43;
        }
    } else if kind > 0 && kind < 7 {
        if cretes() {
            // Broad washes in world space keep adjacent faces continuous.
            // No rows of tiny, contrasting joints at normal viewing distance.
            let p = in.world.xz + in.world.y*vec2<f32>(0.34,-0.83);
            let wash = ridge_noise(p*0.46);
            let stone = kind == 1;
            let grain = select(0.07,0.17,stone);
            color *= 1.+grain*(wash-0.5);
            if stone {
                color *= vec3<f32>(0.90,0.92,0.97);
            } else if kind == 4 || kind == 6 {
                color = mix(color,vec3<f32>(0.15,0.22,0.27),0.21);
            }
        } else if kind == 1 && fine > 0. {
            // Staggered courses of irregular, slightly different stones.
            let st = uv*vec2<f32>(1.84,3.8) + 0.16*ridge_noise(uv*5.);
            let row = floor(st.y);
            let q = vec2<f32>(st.x+hash33(vec3<f32>(row,0.,0.)).x,st.y);
            let block = hash33(vec3<f32>(floor(q),1.));
            let edge = abs(fract(q)-0.5);
            let mortar = smoothstep(0.39,0.5,max(edge.x,edge.y)+0.24*min(edge.x,edge.y));
            color *= 1.+fine*(0.14*block.x+0.07*block.y*vec3<f32>(1.,0.,-1.)-0.20*mortar);
        } else if kind > 1 && fine > 0. {
            let slate = kind == 2;
            let solar = kind == 6;
            let spacing = select(select(0.18,0.48,kind==4),0.32,slate);
            let panel = vec2<f32>(uv.x/spacing,uv.y/0.21);
            let rib = fract(panel.x+select(0.,0.5*floor(panel.y),slate));
            let seam = min(rib,select(1.,fract(panel.y),slate || solar));
            let grain = hash33(vec3<f32>(floor(panel.x),floor(panel.y)*select(0.,1.,slate),0.)).x;
            color *= 1.+fine*(0.06*grain+select(-0.16,0.20,solar)*(1.-smoothstep(0.025,0.095,seam)));
        }
    }
    if !cretes() && fine>0. && kind>0 && kind<5 {
        let weathering = ridge_noise(uv*vec2<f32>(7.,1.4));
        let pore = ridge_noise(uv*vec2<f32>(72.,select(68.,7.,kind==3))+weathering*1.35);
        color *= 1.+fine*(0.16*pore+0.11*weathering);
        if kind==1 {
            let moss=(1.-smoothstep(0.,0.72,in.height))*smoothstep(0.27,0.66,weathering+pore*0.41);
            color=mix(color,vec3<f32>(0.051,0.076,0.026),moss*fine*0.7);
        }
    }
    if diorama() > 0. {
        var pigment = color;
        if kind == 1 { pigment = vec3<f32>(0.76,0.48,0.23); }
        if kind == 2 || kind == 6 { pigment = vec3<f32>(0.038,0.094,0.15); }
        if kind == 4 { pigment = vec3<f32>(0.74,0.16,0.044); }
        if kind == 5 { pigment = vec3<f32>(1.,0.64,0.18); }
        color = mix(color,pigment,0.76*diorama());
    }
    let snow = snow_cover(in.world.y)*smoothstep(0.46,0.88,n.y);
    if kind < 7 {
        color = mix(color*(1.-0.16*frame.pad1.w),vec3<f32>(0.9,0.94,1.),snow);
    }
    let light = max(0.,dot(n,sun))*ridge_visibility(in.world,n,sun);
    let direct = frame.sun_light.rgb*(0.06+light);
    let sky = frame.ambient.rgb*(0.78+0.22*n.y)+frame.bounce.rgb*0.34;
    if kind < 7 {
        color *= 0.74+0.26*smoothstep(-0.65,2.4,in.height);
    }
    if frame.film.z > 0. && kind != 5 {
        let grain = ridge_noise(in.world.xz*0.82+in.world.y*0.11);
        let moss = smoothstep(0.47,0.76,grain+0.28*(1.-smoothstep(0.,2.,in.height)));
        color = mix(color, color*vec3<f32>(0.69,0.61,0.52), frame.film.z);
        color = mix(color, vec3<f32>(0.12,0.21,0.077), frame.film.z*moss*0.8);
    }
    glow += headlamp_light(in.world,n)*(color+vec3<f32>(0.18));
    if frame.photo_gain.w>0. && kind>=1 && kind<=5 {
        let region=ridge_noise(in.world.xz*0.006);
        let patina=ridge_noise(uv*vec2<f32>(24.,4.))+0.55*ridge_noise(uv*73.);
        if kind==5 {
            let reflection=reflect(-view,n);
            let pane=1.-smoothstep(0.37,0.414,max(abs(uv.x-0.5),abs(uv.y-0.5)));
            color=mix(color,ridge_sky(reflection),pane*0.27*(1.-night()));
        } else {
            color*=vec3<f32>(1.+region*0.13,1.,1.-region*0.12)*(1.+patina*0.17*fine);
            if kind==1 && frame.photo_gain.w>=4. {
                let stone=textureSampleLevel(strata_maps,strata_sampler,uv*0.51,6,clamp(log2(max(1.,length(footprint)*512.)),0.,10.)).rgb;
                color*=0.61+stone*0.78;
            }
            color=mix(color,vec3<f32>(0.79,0.85,0.93),snow_cover(in.world.y)*smoothstep(0.41,0.9,n.y+0.17*patina));
        }
    }
    var lit = color*(sky+direct);
    if cretes() {
        let shade = vec3<f32>(0.34,0.32,0.42)+vec3<f32>(0.08)*n.y;
        lit = ridge_tone(color*(shade+direct)+vec3<f32>(0.009,0.009,0.016));
        lit = ridge_haze(lit+glow,distance(in.world,frame.camera_pos.xyz));
        return vec4<f32>(through_valley(mix(lit,ridge_sky(-view),fog_amount(in.world)),in.world),1.);
    }
    return vec4<f32>(through_valley(mix(lit+glow,haze_color(-view),fog_amount(in.world)),in.world),1.);
}

// Screen-sized light cores retain their true depth behind hills and trees.
struct GlowOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) tint: vec4<f32>,
}

@vertex
fn vs_glow(@builtin(vertex_index) vi: u32, @location(0) point: vec4<f32>) -> GlowOut {
    var corners = array<vec2<f32>,6>(
        vec2<f32>(-1.,-1.),vec2<f32>(1.,-1.),vec2<f32>(1.,1.),
        vec2<f32>(-1.,-1.),vec2<f32>(1.,1.),vec2<f32>(-1.,1.));
    let uv = corners[vi];
    let refuge = point.w < 0.;
    let insect = point.w > 2.;
    var tint = select(vec3<f32>(0.86,0.94,1.),vec3<f32>(1.,0.49,0.12),refuge);
    let far = smoothstep(350.,2200.,distance(point.xyz,frame.camera_pos.xyz));
    var radius = select(5.2,8.0,refuge) * (1.-0.42*far) * frame.params.w;
    var power = abs(point.w)*night();
    if frame.film.w == 2. && !refuge && !insect {
        power = abs(point.w)*max(0.68,night());
        radius *= 1.28;
    }
    if insect {
        power = point.w-2.;
        tint = mix(vec3<f32>(0.56,0.95,0.09),vec3<f32>(1.,0.96,0.33),power);
        let near = 1.-smoothstep(1.,16.,distance(point.xyz,frame.camera_pos.xyz));
        radius = (4.+5.*near)*(0.58+0.42*power)*frame.params.w;
    }
    // The light carried by the flying protagonist has a broader amber halo.
    if point.w > 3. {
        power = point.w - 3.;
        tint = vec3<f32>(1.,0.89,0.22);
        radius = (17.+15.*power)*frame.params.w;
    }
    let clip = frame.view_proj * vec4<f32>(point.xyz,1.);
    let offset = 2.*uv*radius/frame.params.yz;
    let air = (1.-fog_amount(point.xyz))*(1.-valley_cloud(point.xyz).a);
    var out: GlowOut;
    out.clip = vec4<f32>(clip.xy+offset*clip.w,clip.zw);
    out.uv = uv;
    out.tint = vec4<f32>(tint,power*air*air);
    return out;
}

@fragment
fn fs_glow(in: GlowOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.uv,in.uv);
    let core = 1.-smoothstep(0.006,0.069,r2);
    let bloom = 0.26*exp(-4.8*r2);
    return vec4<f32>(in.tint.rgb,in.tint.a*min(1.,core+bloom));
}
