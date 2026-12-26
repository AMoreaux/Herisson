// Matrices operate relative to the current eye to retain sub-metre precision.
struct Camera {
    inverse: mat4x4<f32>,
    previous: mat4x4<f32>,
    light: mat4x4<f32>,
    sun: vec4<f32>,
    controls: vec4<f32>, // valid history, focus ramp, stationary camera, unused
}
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var history: texture_2d<f32>;
@group(0) @binding(3) var casters: texture_depth_2d;
@group(0) @binding(4) var<uniform> camera: Camera;
@group(0) @binding(5) var linear_filter: sampler;
@group(0) @binding(6) var exposure: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) i:u32) -> @builtin(position) vec4<f32> {
    return vec4<f32>(f32((i<<1u)&2u)*2.-1., f32(i&2u)*2.-1.,0.,1.);
}

fn point(px:vec2<i32>, size:vec2<i32>) -> vec3<f32> {
    let p=clamp(px,vec2<i32>(0),size-1);
    let uv=(vec2<f32>(p)+0.5)/vec2<f32>(size);
    let z=textureLoad(depth,p,0);
    let h=camera.inverse*vec4<f32>(uv*vec2<f32>(2.,-2.)+vec2<f32>(-1.,1.),z,1.);
    return h.xyz/max(0.00002,h.w);
}
fn blocked(p:vec3<f32>, offset:vec2<i32>)->f32{
    let q=camera.light*vec4<f32>(p,1.);
    let uv=q.xy*vec2<f32>(0.5,-0.5)+0.5;
    let edge=max(abs(q.x),abs(q.y));
    if edge>0.996 {return 0.;}
    let pixel=vec2<i32>(uv*vec2<f32>(textureDimensions(casters)));
    return (1.-smoothstep(0.80,0.996,edge))*step(textureLoad(casters,pixel+offset,0)+0.00049,q.z);
}
fn colour(p:vec2<i32>,size:vec2<i32>)->vec3<f32>{
    return textureLoad(scene,clamp(p,vec2<i32>(0),size-1),0).rgb;
}

@fragment
fn resolve(@builtin(position) pos:vec4<f32>)->@location(0) vec4<f32>{
    let p=vec2<i32>(pos.xy);
    let size=vec2<i32>(textureDimensions(scene));
    let eye=point(p,size);
    let dist=length(eye);
    let ray=normalize(eye);
    let original=colour(p,size);
    var lo=original;
    var hi=original;
    var sum=vec3<f32>(0.);
    let axes=array<vec2<i32>,4>(vec2<i32>(1,0),vec2<i32>(0,1),vec2<i32>(1,1),vec2<i32>(-1,1));
    var ao=0.;
    let radius=i32(clamp(55./max(1.,dist),2.,11.));
    for(var i=0;i<4;i++){
        let dx=axes[i];
        let a=colour(p+dx,size);
        let b=colour(p-dx,size);
        lo=min(lo,min(a,b));
        hi=max(hi,max(a,b));
        sum+=a+b;
        // Symmetric horizon angles cancel on a sloping plane.
        if dist<48. {
            let u=point(p+dx*radius,size)-eye;
            let v=point(p-dx*radius,size)-eye;
            let horizon=-dot(ray,u/max(0.001,length(u))+v/max(0.001,length(v)));
            ao+=max(0.,horizon-0.07)*(1.-smoothstep(0.16,0.82,max(length(u),length(v))));
        }
    }
    let focus=length(point(size/2,size));
    let blur=camera.controls.y*0.36*smoothstep(0.09,0.42,abs(1./max(dist,0.1)-1./max(0.1,focus)));
    let old=camera.previous*vec4<f32>(eye,1.);
    let projected=old.xy/max(old.w,0.0001)*vec2<f32>(0.5,-0.5)+0.5;
    // At rest use the exact texel centre, including for distant silhouettes.
    let uv=select(projected,pos.xy/vec2<f32>(size),camera.controls.z>0.);
    let motion=length(uv*vec2<f32>(size)-pos.xy);

    // Reuse the 3x3 neighbourhood for thin high-contrast features. A straight
    // edge has at most three opposite neighbours, an isolated pixel has eight.
    let luma=vec3<f32>(0.2126,0.7152,0.0722);
    let span=dot(hi-lo,luma);
    let mean=sum/8.;
    let isolated=smoothstep(0.40,0.85,abs(dot(original-mean,luma))/max(span,0.001));
    let contrast=smoothstep(0.04,0.28,span/max(dot(hi,luma),0.065));
    let aa=isolated*contrast*mix(0.12,0.36,smoothstep(0.,1.5,motion));
    // Apply occlusion once to the current sample, never repeatedly to history.
    let shade=1.-min(0.32,ao*0.087);
    var rgb=mix(original,mean,max(blur,aa))*shade;
    if camera.controls.x>0. && old.w>0. && all(uv>vec2<f32>(0.)) && all(uv<vec2<f32>(1.)) {
        let prior=textureSampleLevel(history,linear_filter,uv,0.);
        let valid=1.-smoothstep(0.025,0.09,abs(prior.a-log2(1.+dist)));
        rgb=mix(rgb,clamp(prior.rgb,lo*shade,hi*shade),0.74*valid);
    }
    return vec4<f32>(rgb,log2(1.+dist));
}

// Exponential adaptation using a sparse centre-weighted scene measurement.
@fragment
fn meter()->@location(0) vec4<f32>{
    var log_luma=0.;
    for(var i=0;i<25;i++){
        let uv=vec2<f32>(0.18)+0.16*vec2<f32>(f32(i%5),f32(i/5));
        let c=textureLoad(scene,vec2<i32>(uv*vec2<f32>(textureDimensions(scene))),0).rgb;
        log_luma+=log2(0.015+dot(c,vec3<f32>(0.2126,0.7152,0.0722)));
    }
    let gain=clamp(pow(0.225/exp2(log_luma*0.04),0.34),0.89,1.31);
    let last=textureLoad(exposure,vec2<i32>(0),0).r;
    return vec4<f32>(mix(gain,last,0.953*camera.controls.x),0.,0.,1.);
}

@fragment
fn present(@builtin(position) pos:vec4<f32>)->@location(0) vec4<f32>{
    let p=vec2<i32>(pos.xy);
    let size=vec2<i32>(textureDimensions(history));
    let eye=point(p,size);
    let dist=length(eye);
    let ray=normalize(eye);
    let gain=textureLoad(exposure,vec2<i32>(0),0).r;
    var rgb=textureLoad(history,p,0).rgb*gain;
    if camera.sun.w>0. {
        if dist<39. {
            let shadow=blocked(eye,vec2<i32>(0))+blocked(eye,vec2<i32>(1,0))
              +blocked(eye,vec2<i32>(0,1))+blocked(eye,vec2<i32>(1,1));
            rgb*=1.-0.105*shadow*camera.sun.w*(1.-smoothstep(25.,39.,dist));
        }
        let forward=pow(max(0.,dot(ray,camera.sun.xyz)),5.);
        if forward>0.02 {
            var beam=0.;
            for(var i=0;i<6;i++) {
                let t=(f32(i)+0.5)*min(27.,dist)/6.;
                beam+=1.-blocked(ray*t,vec2<i32>(0));
            }
            rgb+=vec3<f32>(1.,0.87,0.63)*camera.sun.w*forward*beam*0.009*smoothstep(0.,22.,dist);
        }
    }
    return vec4<f32>(rgb,1.);
}
