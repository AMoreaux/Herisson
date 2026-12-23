// Linear colour in and out. The sRGB texture and surface handle conversion.
@group(0) @binding(0) var scene: texture_2d<f32>;

struct Screen {
    @builtin(position) position: vec4<f32>,
    @location(0) @interpolate(flat) mode: u32,
}

@vertex
fn vs(@builtin(vertex_index) i: u32, @builtin(instance_index) mode: u32) -> Screen {
    let corners = array<vec2<f32>,3>(vec2<f32>(-1.,-1.),vec2<f32>(3.,-1.),vec2<f32>(-1.,3.));
    return Screen(vec4<f32>(corners[i],0.,1.), mode);
}

fn read_pixel(p: vec2<i32>, hi: vec2<i32>) -> vec3<f32> {
    return textureLoad(scene,clamp(p,vec2<i32>(0),hi),0).rgb;
}

fn brightness(rgb: vec3<f32>) -> f32 {
    return dot(rgb,vec3<f32>(0.2126,0.7152,0.0722));
}

@fragment
fn fs(screen: Screen) -> @location(0) vec4<f32> {
    let p = vec2<i32>(screen.position.xy);
    let hi = vec2<i32>(textureDimensions(scene))-1;
    let c = read_pixel(p,hi);
    let l = read_pixel(p-vec2<i32>(1,0),hi);
    let r = read_pixel(p+vec2<i32>(1,0),hi);
    let u = read_pixel(p-vec2<i32>(0,1),hi);
    let d = read_pixel(p+vec2<i32>(0,1),hi);
    let lo = min(min(l,r),min(u,d));
    let high = max(max(l,r),max(u,d));
    let contrast = brightness(high-lo)/max(brightness(high),0.065);
    let mean = (l+r+u+d)*0.25;

    if screen.mode == 1u {
        // Work in perceptual luminance to catch dark firs against dark rock.
        // Look one row beyond each step: a shallow staircase can have zero
        // horizontal gradient at its centre, but a strong diagonal imbalance.
        let span = sqrt(brightness(max(c,high)))-sqrt(brightness(min(c,lo)));
        if span < 0.035 { return vec4<f32>(c,1.); }
        let nw = read_pixel(p+vec2<i32>(-1,-1),hi);
        let ne = read_pixel(p+vec2<i32>(1,-1),hi);
        let sw = read_pixel(p+vec2<i32>(-1,1),hi);
        let se = read_pixel(p+vec2<i32>(1,1),hi);
        let diagonals = sqrt(vec4<f32>(brightness(nw),brightness(ne),brightness(sw),brightness(se)));
        let grad = abs(vec2<f32>(diagonals.x+diagonals.z-diagonals.y-diagonals.w,
                                  diagonals.x+diagonals.y-diagonals.z-diagonals.w));
        let turn = smoothstep(0.06,0.65,min(grad.x,grad.y)/max(span,0.001));
        let centre = sqrt(brightness(c));
        let neighbours = sqrt(vec4<f32>(brightness(l),brightness(r),brightness(u),brightness(d)));
        let isolated = smoothstep(0.48,0.91,abs(centre-dot(neighbours,vec4<f32>(0.25)))/span);
        let weight = smoothstep(0.035,0.18,span)*max(0.86*turn,0.56*isolated);
        // Keep straight edges and large flat facets intact.
        let filtered = mix(mean,(nw+ne+sw+se)*0.25,0.22);
        return vec4<f32>(mix(c,filtered,weight),1.);
    }

    // Restore mid-contrast detail without overshooting the local colour range.
    let crisp = clamp(c+0.32*(c-mean),min(c,lo),max(c,high));
    // A stair step has gradients on both axes. Preserve straight contours,
    // isolated stars, and thin lines with equal neighbours on opposite sides.
    let g = abs(vec2<f32>(brightness(l-r),brightness(u-d)));
    let corner = min(g.x,g.y)/max(max(g.x,g.y),0.003);
    let blend = smoothstep(0.12,0.48,contrast);
    return vec4<f32>(mix(crisp,mix(c,mean,0.56*corner),blend),1.);
}
