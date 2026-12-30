// Light of the time of day over a stylised Maladeta (US-18): altitude and
// slope colours, decorative snow, the sun's cast shadows, procedural rock
// detail close up, and a height fog that takes the sky's colour.

struct NightLight {
    surface: f32, // diffuse light on the ground, before local lamps
    sky: f32, // background and clouds
    lunar_power: f32, // visible moonlight competing with stars
    beam: f32, // directional moonlight on terrain
}

struct Frame {
    view_proj: mat4x4<f32>,
    sky_rays: mat4x4<f32>,
    camera_pos: vec4<f32>, // w: -1 landscape lakes, 0 local only, 1 map
    // w = 0 for standard shading, 1..2 from illustrated trail to atlas.
    sun_dir: vec4<f32>,
    params: vec4<f32>,
    // Selected summit: x east, z north, radius in metres, 1 when a summit is selected.
    pad0: vec4<f32>,
    // x: share of the orthophoto (« Habillage », animated), 0..1.
    // y: 1 when the procedural detail may be drawn. z: 1 for the 9-tap shadow filter.
    // w: wet ground H, 0..1 (US-35).
    pad1: vec4<f32>,
    // Time of day (US-18): sky gradient, haze, sun disc (w visibility).
    zenith: vec4<f32>, // w: Diorama
    horizon: vec4<f32>,
    fog: vec4<f32>,
    disc: vec4<f32>,
    // Direct sun (0 under the horizon), sky light, ground bounce.
    sun_light: vec4<f32>,
    ambient: vec4<f32>,
    bounce: vec4<f32>,
    // RGB multiplies the orthophoto. w: 0 outside cinema, then 1 + complete materials.
    photo_gain: vec4<f32>,
    // x 1 when the shadow map is valid, y texel size (m), z 1 / size, w depth per metre.
    shadow: vec4<f32>,
    light_view_proj: mat4x4<f32>,
    // Understory under the 3D trees (US-21): x strength, y tree range (m),
    // z its fade width, w extended rock detail in Ultra.
    veg: vec4<f32>,
    // Weather (US-30): x added to 1 in the fog density, y particle kind
    // (0 none, 1 rain, 2 snow), z residual spray, w particle fade.
    weather: vec4<f32>,
    // Cloud cover, exposure, fresh snow line (m), lightning.
    atmosphere: vec4<f32>,
    // OSM southwest corner (x,z), reciprocal width, motion time (0 when reduced).
    cover: vec4<f32>,
    // x, y wind toward east and north (m/s), z fall speed (m/s),
    // w visibility extinction σ beyond the clear reference (Koschmieder, m⁻¹, US-35).
    wind: vec4<f32>,
    // w: 0 no mask, 1 water, 2 route, 3 nearby trails.
    lake: vec4<f32>,
    swimmer: vec4<f32>,
    rivers: vec4<f32>,
    currents: vec4<f32>,
    refuge_shadows: array<vec4<f32>,12>,
    station_shadows: array<vec4<f32>,6>,
    // Mean cloud top, extinction (1/m), integrated horizontal drift (m).
    valley: vec4<f32>,
    summit_deck: vec4<f32>, // centre, half depth, extinction, sample budget
    // Integrated wind displacement (m), shadow contrast, view (0 off, 1 landscape,
    // 2 walking, 3 seated, 4 walking in Adventure, 5 seated in Adventure).
    cloud_sheet: vec4<f32>,
    sky_rotation: mat4x4<f32>,
    moon: vec4<f32>,
    moon_light: vec4<f32>,
    night: NightLight,
    camp: vec4<f32>,
    lantern: vec4<f32>,
    strike: vec4<f32>,
    meteor_head: vec4<f32>,
    meteor_path: vec4<f32>,
    lake_grid: vec4<f32>, // southwest origin, inverse span, texel size
    snowpack: array<vec4<f32>,4>,
    seasons: array<vec4<f32>,4>,
    depth_delta: vec4<f32>, // clip.z - clip.w, before world-space rounding
    passage: vec4<f32>, // runner feet, shelter inside a crossing
    film: vec4<f32>, // motion clock, occultation, patina, scene (1 eclipse, 2 race)
    ridge_top: vec4<f32>, // zenith, day weight
    ridge_rim: vec4<f32>, // horizon, grazing light weight
    ridge_mist: vec4<f32>, // middle distance, extinction per metre
    ridge_shade: vec4<f32>, // shadow tint, daylight contrast
    ridge_sun: vec4<f32>, // sunlight tint, amber weight
    contact: vec4<f32>,
    print_region: vec4<f32>, // southwest origin, reciprocal cell size, number of prints
    headlamps: array<vec4<f32>,8>, // pairs of lens/range and aim/intensity
    thermal_clouds: array<vec4<f32>,3>, // world centres and strength
    wing_shadow: mat4x4<f32>, // axes and reciprocal scales, centre and opacity
    runner_light: mat4x4<f32>, // sun view relative to each runner
    runner_casters: array<vec4<f32>,3>, // feet and opacity, local runner first
}

// US-35 wet ground at H = 1 (meteo.v1.json `evolution.scene`): darkening
// of the albedo and gloss of rock, scree and bare ground.
const WET_DARKEN: f32 = 0.35;
const WET_GLOSS: f32 = 0.6;

@group(0) @binding(0)
var<uniform> frame: Frame;
@group(0) @binding(1)
var shadow_map: texture_depth_2d;
@group(0) @binding(2)
var shadow_sampler: sampler_comparison;
@group(0) @binding(3)
var lake_mask: texture_2d<f32>;
@group(0) @binding(4)
var land_cover: texture_2d<f32>;
@group(0) @binding(5) var river_atlas: texture_2d<f32>;
@group(0) @binding(6) var current_map: texture_2d<f32>;

@group(0) @binding(8) var map_lakes: texture_2d<f32>;
@group(0) @binding(10) var contact_map: texture_2d<f32>;
@group(0) @binding(13) var strata_maps: texture_2d_array<f32>;
@group(0) @binding(14) var strata_sampler: sampler;
@group(0) @binding(12) var horizon_sampler: sampler;
@group(0) @binding(11) var terrain_horizons: texture_2d<f32>;
@group(0) @binding(7) var lake_relief: texture_2d<f32>;
@group(0) @binding(15) var runner_depth: texture_depth_2d;

fn cretes() -> bool {
    return frame.sun_dir.w >= 1.;
}

fn daylight() -> f32 {
    return smoothstep(0.13, 0.63, frame.sun_dir.y);
}

fn night() -> f32 {
    return 1.0 - smoothstep(-0.15, 0.04, frame.sun_dir.y);
}

// Leave atlas ink, night navigation and the real solar cycle intact.
fn diorama() -> f32 {
    return frame.zenith.w * (1.-smoothstep(1.,2.,frame.sun_dir.w))
        * smoothstep(-0.06,0.18,frame.sun_dir.y);
}

// Three cuts in the light, with a continuous slope within each band.
fn cut_light(facing: f32, visibility: f32) -> f32 {
    let a = facing - 0.46*max(frame.sun_dir.y,0.);
    return clamp(visibility,0.,1.)*(0.36*smoothstep(-0.09,-0.04,a)
        + 0.31*smoothstep(0.19,0.24,a) + 0.33*max(facing,0.));
}

fn cut_stone(light: f32) -> vec3<f32> {
    let slate = mix(vec3<f32>(0.085,0.065,0.19),vec3<f32>(0.32,0.25,0.36),light);
    return mix(slate,vec3<f32>(1.,0.57,0.21),smoothstep(0.51,1.,light));
}

fn ridge_sky(dir: vec3<f32>) -> vec3<f32> {
    let height = max(dir.y,0.);
    let toward = max(dot(dir,frame.sun_dir.xyz),0.);
    let warmth = frame.ridge_rim.w;
    // Keep the horizon colour shared with terrain fog. Between the peach
    // horizon and the zenith, a cooler band appears opposite the sun.
    let t = smoothstep(0.,mix(0.29,0.43,frame.ridge_top.w),height);
    let rose = mix(vec3<f32>(0.42,0.18,0.43),vec3<f32>(0.94,0.32,0.29),toward);
    let glow = toward*toward*toward*toward;
    let horizon = mix(frame.ridge_rim.rgb,vec3<f32>(1.,0.74,0.32),glow*frame.ridge_sun.w);
    let enamel = mix(vec3<f32>(1.,0.56,0.39),vec3<f32>(0.16,0.37,0.86),t);
    let sky = mix(mix(horizon,frame.ridge_top.rgb,t),enamel,diorama()*0.79*(1.-frame.atmosphere.x));
    let belt = 4.*t*(1.-t)*warmth;
    return mix(sky,rose,0.78*belt)
        + vec3<f32>(0.25,0.16,0.062)*toward*toward*warmth*(1.-t) + 0.30*frame.atmosphere.w;
}

// Continuous value noise in local metres for painted patches and clouds.
fn ridge_noise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let uv = smoothstep(vec2<f32>(0.0),vec2<f32>(1.0),fract(p));
    let a = hash33(vec3<f32>(i,0.7)).x;
    let b = hash33(vec3<f32>(i+vec2<f32>(1.0,0.0),0.7)).x;
    let c = hash33(vec3<f32>(i+vec2<f32>(0.0,1.0),0.7)).x;
    let d = hash33(vec3<f32>(i+vec2<f32>(1.0,1.0),0.7)).x;
    return mix(mix(a,b,uv.x),mix(c,d,uv.x),uv.y);
}

// Two intersecting fronts advected by the integrated weather displacement.
// Sampling in world space keeps the same gust on the turf and plant roots
// through camera changes, mesh regeneration and wind direction changes.
fn meadow_gust(root: vec2<f32>) -> f32 {
    let q = root-frame.cloud_sheet.xy*0.68;
    let fold = sin(dot(q,vec2<f32>(0.087,-0.047)));
    let front = sin(dot(q,vec2<f32>(0.115,0.158))+1.48*fold);
    let wake = sin(dot(q,vec2<f32>(-0.31,0.21))+2.1*front);
    return smoothstep(-0.37,0.98,0.78*front+0.38*wake+0.23*fold);
}

fn cloud_uv(q: vec2<f32>) -> vec2<f32> {
    return vec2<f32>(q.x+0.38*q.y,q.y-0.38*q.x)*vec2<f32>(0.0012,0.0025);
}

// Both rays toward the sky and rays from a slope toward the sun intersect
// the same moving cloud sheet. Absolute coordinates keep the shadows anchored.
fn cloud_bank(origin: vec3<f32>, dir: vec3<f32>) -> f32 {
    let hit = origin.xz + dir.xz * (max(4300.0-origin.y,0.0)/max(dir.y,0.035));
    // Long broken ribbons cut across the slopes. Keep the same projection
    // in the sky and on the ground even when fine shadows are disabled.
    let q = hit-frame.cloud_sheet.xy;
    let p = cloud_uv(q);
    var bank = 0.78*ridge_noise(p);
    if frame.pad1.y > 0.5 { bank += 0.22*ridge_noise(p*3.1); }
    if frame.photo_gain.w > 0. && dir.y>0.065 && frame.atmosphere.x>0. {
        // Integrate the same drifting volume along the sightline and sun rays.
        let ray = dir.xz/dir.y;
        var depth = 0.;
        for(var i=0;i<6;i++) {
            let h = (f32(i)-2.5)*75.;
            let slice = q+ray*h;
            let uv = cloud_uv(slice);
            let density = 0.79*ridge_noise(uv)+0.21*ridge_noise(uv*3.1+h*0.003);
            depth+=max(0.,density+1.35*(frame.atmosphere.x-0.5)+0.23-h*h*0.000011);
        }
        let volume=1.-exp(-depth*0.61/max(0.52,dir.y));
        bank=mix(bank,volume-0.35-1.35*(frame.atmosphere.x-0.5),smoothstep(0.065,0.23,dir.y)*0.84);
    }
    return bank + 1.35*(frame.atmosphere.x-0.5);
}

// Cinematic ground and grass share the same local contact texture.
// Approximate a crown at two heights, fading before the edge of the atlas.
fn canopy_shade(world: vec3<f32>, sun: vec3<f32>) -> f32 {
    let pos = world.xz-frame.contact.xy;
    if frame.contact.w <= 0. || length(pos)>15.5 { return 1.; }
    let dir = sun.xz/max(sun.y,0.44);
    let uv = (pos+dir*2.7)*frame.contact.z+0.5;
    let edge = 1.-smoothstep(0.35,0.50,max(abs(uv.x-0.5),abs(uv.y-0.5)));
    let low = textureSampleLevel(contact_map,horizon_sampler,uv,0.).g;
    let high = textureSampleLevel(contact_map,horizon_sampler,uv+dir*1.35*frame.contact.z,0.).g;
    let shade = max(low,high*0.8)+0.13*ridge_noise(world.xz*4.3);
    return 1.-0.64*edge*smoothstep(0.08,0.55,shade)*smoothstep(0.01,0.2,sun.y)*
        (1.-smoothstep(11.,15.5,length(pos)));
}

fn ridge_visibility(world: vec3<f32>, n: vec3<f32>, sun: vec3<f32>) -> f32 {
    let beam = sun_visibility(world,n,sun);
    let strength = frame.cloud_sheet.z * smoothstep(0.015,0.12,sun.y);
    if strength <= 0.0 || beam < 0.01 || frame.sun_dir.w >= 2.0 {
        return beam;
    }
    // A longer, softer penumbra as the sun approaches the horizon.
    let width = mix(0.16,0.067,smoothstep(0.05,0.70,sun.y));
    let shadow = smoothstep(-width,width,cloud_bank(world,sun));
    return beam * (1.0-0.94*shadow*strength);
}

// The lower edge of the light climbs at dusk and descends at dawn.
// sun.y is the sine of elevation. Fade before cast shadows stop at 0.5°.
fn alpenglow(base: vec3<f32>, altitude: f32, sun_y: f32, facing: f32, visibility: f32, snow: f32) -> vec3<f32> {
    if frame.cloud_sheet.w < 0.5 || sun_y <= 0.009 || sun_y >= 0.14 || altitude <= 2180.0 {
        return base;
    }
    let lift = smoothstep(0.009,0.09,sun_y);
    let line = mix(2980.0,2180.0,lift);
    let summit = smoothstep(line,line+380.0,altitude);
    let low_sun = smoothstep(0.009,0.033,sun_y)*(1.0-smoothstep(0.055,0.14,sun_y));
    let clear = (1.0-smoothstep(0.32,0.94,frame.atmosphere.x))*(1.0-clamp(frame.weather.y,0.0,1.0));
    let incidence = visibility*smoothstep(0.01,0.52,facing)*summit*clear;
    if cretes() {
        // A narrow coral edge retreats up the face as the sun sets.
        let cap = smoothstep(2770.,3320.,altitude);
        let rose = mix(vec3<f32>(1.,0.18,0.21),vec3<f32>(1.,0.48,0.22),lift*0.68);
        let lit = base*mix(vec3<f32>(1.),rose,0.52)+rose*(0.36+0.32*snow);
        let last_light = 0.86*(1.-smoothstep(0.09,0.14,sun_y))*lift;
        let beam = incidence*max(low_sun,last_light)*(0.65+0.35*cap);
        return mix(base,lit,beam);
    }
    let beam = incidence*low_sun;
    let tint = mix(vec3<f32>(1.0,0.16,0.27),vec3<f32>(1.0,0.46,0.13),lift);
    let reflected = base*(0.62+0.38*tint) + tint*mix(0.36,0.56,snow);
    return mix(base,reflected,beam);
}

// A cone around the antisolar direction, clipped by the actual terrain.
// The secondary spectrum runs in reverse outside Alexander's dark band.
fn bow_spectrum(t: f32) -> vec3<f32> {
    let x = clamp(t,0.0,1.0);
    let blue = mix(vec3<f32>(0.48,0.18,1.0),vec3<f32>(0.08,0.62,1.0),smoothstep(0.0,0.26,x));
    let green = mix(blue,vec3<f32>(0.12,0.98,0.35),smoothstep(0.22,0.49,x));
    let gold = mix(green,vec3<f32>(1.0,0.85,0.10),smoothstep(0.46,0.68,x));
    return mix(gold,vec3<f32>(1.0,0.12,0.05),smoothstep(0.66,1.0,x));
}

fn rainbow(sky: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
    let sun = frame.sun_dir.xyz;
    let spray = frame.weather.z;
    if spray <= 0.0 || frame.cloud_sheet.w < 0.5 || sun.y <= 0.0 || sun.y >= 0.82 || dir.y <= 0.0 { return sky; }
    let alignment = dot(-sun,dir);
    if alignment < 0.55 || alignment > 0.81 { return sky; }
    let angle = degrees(acos(alignment));
    let light = smoothstep(0.0,0.065,sun.y)*(1.0-smoothstep(0.38,0.94,frame.atmosphere.x));
    let strength = spray*light*smoothstep(0.0,0.08,dir.y);
    let primary = smoothstep(39.2,40.5,angle)*(1.0-smoothstep(41.8,42.6,angle));
    let secondary = smoothstep(50.0,51.4,angle)*(1.0-smoothstep(53.3,54.8,angle));
    let first = bow_spectrum((angle-40.0)/2.1)*primary;
    let second = bow_spectrum((53.8-angle)/3.1)*secondary*0.32*smoothstep(0.45,0.95,strength);
    let band = smoothstep(42.0,43.0,angle)*(1.0-smoothstep(49.0,51.0,angle));
    return sky*(1.0-0.09*band*strength) + (first+second)*strength*0.42;
}

// High, translucent streaks on the sky dome. The oblique projection
// stretches the same noise along the horizon without an azimuth seam.
// Only sky pixels sample this layer. It shares the weather's wind clock.
// Two scales of rounded turrets sharing a wind-driven base. Work in
// direction space to avoid an azimuth seam or a singularity at the horizon.
fn high_clouds(sky: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
    let cover = frame.atmosphere.x;
    let light = (1.-night())*(1.-smoothstep(0.65,0.96,cover));
    if light <= 0. || dir.y <= 0. || dir.y >= 0.60 { return sky; }
    let p = normalize(dir.xz)*5.1 + (frame.camera_pos.xz-frame.cloud_sheet.xy)*0.00042;
    let mass = ridge_noise(p);
    let folds = ridge_noise(p*2.7);
    let scallop = ridge_noise(p*6.1+dir.y*3.);
    let base = 0.044+0.013*mass+0.008*folds;
    let h = dir.y-base;
    let crest = 0.025+0.079*cover+0.082*mass+0.032*folds+0.009*scallop;
    let inside = min(crest-h,h+0.006*scallop);
    let mask = smoothstep(-0.005,0.008,inside)*smoothstep(0.,0.028,crest);
    let sun = max(dot(dir,frame.sun_dir.xyz),0.);
    let warmth = frame.ridge_rim.w;
    let shade = mix(vec3<f32>(0.38,0.52,0.76),vec3<f32>(0.39,0.16,0.32),warmth);
    let pearl = mix(vec3<f32>(1.,0.97,0.88),vec3<f32>(1.,0.47,0.24),warmth);
    let roll = smoothstep(-0.012,0.04,h+0.016*folds-0.42*crest);
    let rim = (1.-smoothstep(0.,0.016,crest-h))*smoothstep(0.,0.038,h);
    let paint = mix(shade,pearl,roll*0.8)+vec3<f32>(1.,0.76,0.44)*rim*(0.16+0.55*sun*sun);
    // Thin wind-sheared fragments below the bank reuse its detail field.
    let fringe = (1.-smoothstep(0.001,0.008,abs(h+0.014+0.004*folds)))
        *smoothstep(-0.2,0.48,scallop+0.6*mass);
    let air = mix(sky,pearl,0.41*light*fringe);
    return mix(air,paint,mask*light*(0.59+0.27*cover));
}

// Single scattering approximation shared by the sky and distant slopes.
// Project the ray onto the solar tangent plane. A fan of uneven gaps opens
// below the sun and moves with the cloud sheet, without marching the volume.
fn sun_air(color: vec3<f32>, dir: vec3<f32>, dist: f32) -> vec3<f32> {
    let sun = frame.sun_dir.xyz;
    let depth = smoothstep(60.,1650.,dist);
    let clear = 1.-smoothstep(0.55,0.96,frame.atmosphere.x);
    let weight = frame.disc.w*clear*depth*(1.-smoothstep(1.,2.,frame.sun_dir.w));
    if weight <= 0. || frame.film.w == 1. { return color; }
    let facing = dot(dir,sun);
    let glow = smoothstep(0.57,1.,facing);
    let gold = frame.ridge_rim.w;
    let tint = mix(vec3<f32>(1.,0.91,0.68),vec3<f32>(1.,0.43,0.16),gold);
    var rays = 0.;
    if facing > 0.38 && dir.y < sun.y*facing {
        let lateral = dot(dir.xz,vec2<f32>(sun.z,-sun.x));
        let down = sun.y*facing-dir.y;
        let angle = lateral/max(0.065,down+0.095);
        let phase = dot(frame.cloud_sheet.xy,vec2<f32>(0.0012,0.0006));
        let gaps = sin(angle*14.+phase)+0.58*sin(angle*31.-phase)+0.31*sin(angle*49.);
        rays = smoothstep(0.16,1.51,gaps)*smoothstep(0.,0.12,down)
            *(1.-smoothstep(0.42,1.45,abs(angle)))*smoothstep(0.38,0.83,facing);
    }
    let scatter = glow*glow*(0.08+0.16*gold)+rays*(0.108+0.22*frame.atmosphere.x);
    let graded = color*mix(vec3<f32>(0.83,0.93,1.09),vec3<f32>(1.11,0.94,0.85),glow);
    // A soft forward lobe over long sightlines, attenuated by the
    // existing cloud, time of day and distance terms.
    let aureole = select(0.085,0.,cretes())*pow(max(0.,facing),18.);
    let exposed = graded+tint*(scatter+aureole);
    let excess = max(exposed-0.76,vec3<f32>(0.));
    return mix(color,exposed-excess+excess/(1.+3.6*excess),weight);
}

struct CloudMask {
    density: f32, // Local thickness for the sunlit rim.
    opacity: f32, // Shared by the sky and the separate star pass.
}

// These colours are already dark. Soften the lunar and cloud attenuation
// to keep the silhouette of the peaks visible on moonless nights.
fn night_sky_gain() -> f32 {
    return sqrt(frame.night.sky);
}

fn cloud_mask(field: f32, height: f32) -> CloudMask {
    // Merge grazing rays into the horizon to avoid thin, flickering stripes.
    let resolved = smoothstep(0.08,0.36,height);
    let width = mix(0.46,0.09,resolved);
    let day = smoothstep(-width,width,field);
    let veil = smoothstep(-0.31,0.63,field);
    let density = mix(day,veil,night());
    return CloudMask(density,density*resolved*smoothstep(0.,0.14,frame.atmosphere.x));
}

fn ridge_clouds(sky: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
    let cover = frame.atmosphere.x;
    if cover <= 0.0 || dir.y <= 0.0 { return sky; }
    let field = cloud_bank(frame.camera_pos.xyz,dir);
    let bank = field - 1.35*(cover-0.5);
    let mask = cloud_mask(field,dir.y);
    let edge = 1.0-0.55*smoothstep(-0.24,-0.15,bank)-0.45*smoothstep(0.06,0.18,bank);
    let tone = mix(frame.fog.rgb,frame.horizon.rgb,edge) * vec3<f32>(0.82,0.9,1.0);
    let sunset = mix(vec3<f32>(0.76,0.61,0.69),vec3<f32>(1.0),daylight());
    let cloud = tone*sunset*(0.76+0.37*edge);
    // At night the dense underside is darker than the wisps around it.
    let wisps = 1.-smoothstep(-0.2,0.65,field);
    let moonlit = mix(vec3<f32>(0.009,0.015,0.041),vec3<f32>(0.041,0.068,0.15),wisps)
        * night_sky_gain();
    let lining = (1.-smoothstep(0.,0.16,abs(field)))*max(dot(dir,frame.sun_dir.xyz),0.);
    var backlit = mix(cloud,moonlit,night()) + 0.3*frame.atmosphere.w
        + vec3<f32>(0.60,0.32,0.105)*lining*frame.ridge_sun.w;
    if frame.photo_gain.w > 0. && mask.opacity > 0. {
        // Probe the sun-facing side of the drifting volume above the
        // visible cloud base. Dense columns screen the direct component.
        let sun = frame.sun_dir.xyz;
        let base = frame.camera_pos.xz + dir.xz * (max(0., 4100. - frame.camera_pos.y) / dir.y)
            - frame.cloud_sheet.xy;
        let step_sun = sun.xz * (140. / max(0.24, sun.y));
        let near = ridge_noise(cloud_uv(base + step_sun));
        let far = ridge_noise(cloud_uv(base + 2. * step_sun));
        let column = max(0., 0.64 * near + 0.36 * far + 1.35 * (cover - 0.5) + 0.2);
        let transmission = exp(-1.65 * column);
        let silver = pow(max(0., dot(dir, sun)), 12.) * (1. - mask.density);
        backlit *= mix(vec3<f32>(0.69,0.75,0.84), vec3<f32>(1.09), transmission);
        backlit += frame.sun_light.rgb * transmission * silver * 0.58;
    }
    let ivory = mix(vec3<f32>(0.62,0.44,0.48),vec3<f32>(1.,0.86,0.68),step(0.42,edge));
    return mix(sky,mix(backlit,ivory,diorama()*0.68),mask.opacity);
}

// Preserve colour separation in shade, but let overcast conditions cool
// and desaturate every material together. Exposure comes from global light.
// Split the light on the surfaces themselves, before fog and lamps.
// Compress only bright channels so shaded snow keeps its blue detail.
fn face_light(color: vec3<f32>, exposure: f32) -> vec3<f32> {
    let gold = frame.ridge_sun.w;
    let shade = mix(vec3<f32>(0.54,0.76,1.12),vec3<f32>(0.80,0.51,1.18),gold);
    let key = mix(vec3<f32>(1.23,1.075,0.82),vec3<f32>(1.55,0.90,0.50),gold);
    let lit = smoothstep(0.06,0.70,exposure);
    let tint = mix(shade,key,lit);
    let fill = mix(vec3<f32>(0.009,0.014,0.047),vec3<f32>(0.033,0.009,0.060),gold);
    // The global weather exposure already dims the whole scene. Return
    // some warm light only where the projected sheet leaves an opening.
    let opening = frame.cloud_sheet.z*frame.atmosphere.x*lit;
    let shaft = vec3<f32>(1.,0.68,0.28)*opening;
    let graded = color*(tint+shaft) + 0.13*shaft + fill*(1.-lit);
    let excess = max(graded-vec3<f32>(0.74),vec3<f32>(0.));
    let rolled = graded-excess+excess/(1.+3.85*excess);
    return mix(color,rolled,frame.ridge_shade.w*(1.-smoothstep(1.,2.,frame.sun_dir.w)));
}

fn ridge_tone(color: vec3<f32>) -> vec3<f32> {
    let value = dot(color,vec3<f32>(0.213,0.715,0.072));
    let cool = mix(color,value*vec3<f32>(0.70,0.87,1.06),0.40*frame.atmosphere.x);
    return cool*frame.atmosphere.y*frame.night.surface*mix(vec3<f32>(1.0),vec3<f32>(0.14,0.22,0.42),night())
        + frame.atmosphere.w*(color+0.10);
}

fn ridge_haze(color: vec3<f32>, dist: f32) -> vec3<f32> {
    // Leave the immediate path clear. Distant silhouettes pass through
    // a cooler middle range before approaching the luminous horizon.
    let depth = 1.-exp(-max(0.,dist-85.)*frame.ridge_mist.w);
    let haze = mix(frame.ridge_mist.rgb,frame.ridge_rim.rgb,0.62*depth*depth);
    let lilac = mix(vec3<f32>(0.23,0.23,0.52),vec3<f32>(0.66,0.57,0.87),depth);
    return mix(mix(color,haze,0.84*depth),lilac,diorama()*0.74*depth);
}

// x young growth, y summer drought, z autumn colour, w dormancy.
// Zero weights preserve the original summer palette in other modes.
fn season_at(h: f32) -> vec4<f32> {
    let band = clamp((h-1000.)/500.,0.,3.);
    let i = min(u32(band),2u);
    return mix(frame.seasons[i],frame.seasons[i+1u],band-f32(i));
}

fn pasture(s: vec4<f32>) -> vec3<f32> {
    let growth = mix(vec3<f32>(1.),vec3<f32>(0.74,1.24,0.78),s.x);
    let hay = mix(growth,vec3<f32>(1.53,0.95,0.63),s.y);
    let gold = mix(hay,vec3<f32>(1.48,0.65,0.51),s.z);
    return mix(gold,vec3<f32>(0.91,0.65,1.02),s.w);
}

fn canopy(s: vec4<f32>, broadleaf: f32, variation: f32) -> vec3<f32> {
    let evergreen = mix(vec3<f32>(1.),vec3<f32>(0.71,0.79,1.01),s.w)
        + vec3<f32>(0.16,0.22,0.04)*s.x + vec3<f32>(0.16,-0.05,-0.12)*s.y;
    let shoot = mix(vec3<f32>(1.),vec3<f32>(1.34,1.62,0.74),s.x);
    let copper = mix(vec3<f32>(4.9,0.53,0.19),vec3<f32>(3.6,1.28,0.27),variation);
    let leaves = mix(shoot,copper,s.z);
    return mix(evergreen,mix(leaves,vec3<f32>(1.19,0.54,0.54),s.w),broadleaf);
}

// In Adventure the bands include seasonal snow. Adding the decorative
// high-altitude cap again would paint bare summer rock white.
fn background_snow(cover: f32) -> f32 {
    return select(cover, 0., frame.cloud_sheet.w > 3.5);
}

// Interpolate adjacent altitude bands. Other modes keep their weather line.
fn snow_cover(height: f32) -> f32 {
    if frame.cloud_sheet.w < 0.5 {
        return smoothstep(-55.,65.,height-frame.atmosphere.z);
    }
    let level = clamp((height-600.)/200.,0.,15.);
    let i = min(u32(level),14u);
    let j = i+1u;
    return mix(frame.snowpack[i/4u][i%4u],frame.snowpack[j/4u][j%4u],level-f32(i));
}

// Rocks and trails follow the same seasonal cover as the surrounding terrain.
fn alpine_pack(height: f32) -> f32 {
    return max(snow_cover(height),background_snow(smoothstep(2780.,2890.,height)));
}

fn snow_palette(day: f32, warm: vec3<f32>, illumination: f32) -> vec3<f32> {
    let blue = mix(vec3<f32>(0.14,0.15,0.255),vec3<f32>(0.29,0.395,0.57),day);
    return mix(blue,warm,clamp(illumination,0.,1.));
}

// Patches spread from sheltered pockets. Both endpoints stay exact.
fn settling_snow(height: f32, north: f32, fleck: f32) -> f32 {
    let cover = snow_cover(height);
    let pocket = clamp(0.25*fleck+0.12*north,-0.26,0.26);
    return smoothstep(0.26,0.74,cover+pocket);
}

// The same world-space grid as footprints.rs. No geometry to float above
// a slope or fight the depth buffer when a more detailed tile arrives.
struct SnowPrint {
    position_axis: vec4<f32>,
    // left/right, least snow cover since contact, remaining depth, hoof (1), wet sole (2) or negative previous boot index
    imprint: vec4<f32>,
}
struct SnowTracks {
    cells: array<vec4<u32>,576>,
    marks: array<SnowPrint,192>,
    poles: array<vec4<u32>,48>,
}
@group(0) @binding(9) var<uniform> tracks: SnowTracks;

fn track_relief(world: vec3<f32>, n: vec3<f32>, pixel: f32, snow: f32,
               permanent: f32, pocket: f32, path: f32, stone: f32) -> vec3<f32> {
    let area = frame.print_region;
    let cell = (world.xz-area.xy)*area.z;
    if pixel > 0.32 || any(cell < vec2<f32>(0.)) || any(cell >= vec2<f32>(48.)) {
        return vec3<f32>(1.);
    }
    let i = u32(cell.y)*48u + u32(cell.x);
    var ids = tracks.cells[i/4u][i%4u];
    var shade = 0.;
    var damp = 0.;
    var mud = 0.;
    var rim = 0.;
    for (var k = 0; k < 4 && ids != 0u; k++) {
        let id = ids & 255u;
        ids = ids >> 8u;
        let mark = tracks.marks[id-1u];
        let offset = world.xz-mark.position_axis.xy;
        let m = mark.imprint;
        if m.w < 0. {
            let prev = tracks.marks[u32(-m.w)-1u];
            let line = prev.position_axis.xy-mark.position_axis.xy;
            let t = clamp(dot(offset,line)/max(dot(line,line),0.0001),0.,1.);
            let d = length(offset-line*t);
            let fresh = smoothstep(0.48,0.95,min(m.y,prev.imprint.y));
            let trench = fresh*min(m.z,prev.imprint.z)*smoothstep(0.2,0.8,snow);
            let width = 0.086+0.068*fresh;
            shade = max(shade,0.52*trench*(1.-smoothstep(0.04,width,d)));
            rim = max(rim,0.76*trench*(1.-smoothstep(0.,0.05,abs(d-width))));
        }
        let packed_tip = tracks.poles[(id-1u)/4u][(id-1u)%4u];
        if packed_tip != 0u {
            let mm = vec2<i32>(bitcast<i32>(packed_tip << 16u) >> 16u,bitcast<i32>(packed_tip) >> 16u);
            let d = length(offset-vec2<f32>(mm)*0.001);
            let fresh = smoothstep(0.48,0.95,min(m.y,snow_cover(world.y)));
            let hole = fresh*m.z*smoothstep(0.18,0.75,snow);
            let blur = clamp(pixel*0.55,0.006,0.028);
            shade = max(shade,hole*(1.-smoothstep(0.029-blur,0.029+blur,d)));
            rim = max(rim,hole*(1.-smoothstep(0.,0.012+blur,abs(d-0.042))));
        }
        if dot(offset,offset) > 0.0484 { continue; }
        let initial = max(permanent,smoothstep(0.26,0.74,m.y+pocket));
        let cover = mix(min(snow,initial),min(snow_cover(world.y),m.y),path);
        let wet = m.w > 1.5;
        if !wet && cover < 0.15 { continue; }
        // Measure the sole along the slope. Mirror its arch and outer
        // edge between feet, retaining a narrower heel and a broad toe.
        let axis = mark.position_axis.zw;
        let up = max(n.y,0.25);
        let forward = normalize(vec3<f32>(axis.x,-dot(n.xz,axis)/up,axis.y));
        let delta = vec3<f32>(offset.x,-dot(n.xz,offset)/up,offset.y);
        let x = m.x*dot(delta,cross(n,forward));
        let y = dot(delta,forward);
        let drift = dot(delta.xz,frame.wind.xy)*0.075;
        let depth = smoothstep(0.,1.,m.z)*smoothstep(0.15,0.68,cover);
        var edge: f32;
        var aa: f32;
        var relief: f32;
        if !wet && m.w > 0.5 {
            // Two tapered toes pointing along the trail. Keep the split
            // legible at the low viewing angle of the chase camera.
            let scale = 1. + 0.62*smoothstep(0.009,0.065,pixel);
            let tip = smoothstep(-0.06,0.065,y/scale);
            let toe = abs(x)/scale - mix(0.037,0.022,tip);
            edge = length(vec2<f32>(toe/mix(0.028,0.014,tip),y/(0.088*scale)));
            aa = clamp(14.*pixel/scale+0.18*(1.-m.z),0.08,0.91);
            relief = 1.48;
        } else {
            let toe = length(vec2<f32>(x+0.004,y-0.055)/vec2<f32>(0.062,0.099));
            let heel = length(vec2<f32>(x-0.004,y+0.092)/vec2<f32>(0.048,0.062));
            let arch = length(vec2<f32>(x-0.016,y+0.032)/vec2<f32>(0.032,0.079));
            edge = min(min(toe,heel),arch+0.45*(1.-m.z));
            aa = clamp(8.*pixel+0.18*(1.-m.z),0.07,0.92);
            let tread = smoothstep(-0.55,0.45,cos(205.*(y-0.47*abs(x)))) *
                (1.-smoothstep(0.008,0.03,pixel))*m.z;
            relief = 0.78+0.22*tread;
        }
        edge += (1.-m.z)*(0.18+drift);
        let hollow = (1.-smoothstep(1.-aa,1.+aa,edge))*relief;
        if m.w>2.5 {
            let soil=m.z*(1.-smoothstep(0.24,0.82,stone))*(1.-smoothstep(0.04,0.24,snow));
            mud=max(mud,soil*hollow);
            rim=max(rim,soil*0.58*(1.-smoothstep(0.,0.17+aa,abs(edge-1.09))));
            continue;
        }
        if wet {
            damp = max(damp,m.z*hollow*smoothstep(0.1,0.65,stone)*(1.-smoothstep(0.04,0.3,snow)));
            continue;
        }
        shade = max(shade,depth*hollow);
        let sun = clamp(0.63+5.*dot(delta,frame.sun_dir.xyz),0.15,1.);
        rim = max(rim,sun*depth*(1.-smoothstep(0.,0.23+aa,abs(edge-1.08))));
    }
    let fade = 1.-smoothstep(0.065,0.32,pixel);
    return vec3<f32>(1.+0.19*rim*fade)-vec3<f32>(0.59,0.49,0.36)*shade*fade-vec3<f32>(0.52,0.47,0.4)*damp*fade-vec3<f32>(0.42,0.56,0.64)*mud*fade;
}

// Wood, scree, bare rock and ice share one filtered survey sample.
fn surface_cover(world: vec3<f32>) -> vec4<f32> {
    let uv = (world.xz-frame.cover.xy)*frame.cover.z;
    if frame.cover.z <= 0. || any(uv < vec2<f32>(0.)) || any(uv > vec2<f32>(1.)) { return vec4<f32>(0.); }
    return textureSampleLevel(land_cover,ortho_sampler,uv,0.);
}

// Keep the underlying light, ice fissures and snow colour in the tread.
// Fresh powder almost fills the shallow depression of the packed path.
fn snow_tread(base: vec3<f32>, earth: vec3<f32>, snow: f32, fresh: f32) -> vec3<f32> {
    return mix(earth,base*mix(0.84,0.95,fresh),snow);
}

fn ridge_path(light: f32) -> vec3<f32> {
    let earth = mix(vec3<f32>(0.30,0.15,0.094),vec3<f32>(0.68,0.43,0.19),daylight());
    let wet = earth*(1.0-0.34*frame.pad1.w);
    return ridge_tone(wet*(0.57+0.43*light));
}

// Shared by the ground mask and its distant continuation on bare slopes.
fn trail_soil(light: f32, wear: f32) -> vec3<f32> {
    return ridge_path(light) * vec3<f32>(0.72, 0.86, 1.12) * (1. + 0.14 * wear);
}

// Sky gradient in a direction, without the sun. Below the horizon it turns
// from the horizon colour to the preset's haze colour.
fn sky_gradient(dir: vec3<f32>) -> vec3<f32> {
    // A clear mountain sky deepens quickly above the bright horizon.
    let falloff = select(mix(4.5, 1.5, frame.atmosphere.x), 1.5, cretes());
    let horizon_t = pow(clamp(1.0 - dir.y, 0.0, 1.0), falloff);
    let above = mix(frame.zenith.rgb, frame.horizon.rgb, horizon_t);
    return mix(above, frame.fog.rgb, smoothstep(0.0, 0.25, -dir.y));
}

// Haze colour seen in a direction: the sky behind, warmed toward the sun
// (design: horizon colour mixed with the sun's by pow(max(dot(view, sun), 0), 8) · 0.5).
fn haze_color(dir: vec3<f32>) -> vec3<f32> {
    if cretes() { return ridge_sky(dir); }
    let toward_sun = pow(max(dot(dir, normalize(frame.sun_dir.xyz)), 0.0), 8.0) * 0.5 * frame.disc.w;
    return mix(sky_gradient(dir), frame.disc.rgb, toward_sun);
}

// Height fog: σ0 = 4.5e-5 m⁻¹, scale height 1600 m, base 1500 m; denser
// under cloud, rain, snow or fog (US-30, `frame.weather.x`, 0 when clear).
// US-35: the visibility's extinction (Koschmieder, `frame.wind.w`) by the
// maximum of the two.
fn fog_amount(world: vec3<f32>) -> f32 {
    let sigma_h = 4.5e-5 * exp(-(world.y - 1500.0) / 1600.0) * (1.0 + frame.weather.x);
    let sigma = max(sigma_h, frame.wind.w);
    return clamp(1.0 - exp(-distance(world, frame.camera_pos.xyz) * sigma), 0.0, 0.92);
}

// A soft projection on the mist, centred on the shadow of the eye.
// Its apparent size contracts with distance while the glory stays angular.
fn brocken(mist: vec3<f32>, dir: vec3<f32>, height: f32, light: f32) -> vec3<f32> {
    let sun = frame.sun_dir.xyz;
    if height < -80.0 {
        return mist;
    }
    let clear = (1.-smoothstep(0.28,0.87,frame.atmosphere.x))*(1.-clamp(frame.weather.y,0.,1.));
    let beam = light*clear*smoothstep(0.015,0.12,sun.y)*smoothstep(-80.,30.,height);
    if beam <= 0. || sun.y >= 0.98 { return mist; }
    let axis = -sun;
    let right = normalize(cross(vec3<f32>(0.,1.,0.),axis));
    let up = cross(axis,right);
    let xy = vec2<f32>(dot(dir,right),dot(dir,up))/dot(axis,dir);
    let radius = length(xy);
    let range = max(height,0.)/sun.y;
    let scale = mix(0.123,0.032,smoothstep(0.,1350.,range));
    let p = vec2<f32>(abs(xy.x),-xy.y)/scale;
    let seated = frame.cloud_sheet.w == 3. || frame.cloud_sheet.w == 5.;
    let head = length(p*vec2<f32>(1.16,1.))-0.106;
    let torso = length((p-vec2<f32>(0.,0.35))*vec2<f32>(1.,0.46))-0.146;
    let arm = length(p-vec2<f32>(0.14+0.12*p.y,clamp(p.y,0.18,0.57)))-0.055;
    let leg = length(p-vec2<f32>(0.10,clamp(p.y,0.58,1.06)))-0.075;
    let body = min(min(head,torso),min(arm,select(leg,1.,seated)));
    let blur = 0.046+0.075*smoothstep(30.,800.,range);
    let shadow = (1.-smoothstep(-blur,blur,body))*(1.-smoothstep(350.,1850.,range));
    let ring = (radius-0.078)/0.044;
    let outer = (radius-0.142)/0.037;
    let halo = bow_spectrum(ring+0.5)*(1.-smoothstep(0.22,0.86,abs(ring)))
        + 0.36*bow_spectrum(outer+0.5)*(1.-smoothstep(0.18,0.86,abs(outer)));
    let glow = 0.12*(1.-smoothstep(0.,0.14,radius));
    return (mist+beam*(0.26*halo+glow))*(1.-0.68*beam*shadow);
}

// Intersect the actual sight line with a soft inversion layer. Integrating
// the sloping top analytically keeps even a thin rim smooth at low angles.
fn inversion(world: vec3<f32>) -> vec4<f32> {
    let eye = frame.camera_pos.xyz;
    let top = frame.valley.x;
    let density = frame.valley.y;
    let delta = world-eye;
    let dist = length(delta);
    if density < 0.00001 || min(eye.y,world.y) > top+220. || dist < 1. {
        return vec4<f32>(0.);
    }
    let dir = delta/dist;
    // Sample at the layer crossing, blending towards a nearby probe for
    // nearly horizontal rays and for observers inside the mist.
    let slope = max(abs(dir.y),0.001);
    let entry = max(0.,(eye.y-top-220.)/slope);
    let span = min(max(dist-entry,0.),4500.);
    if span <= 0. { return vec4<f32>(0.); }
    let probe = min(span*0.68, min(210./slope,1500.));
    let horizon = smoothstep(4500.,15500.,entry+probe);
    let p = (eye.xz+dir.xz*(entry+probe)-frame.valley.zw)*0.00165;
    let hills = ridge_noise(p);
    let q = p*2.83+vec2<f32>(17.3,1.9)+0.4*hills;
    let folds = ridge_noise(q);
    let wisps = ridge_noise(p*8.15+vec2<f32>(5.4,28.)+folds*0.47);
    // ridge_noise is signed. Keep extinction positive even in the troughs.
    let field = (0.54*hills+0.31*folds+0.15*wisps)*(1.-horizon);
    var crest = top+field*150.;
    if frame.photo_gain.w > 0. {
        // Two slower eddies peel off the top of the moving inversion.
        // Follow the accumulated wind so a gust never resets their phase.
        let eddy = ridge_noise(p*4.9+0.002*frame.valley.zw+0.67*folds);
        let tongue = smoothstep(-0.15,0.65,0.72*eddy+0.48*wisps+0.34*hills);
        crest += (98.*tongue-16.)*(1.-horizon);
    }
    let start = eye.y+entry*dir.y;
    let end = start+span*dir.y;
    // Integral of a linear density ramp across the upper 140 metres.
    let h = vec2<f32>(crest+70.)-vec2<f32>(start,end);
    let ramp = clamp(h,vec2<f32>(0.),vec2<f32>(140.));
    let area = ramp*ramp/280.+max(h-140.,vec2<f32>(0.));
    let filled = select(abs(area.y-area.x)/max(abs(start-end),0.001),
        ramp.x/140., abs(start-end)<0.1);
    let veil = (1.-horizon)*(1.-exp(-density*span*filled*(1.+0.46*field)));
    let above = smoothstep(-160.,210.,eye.y-top);
    let facing = max(dot(dir,frame.sun_dir.xyz),0.);
    let light = smoothstep(-0.15,0.22,frame.sun_dir.y);
    let warm = (1.-smoothstep(0.02,0.42,frame.sun_dir.y))*(1.-night());
    // A neighbouring sample towards the sun shades the lee of each billow.
    let rim = folds-ridge_noise(q+0.39*frame.sun_dir.xz);
    let contour = clamp(0.52+0.66*field+0.32*rim+0.09*wisps,0.,1.);
    let shade = mix(vec3<f32>(0.035,0.046,0.09),vec3<f32>(0.44,0.54,0.75),light);
    let highlight = mix(vec3<f32>(0.11,0.13,0.22),vec3<f32>(1.,0.99,0.97),light);
    let sunlit = mix(highlight,vec3<f32>(1.,0.64,0.39),warm*(0.34+0.50*facing));
    let relief = mix(0.38,contour,above);
    let color = mix(shade,sunlit,relief)*(1.-0.31*frame.atmosphere.x)*frame.night.sky+0.25*frame.atmosphere.w;
    return vec4<f32>(color,veil);
}

// Clip the sight line to the upper layer and the first visible surface.
// Accumulate optical thickness and its first moment for a single lighting
// probe. All passes, including stellar visibility, use the same extinction.
fn summit_volume(world: vec3<f32>) -> vec3<f32> {
    let deck = frame.summit_deck;
    let eye = frame.camera_pos.xyz;
    let strength = deck.z*(1.-smoothstep(1.,2.,frame.sun_dir.w));
    if strength <= 0. || frame.valley.x <= 0. { return vec3<f32>(0.); }
    let distance_m = length(world-eye);
    let dir = (world-eye)/max(distance_m,0.01);
    let slope = select(-1.,1.,dir.y>=0.)*max(abs(dir.y),0.00001);
    let cuts = (deck.x-eye.y+vec2<f32>(-deck.y,deck.y))/slope;
    let start = max(45.,min(cuts.x,cuts.y));
    let exit_m = min(7800.,max(cuts.x,cuts.y));
    let end = min(distance_m,exit_m);
    if end <= start { return vec3<f32>(0.); }
    // Anchor slices to the cloud, not the surface behind it. Only the
    // final slice changes thickness where a ridge cuts the volume.
    let stride = (exit_m-start)/deck.w;
    let detail = 1.-smoothstep(360.,1400.,stride);
    var volume = vec3<f32>(0.);
    for (var i = 0u; i < u32(deck.w); i++) {
        let a = start+f32(i)*stride;
        if a >= end { break; }
        let width = min(stride,end-a);
        let t = a+0.5*width;
        let pos = eye+dir*t;
        let p = (pos.xz-frame.valley.zw*1.6)*0.00115;
        let bank = ridge_noise(p);
        let z = (pos.y-deck.x)/deck.y;
        var fold = 0.;
        if detail > 0. { fold = detail*ridge_noise(p*3.4+vec2<f32>(z,bank)); }
        var height = z-0.42*bank-0.16*fold;
        var cap = 0.;
        if frame.photo_gain.w > 0. && frame.lake_grid.z > 0. && pos.y > 2250. {
            // Orographic cloud hugs the *fixed* high ground. The unsteady
            // part of its thickness follows the advected cloud field.
            let uv = (pos.xz-frame.lake_grid.xy)*frame.lake_grid.z+0.5*frame.lake_grid.w;
            if all(uv>vec2<f32>(0.)) && all(uv<vec2<f32>(1.)) {
                let relief = textureSampleLevel(lake_relief,horizon_sampler,uv,0.).rg;
                let terrain = dot(relief,vec2<f32>(6528.,25.5));
                let gap = pos.y-terrain;
                let crest = smoothstep(2320.,2850.,terrain)*smoothstep(0.18,0.72,frame.atmosphere.x);
                cap = crest*(1.-smoothstep(48.,310.,abs(gap-94.-66.*fold)));
                height = mix(height,(gap-110.)/260.-0.3*bank,0.74*cap);
            }
        }
        let body = (1.-smoothstep(0.05,0.64,abs(height)))
            *(1.-smoothstep(0.72,1.,abs(z)));
        let gaps = smoothstep(-0.31,0.39,bank+0.38*fold+0.32*frame.atmosphere.x+0.42*cap);
        let mass = width*body*gaps*smoothstep(45.,320.,t)*(1.-smoothstep(4100.,7800.,t));
        volume += mass*vec3<f32>(1.,t,height+0.24*fold);
    }
    return vec3<f32>(0.88*(1.-exp(-volume.x*strength)),volume.yz/max(0.0001,volume.x));
}

fn valley_cloud(world: vec3<f32>) -> vec4<f32> {
    let low = inversion(world);
    let upper = summit_volume(world);
    return vec4<f32>(low.rgb, low.a+(1.-low.a)*upper.x);
}

// Precipitation hangs below broken clouds and leans with the wind.
// Integrate only up to the visible surface, with a soft end to each slice
// so a ridge entering the shower always occludes the rain behind it.
fn rain_shafts(color: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
    let rain = frame.weather.w*(1.-abs(frame.weather.y-1.));
    if frame.photo_gain.w <= 0. || rain <= 0. || frame.valley.x <= 0. { return color; }
    let delta = world-frame.camera_pos.xyz;
    let dist = length(delta);
    if dist < 340. { return color; }
    let ray = delta/dist;
    let base = frame.summit_deck.x-0.32*frame.summit_deck.y;
    let shear = frame.wind.xy/max(4.,frame.wind.z);
    var depth = 0.;
    var start = 340.;
    for (var i = 0; i < 6; i++) {
        if start >= dist { break; }
        let span = 570.+230.*f32(i);
        let width = min(dist-start,span);
        let pos = frame.camera_pos.xyz+ray*(start+0.5*width);
        let fall = base-pos.y;
        let layer = smoothstep(-190.,130.,fall)*(1.-smoothstep(1420.,2310.,fall));
        if layer > 0. {
            let point = pos.xz-1.6*frame.valley.zw-shear*(0.24*fall);
            let p = point*0.00115;
            let bank = ridge_noise(p);
            let sheet = smoothstep(0.08,0.62,bank+0.21*frame.atmosphere.x);
            let streak = ridge_noise(p*vec2<f32>(7.1,10.3)+0.4*bank);
            depth += width*layer*sheet*(0.82+0.34*streak);
        }
        start += span;
    }
    let shaft = mix(vec3<f32>(0.018,0.026,0.055)*frame.night.sky,frame.ridge_mist.rgb*0.68,daylight());
    return mix(color,shaft+0.17*frame.atmosphere.w,0.66*(1.-exp(-0.00052*rain*depth)));
}

fn through_valley(source: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
    let color = rain_shafts(source,world);
    let low = inversion(world);
    let upper = summit_volume(world);
    var mist = low;
    if upper.x > 0.0001 {
        let eye = frame.camera_pos.xyz;
        let ray = normalize(world-eye);
        let sun = frame.sun_dir.xyz;
        let point = eye+ray*upper.y;
        let light = smoothstep(-0.12,0.21,sun.y);
        let gold = frame.ridge_rim.w;
        let facing = smoothstep(0.39,1.,dot(ray,sun));
        let shade = mix(vec3<f32>(0.035,0.05,0.11),vec3<f32>(0.34,0.47,0.71),light);
        let pearl = mix(vec3<f32>(1.,0.98,0.90),vec3<f32>(1.,0.54,0.29),gold);
        var beam = 0.;
        if sun.y > 0. && frame.atmosphere.x < 0.96 {
            beam = sun_visibility(point,vec3<f32>(0.,1.,0.),sun)
                *smoothstep(0.,0.09,sun.y)*(1.-smoothstep(0.66,0.96,frame.atmosphere.x));
        }
        let lit = (0.43+0.39*beam)*smoothstep(-0.42,0.35,upper.z);
        let cloud = mix(shade,pearl,lit*(1.-night()))*frame.night.sky+0.22*frame.atmosphere.w;
        let shafts = sun_air(cloud,ray,upper.y);
        let paint = mix(cloud,shafts,0.54*beam)+pearl*beam*facing*(0.07+0.11*gold);
        let alpha = low.a+(1.-low.a)*upper.x;
        // From below the inversion lies in front of the upper cloud.
        let front = smoothstep(frame.valley.x-100.,frame.valley.x+180.,eye.y);
        let share = upper.x*mix(1.-low.a,1.,front)/alpha;
        mist = vec4<f32>(mix(low.rgb,paint,share),alpha);
    }
    // Stars also sample valley_cloud in the vertex stage. Keep the shadow
    // map lookup here, in the fragment-only compositing path.
    if frame.cloud_sheet.w > 1.5 && mist.a > 0.015 && frame.sun_dir.y > 0.015 {
        let eye = frame.camera_pos.xyz;
        let dir = normalize(world-eye);
        let sun = frame.sun_dir.xyz;
        if dot(-sun,dir) > 0.94 {
            let beam = sun_visibility(eye,vec3<f32>(0.,1.,0.),sun);
            let projected = brocken(mist.rgb,dir,eye.y-frame.valley.x,beam);
            return mix(color,projected,mist.a);
        }
    }
    return mix(color,mist.rgb,mist.a);
}

struct SkyOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) ray: vec3<f32>,
}

@vertex
fn vs_sky(@builtin(vertex_index) vertex_index: u32) -> SkyOut {
    let positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0),
    );
    var out: SkyOut;
    let xy = positions[vertex_index];
    out.clip = vec4<f32>(xy, 0.999, 1.0);
    out.ray = (frame.sky_rays * vec4<f32>(xy, 1., 0.)).xyz;
    return out;
}

// Only airborne. Each small cloud forms at the downwind top of its column.
// Trace soft billows against the sky, with a flatter, shaded cloud base.
fn convective_clouds(color: vec3<f32>, ray: vec3<f32>) -> vec3<f32> {
    var sky = color;
    for (var i = 0u; i < 3u; i++) {
        let cloud = frame.thermal_clouds[i];
        if cloud.w <= 0. { break; }
        let rel = cloud.xyz - frame.camera_pos.xyz;
        let depth = dot(rel,ray);
        let radius = 54. + 93.*cloud.w;
        let delta = depth*ray - rel;
        if depth <= 0. || dot(delta,delta) > 2.56*radius*radius { continue; }
        let p = delta / radius;
        let seed = cloud.xz * 0.003;
        let texture = ridge_noise(seed+p.xz*4. + p.y*3.) * 0.12
                    + ridge_noise(seed+p.xz*13. + p.y*11.) * 0.05;
        let main = length(p * vec3<f32>(1.16,1.56,1.24)) - 0.82;
        let west = length((p+vec3<f32>(0.52,0.07,0.15))*vec3<f32>(0.9,1.45,1.)) - 0.52;
        let east = length(p-vec3<f32>(0.42,0.04,0.25)) - 0.46;
        let edge = max(min(main,min(east,west)) - texture, -p.y-0.31-texture*0.34);
        let normal = normalize(p - ray * sqrt(max(0.01,-edge)));
        let light = smoothstep(-0.74,0.83,dot(normal,frame.sun_dir.xyz)+p.y*0.76);
        let tint = mix(vec3<f32>(0.49,0.57,0.68),vec3<f32>(1.0,0.98,0.94),light+texture*0.25);
        let opacity = (1.-smoothstep(-0.10,0.07,edge)) * (0.52+0.38*cloud.w);
        sky = mix(sky,tint*frame.night.sky,opacity);
    }
    return sky;
}

// Above the ridges a clear patch quickly deepens to indigo, even on a
// partly cloudy night. Keep the terrain's fog colour at the horizon.
fn sky_background(dir: vec3<f32>) -> vec3<f32> {
    var base: vec3<f32>;
    if cretes() { base = ridge_sky(dir); } else { base = sky_gradient(dir); }
    let dark = (1.-smoothstep(-0.22,-0.065,frame.sun_dir.y))*smoothstep(-0.03,0.09,dir.y);
    if dark <= 0. { return base; }
    let rim = exp(-7.*max(0.,dir.y));
    let blue = mix(vec3<f32>(0.002,0.004,0.018),vec3<f32>(0.053,0.082,0.17),rim);
    return mix(base,blue*night_sky_gain()+0.30*frame.atmosphere.w,dark);
}

@fragment
fn fs_sky(in: SkyOut) -> @location(0) vec4<f32> {
    let dir = normalize(in.ray);
    let background = sky_background(dir) + milky_way(dir) + meteor_streak(dir);
    if frame.film.w == 1. {
        // An imaginary eclipse over the southern ridge. The two disks are
        // in world space so the camera can look away during totality.
        let axis = normalize(vec3<f32>(0.,0.54,-1.));
        let travel = frame.film.y;
        let r = distance(axis,dir);
        let shade = distance(dir,normalize(axis+vec3<f32>(travel*0.21,0.,0.)));
        let daylight = smoothstep(0.,0.77,abs(travel));
        let face = 1.-smoothstep(0.062,0.065,r);
        let moon = 1.-smoothstep(0.064,0.067,shade);
        let ray = atan2(dir.y-axis.y,dir.x);
        let stream = 0.7+0.18*sin(ray*5.)+0.12*cos(ray*13.);
        let corona = exp(-max(0.,r-0.064)*29.*stream)+0.14*exp(-r*4.);
        let bead = 1.-smoothstep(0.002,0.046,abs(travel-0.032));
        let rim = normalize(axis-vec3<f32>(0.064,0.,0.));
        let diamond = vec3<f32>(1.,0.82,0.47)*bead*exp(-distance(dir,rim)*31.);
        let light = diamond + vec3<f32>(1.,0.86,0.61)*face*2. + vec3<f32>(0.88,0.93,1.)*corona*(1.-daylight*0.62);
        let color = mix(background+light,background*0.13+vec3<f32>(0.003,0.005,0.012),moon*face+moon*(1.-face)*(1.-daylight));
        return vec4<f32>(through_valley(color,frame.camera_pos.xyz+dir*30000.),1.);
    }
    if cretes() {
        let sun = normalize(frame.sun_dir.xyz);
        let d = distance(sun,dir);
        let radius = 0.033+0.021*frame.ridge_rim.w;
        let disc = 1.-smoothstep(radius-0.002,radius+0.002,d);
        let halo = 1.-smoothstep(radius,0.42,d);
        let sky = high_clouds(background + frame.disc.rgb*(disc+0.58*halo*halo)*frame.disc.w,dir);
        return vec4<f32>(through_valley(rainbow(sun_air(convective_clouds(ridge_clouds(lunar_sky(sky,dir),dir),dir),dir,30000.),dir)+lightning(dir),frame.camera_pos.xyz+dir*30000.),1.0);
    }
    let sun = normalize(frame.sun_dir.xyz);
    let alignment = max(dot(dir, sun), 0.0);
    let disc = smoothstep(0.9992, 0.9997, alignment);
    let halo = pow(alignment, 64.0) * 0.45;
    var sky = background + frame.disc.rgb * (disc + halo) * frame.disc.w;
    sky = lunar_sky(sky,dir);
    if frame.cloud_sheet.w > 0.5 || frame.sun_dir.y < -0.035 || frame.moon.y > 0. { sky = ridge_clouds(sky,dir); }
    sky = convective_clouds(sky,dir);
    return vec4<f32>(through_valley(rainbow(sun_air(sky,dir,30000.),dir)+lightning(dir),frame.camera_pos.xyz+dir*30000.), 1.0);
}

struct TerrainIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
}

struct TerrainOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
}

@vertex
fn vs_terrain(in: TerrainIn) -> TerrainOut {
    var out: TerrainOut;
    out.clip = frame.view_proj * vec4<f32>(in.position, 1.0);
    out.world = in.position;
    out.normal = in.normal;
    return out;
}

// PNOA orthophotos (US-17). Each drawn terrain tile binds a grid of up to
// 6×6 WMTS tiles (layers of one texture array) and the constants that map its
// world position to WMTS pixels. See `pyren3d_terrain::ortho`.

struct OrthoTile {
    // sx (WMTS px per metre east), c1, c2, c3 (cubic in metres north).
    proj: vec4<f32>,
    // Reference world x, z and its WMTS pixel relative to the grid corner.
    origin: vec4<f32>,
    // cols, rows, zoom, 1 when enabled.
    grid: vec4<f32>,
    // layer (-1 none), dz, source origin x, y in grid pixels.
    primary: array<vec4<f32>, 36>,
    fallback: array<vec4<f32>, 36>,
    fade: array<vec4<f32>, 9>,
}

@group(1) @binding(0)
var<uniform> ortho: OrthoTile;
@group(1) @binding(1)
var ortho_tex: texture_2d_array<f32>;
@group(1) @binding(2)
var ortho_sampler: sampler;

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let low = c / 12.92;
    let high = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(high, low, c <= vec3<f32>(0.04045));
}

// Linear colour and coverage of one cell source at grid pixel `p`.
fn ortho_source(cell: vec4<f32>, p: vec2<f32>, ddx: vec2<f32>, ddy: vec2<f32>) -> vec4<f32> {
    if (cell.x < 0.0) {
        return vec4<f32>(0.0);
    }
    let span = 256.0 * exp2(cell.y);
    let uv = (p - cell.zw) / span;
    let texel = textureSampleGrad(ortho_tex, ortho_sampler, uv, i32(cell.x + 0.5), ddx / span, ddy / span);
    return vec4<f32>(srgb_to_linear(texel.rgb), texel.a);
}

// Photo colour (linear) and weight: coverage times the fade-in.
fn ortho_photo(world: vec3<f32>) -> vec4<f32> {
    let d = world.xz - ortho.origin.xy;
    let p = vec2<f32>(
        ortho.origin.z + d.x * ortho.proj.x,
        ortho.origin.w + d.y * (ortho.proj.y + d.y * (ortho.proj.z + d.y * ortho.proj.w)),
    );
    // Gradients of the continuous grid position: no seam at cell borders.
    let ddx = dpdx(p);
    let ddy = dpdy(p);
    if (ortho.grid.w < 0.5) {
        return vec4<f32>(0.0);
    }
    let cols = i32(ortho.grid.x);
    let rows = i32(ortho.grid.y);
    let cx = clamp(i32(floor(p.x / 256.0)), 0, cols - 1);
    let cy = clamp(i32(floor(p.y / 256.0)), 0, rows - 1);
    let index = cy * cols + cx;
    let primary = ortho.primary[index];
    if (primary.x < 0.0) {
        return vec4<f32>(0.0);
    }
    let top = ortho_source(primary, p, ddx, ddy);
    let start = ortho.fade[index / 4][index % 4];
    let now = frame.params.x;
    // The frame clock wraps hourly: a start in the future means long ago.
    var t = clamp((now - start) / 0.3, 0.0, 1.0);
    if (now < start) {
        t = 1.0;
    }
    if (t >= 1.0) {
        return top;
    }
    let under = ortho_source(ortho.fallback[index], p, ddx, ddy);
    // Weighted by coverage, so a fade from nothing does not darken.
    let a = mix(under.a, top.a, t);
    let rgb = (under.rgb * under.a * (1.0 - t) + top.rgb * top.a * t) / max(a, 1.0e-4);
    return vec4<f32>(rgb, a);
}

// Sun visibility from the shadow map, 1 lit .. 0 shadowed. Slope-scaled
// bias and a normal offset keep the lit slopes free of acne; the filter is
// 3×3 (or 2×2) hardware-filtered taps.
fn sun_visibility(world: vec3<f32>, n: vec3<f32>, sun: vec3<f32>) -> f32 {
    if (frame.shadow.x < 0.5) {
        return 1.0;
    }
    let ndl = clamp(dot(n, sun), 0.0, 1.0);
    let texel = frame.shadow.y;
    // A long grazing bias erases narrow shadows at sunset. Keep the
    // photo bias and limit the displacement on the painted slopes.
    let bias_scale = select(1.,0.64,cretes());
    let offset = world + n * texel * bias_scale * (0.6 + 1.4 * (1.0 - ndl));
    let clip = frame.light_view_proj * vec4<f32>(offset, 1.0);
    let ndc = clip.xyz / clip.w;
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0)) || ndc.z > 1.0) {
        return 1.0;
    }
    let tan_angle = min(sqrt(max(1.0 - ndl * ndl, 0.0)) / max(ndl, 0.05), 8.0);
    let bias_m = 0.5 + texel * 0.6 * tan_angle * bias_scale;
    let depth = ndc.z - bias_m * frame.shadow.w;
    let step = frame.shadow.z;
    var sum = 0.0;
    // The linear comparison sampler already blends four depth texels.
    // Keep the wider filters for photographic shading.
    if cretes() {
        return textureSampleCompareLevel(shadow_map, shadow_sampler, uv, depth);
    }
    if (frame.pad1.z > 0.5) {
        for (var y = -1; y <= 1; y = y + 1) {
            for (var x = -1; x <= 1; x = x + 1) {
                let o = vec2<f32>(f32(x), f32(y)) * step;
                sum = sum + textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o, depth);
            }
        }
        return sum / 9.0;
    }
    for (var i = 0; i < 4; i = i + 1) {
        let o = vec2<f32>(f32(i % 2) - 0.5, f32(i / 2) - 0.5) * step;
        sum = sum + textureSampleCompareLevel(shadow_map, shadow_sampler, uv + o, depth);
    }
    return sum * 0.25;
}

// Procedural surface detail (US-18): 3D gradient noise with its analytic
// derivatives, from world metres, so it does not swim and needs no texture.
fn hash33(p: vec3<f32>) -> vec3<f32> {
    var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx) * 2.0 - 1.0;
}

// x value (about -1..1), yzw gradient per lattice unit.
fn noise_d(x: vec3<f32>) -> vec4<f32> {
    let i = floor(x);
    let f = x - i;
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    let ga = hash33(i);
    let gb = hash33(i + vec3<f32>(1.0, 0.0, 0.0));
    let gc = hash33(i + vec3<f32>(0.0, 1.0, 0.0));
    let gd = hash33(i + vec3<f32>(1.0, 1.0, 0.0));
    let ge = hash33(i + vec3<f32>(0.0, 0.0, 1.0));
    let gf = hash33(i + vec3<f32>(1.0, 0.0, 1.0));
    let gg = hash33(i + vec3<f32>(0.0, 1.0, 1.0));
    let gh = hash33(i + vec3<f32>(1.0, 1.0, 1.0));
    let va = dot(ga, f);
    let vb = dot(gb, f - vec3<f32>(1.0, 0.0, 0.0));
    let vc = dot(gc, f - vec3<f32>(0.0, 1.0, 0.0));
    let vd = dot(gd, f - vec3<f32>(1.0, 1.0, 0.0));
    let ve = dot(ge, f - vec3<f32>(0.0, 0.0, 1.0));
    let vf = dot(gf, f - vec3<f32>(1.0, 0.0, 1.0));
    let vg = dot(gg, f - vec3<f32>(0.0, 1.0, 1.0));
    let vh = dot(gh, f - vec3<f32>(1.0, 1.0, 1.0));
    let k1 = vb - va;
    let k2 = vc - va;
    let k3 = ve - va;
    let k4 = va - vb - vc + vd;
    let k5 = va - vc - ve + vg;
    let k6 = va - vb - ve + vf;
    let k7 = -va + vb + vc - vd + ve - vf - vg + vh;
    let value = va + u.x * k1 + u.y * k2 + u.z * k3 + u.x * u.y * k4 + u.y * u.z * k5
        + u.z * u.x * k6 + u.x * u.y * u.z * k7;
    let grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga)
        + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg)
        + u.z * u.x * (ga - gb - ge + gf)
        + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
        + du * vec3<f32>(
            k1 + u.y * k4 + u.z * k6 + u.y * u.z * k7,
            k2 + u.z * k5 + u.x * k4 + u.z * u.x * k7,
            k3 + u.x * k6 + u.y * k5 + u.x * u.y * k7,
        );
    return vec4<f32>(value, grad);
}

// Bump (x, about -1..1) and the slope of the bumped surface (yzw, world
// gradient of the height in metres per metre) over three octaves of 6, 2.2
// and 0.8 m, each turned so their lattices do not line up. An octave fades
// out before it gets smaller than a few pixels, so nothing shimmers.
fn rock_bump(p: vec3<f32>, footprint: f32) -> vec4<f32> {
    let turn = mat3x3<f32>(
        vec3<f32>(0.00, 0.80, 0.60),
        vec3<f32>(-0.80, 0.36, -0.48),
        vec3<f32>(-0.60, -0.48, 0.64),
    );
    var rot = turn;
    var sum = vec4<f32>(0.0);
    let wavelengths = vec3<f32>(6.0, 2.2, 0.8);
    for (var i = 0; i < 3; i = i + 1) {
        let lambda = wavelengths[i];
        let weight = 1.0 - smoothstep(lambda * 0.2, lambda * 0.45, footprint);
        if (weight > 0.0) {
            let nd = noise_d(rot * p / lambda);
            // Height amplitude 0.12 λ: the slope does not depend on λ.
            let slope = transpose(rot) * nd.yzw * (0.12 * weight);
            sum = sum + vec4<f32>(nd.x * weight * (0.6 - 0.15 * f32(i)), slope);
        }
        rot = turn * rot;
    }
    return sum;
}

// Canopy-likeness of a photo colour (linear), with the PNOA starting
// thresholds of `pyren3d_terrain::vegetation::photo` (excess green, luma).
fn canopy_weight(linear: vec3<f32>) -> f32 {
    let c = pow(max(linear, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2)) * 255.0;
    let excess = 2.0 * c.g - c.r - c.b;
    let luma = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    return smoothstep(CANOPY_MIN_EXCESS_GREEN - 6.0, CANOPY_MIN_EXCESS_GREEN + 6.0, excess)
        * (1.0 - smoothstep(CANOPY_MAX_LUMA - 10.0, CANOPY_MAX_LUMA + 10.0, luma))
        * smoothstep(CANOPY_MIN_LUMA - 8.0, CANOPY_MIN_LUMA + 8.0, luma);
}

// A bright centre and a wider pool of light outside it. Both stay on
// the surfaces receiving the light, including on steep climbs.
fn headlamp_light(world: vec3<f32>, n: vec3<f32>) -> vec3<f32> {
    if frame.headlamps[0].w <= 0. { return vec3<f32>(0.); }
    var light = 0.;
    for (var i = 0u; i < 8u; i += 2u) {
        let lamp = frame.headlamps[i];
        if lamp.w <= 0. { break; }
        let delta = world-lamp.xyz;
        let d2 = dot(delta,delta);
        if d2 >= lamp.w*lamp.w || d2 < 0.04 { continue; }
        let aim = frame.headlamps[i+1u];
        let ray = delta * inverseSqrt(d2);
        let alignment = dot(ray,aim.xyz);
        let cone = 0.74*smoothstep(0.944,0.996,alignment) + 0.26*smoothstep(0.72,0.98,alignment);
        let falloff = (1.-smoothstep(0.20,1.,d2/(lamp.w*lamp.w))) / (1. + 0.017*d2);
        let facing = smoothstep(-0.15,0.42,-dot(n,ray));
        light += aim.w * cone * falloff * (0.25 + 0.75*facing);
    }
    return vec3<f32>(1.,0.96,0.84) * night() * min(light,0.84);
}

fn lantern_light(world: vec3<f32>) -> vec3<f32> {
    if frame.lantern.w == 0. {return vec3<f32>(0.);}
    let delta = world-frame.lantern.xyz;
    let d2 = dot(delta,delta);
    let strength = -frame.lantern.w*(1.-smoothstep(4.,25.,d2))/(1.+1.4*d2);
    return vec3<f32>(1.,0.68,0.31)*strength*mix(0.16,1.,night());
}

fn hearth_light(world: vec3<f32>) -> vec3<f32> {
    if frame.camp.w == 0. {return vec3<f32>(0.);}
    let delta = world-frame.camp.xyz;
    let d2 = dot(delta,delta);
    if d2>49. {return vec3<f32>(0.);}
    let t = frame.cover.w;
    let flicker = 1.+0.10*sin(t*12.)+0.07*sin(t*19.)+0.05*sin(t*7.);
    let strength = flicker*frame.camp.w*(1.-smoothstep(8.,49.,d2))/(1.+1.2*d2);
    return vec3<f32>(0.93,0.27,0.045)*strength;
}

fn camp_light(world: vec3<f32>) -> vec3<f32> {
    return hearth_light(world) + lantern_light(world);
}

fn lake_height(uv: vec2<f32>) -> f32 {
    let rg = textureSampleLevel(lake_relief,ortho_sampler,uv,0.).rg;
    return dot(rg,vec2<f32>(6528.,25.5));
}

// Separate spurs and gullies in the orthophoto without baking a second
// sun direction into it. Compare five samples of the same continuous DEM
// so a switch to a finer mesh cannot turn a ridge into a depression.
fn slope_relief(world: vec3<f32>, sunlit: f32) -> vec3<f32> {
    let grid = frame.lake_grid;
    let p = (world.xz - grid.xy) * grid.z + 0.5 * grid.w;
    let step_uv = vec2<f32>(60. * grid.z, 0.);
    let border = min(min(p.x, p.y), min(1. - p.x, 1. - p.y));
    if grid.z <= 0. || border < step_uv.x + 0.5 * grid.w { return vec3<f32>(1.); }
    let center = lake_height(p);
    let adjacent = vec4<f32>(lake_height(p + step_uv), lake_height(p - step_uv),
                             lake_height(p + step_uv.yx), lake_height(p - step_uv.yx));
    // Missing posts and clipped edges must not draw a bright rim.
    let valid = 1. - smoothstep(120., 210., max(max(abs(adjacent.x - center), abs(adjacent.y - center)),
                                              max(abs(adjacent.z - center), abs(adjacent.w - center))));
    let fade = smoothstep(step_uv.x, 2. * step_uv.x, border - 0.5 * grid.w) * valid;
    let rise = center - dot(adjacent, vec4<f32>(0.25));
    let spur = smoothstep(0., 18., rise) * (0.08 + 0.13 * sunlit);
    let hollow = smoothstep(0., 15., -rise) * (0.24 - 0.09 * sunlit);
    return vec3<f32>(1.) + fade * (spur - hollow * vec3<f32>(1., 0.92, 0.76));
}

// Intersect the reflected ray with the base DEM. Logarithmic steps keep
// the far shore and the skyline in range without a second scene pass.
fn lake_view(world: vec3<f32>, ray: vec3<f32>, spread: f32) -> vec3<f32> {
    let grid = frame.lake_grid;
    let sun = frame.sun_dir.xyz;
    let origin = (world.xz-grid.xy)*grid.z+0.5*grid.w;
    let step_uv = ray.xz*grid.z;
    // Keep the closest angular approach, including a near miss. A pixel
    // sees a cone of slopes around the reflected ray on wind-ruffled water.
    var best = -1.;
    var hit = 0.;
    var nearest = 0.;
    let rise = max(ray.y,0.);
    var step_m = 48.;
    for (var i = 0; i < 24; i++) {
        let q = origin+step_uv*step_m;
        if any(q <= vec2<f32>(0.)) || any(q >= vec2<f32>(1.)) { break; }
        let angle = (lake_height(q)-world.y-7.)/step_m-rise;
        if angle > best { best = angle; nearest = step_m; }
        if angle > 0. && hit == 0. { hit = step_m; }
        if angle > 0. && best >= spread { break; }
        step_m *= 1.26;
    }
    if best <= -spread || nearest == 0. { return lake_sky(ray); }
    var d = select(nearest,hit,hit>0.);
    var uv = origin+step_uv*d;
    var h = lake_height(uv);
    if hit > 0. {
        // Refine only a hit. Sampling the normal at the coarse step
        // would paint horizontal bands across the reflected face.
        var lo = d/1.26;
        for (var j = 0; j < 5; j++) {
            let mid = 0.5*(lo+d);
            let sample_uv = origin+step_uv*mid;
            let z = lake_height(sample_uv);
            if z > world.y+max(ray.y,0.)*mid+7. {
                d = mid;
                h = z;
                uv = sample_uv;
            } else {
                lo = mid;
            }
        }
    }
    let dx = vec2<f32>(grid.w,0.);
    let n = normalize(vec3<f32>(lake_height(uv-dx)-lake_height(uv+dx),
        2.*grid.w/grid.z,lake_height(uv-dx.yx)-lake_height(uv+dx.yx)));
    let permanent = background_snow(smoothstep(-90.,110.,h+180.*n.z-2850.));
    let prior = smoothstep(-90.,110.,h+180.*n.z-min(2850.,frame.atmosphere.z));
    let snow = select(prior,max(snow_cover(h),permanent),frame.cloud_sheet.w>0.5)*smoothstep(0.35,0.83,n.y);
    let incidence = dot(n,sun);
    let direct = max(0.,incidence)*frame.sun_light.r;
    let stone = mix(vec3<f32>(0.044,0.075,0.066)*pasture(season_at(h)),vec3<f32>(0.18,0.15,0.19),smoothstep(1900.,2700.,h));
    let rock = stone*mix(vec3<f32>(0.5,0.61,0.89),vec3<f32>(2.4,2.1,1.8),direct);
    let ridge = mix(rock,vec3<f32>(0.31,0.38,0.52)+0.63*direct,snow);
    let lit = ridge_tone(alpenglow(ridge,h,sun.y,incidence,1.,snow));
    let silver = frame.night.beam*snow*max(0.,dot(n,frame.moon.xyz));
    let face = ridge_haze(lit+silver*vec3<f32>(0.29,0.36,0.47),d);
    let cliff = face*vec3<f32>(0.72,0.87,1.04);
    if best >= spread { return cliff; }
    let edge = smoothstep(-spread,spread,best);
    return mix(lake_sky(ray),cliff,edge);
}

fn lake_sky(ray: vec3<f32>) -> vec3<f32> {
    let sun = frame.sun_dir.xyz;
    let sky = sky_background(ray) + milky_way(ray);
    let alignment = clamp(dot(ray,sun),0.,1.);
    let shine = (1.55*smoothstep(0.9983,0.9997,alignment)+0.29*pow(alignment,58.))
        *frame.disc.w*(1.-smoothstep(0.58,0.95,frame.atmosphere.x));
    let painted = high_clouds(sky+shine*frame.disc.rgb,ray);
    return ridge_clouds(lunar_sky(painted,ray),ray);
}

// Blend coverage before shading so the two masks never double the reflection.
// The sub-metre mask follows the walker, the atlas stays fixed to the terrain.
fn lake_coverage(world: vec3<f32>, radius: f32, local: f32) -> f32 {
    if frame.camera_pos.w >= 0. {
        return local*(1.-smoothstep(22.,93.,radius));
    }
    if radius <= 55. { return local; }
    let uv = (world.xz-frame.cover.xy)*frame.cover.z;
    let lake = textureSampleLevel(map_lakes,ortho_sampler,uv,0.).r;
    return mix(local,smoothstep(0.25,0.75,lake),smoothstep(55.,93.,radius));
}

// Four taps across the local shore mask reveal both the dry and wet side
// of the bank. Stones stay fixed to the map while the wash crosses them.
fn shore_stones(color: vec3<f32>, world: vec3<f32>, water: f32, pixel: f32,
                visible: f32, strength: f32) -> vec3<f32> {
    let uv = (world.xz-frame.lake.xy)*frame.lake.z;
    let du = vec2<f32>(1.45*frame.lake.z,0.);
    let depths = vec4<f32>(
        textureSampleLevel(lake_mask,ortho_sampler,uv+du,0.).r,
        textureSampleLevel(lake_mask,ortho_sampler,uv-du,0.).r,
        textureSampleLevel(lake_mask,ortho_sampler,uv+du.yx,0.).r,
        textureSampleLevel(lake_mask,ortho_sampler,uv-du.yx,0.).r
    );
    let beach = dot(abs(depths-vec4<f32>(water)),vec4<f32>(0.25));
    if beach < 0.01 { return color; }
    let grid = world.xz*2.35+0.28*ridge_noise(world.xz*1.6);
    let cell = floor(grid);
    let f = fract(grid)-0.5;
    var closest = 4.;
    var q = vec2<f32>(0.);
    var tint = 0.;
    for (var j = -1; j<=1; j++) {
        for (var i = -1; i<=1; i++) {
            let offset = vec2<f32>(f32(i),f32(j));
            let seed = hash33(vec3<f32>(cell+offset,2.7));
            let d = (f-offset-0.31*seed.xy)*vec2<f32>(1.04,1.31)/(0.39+0.15*seed.z);
            let r = dot(d,d);
            if r < closest {
                closest = r;
                q = d;
                tint = seed.z;
            }
        }
    }
    let n = normalize(vec3<f32>(q.x,sqrt(max(0.02,1.-closest)),q.y));
    let light = frame.ambient.rgb+max(0.,dot(n,frame.sun_dir.xyz))*frame.sun_light.rgb*visible;
    let cobble = light*mix(vec3<f32>(0.11,0.12,0.14),vec3<f32>(0.34,0.285,0.23),0.5+0.5*tint);
    let aa = clamp(4.*pixel,0.06,0.52);
    let shape = 1.-smoothstep(0.77-aa,0.94+aa,closest);
    let bank = mix(color*0.49,cobble,shape);
    let wave = sin(water*9.+2.6*ridge_noise(world.xz*0.67)-frame.cover.w*3.1);
    let wash = smoothstep(0.55,0.98,wave)*water*(1.-water)*visible;
    let wet = mix(bank,bank*vec3<f32>(0.6,0.86,0.91)+0.13*wash*frame.sun_light.rgb,water);
    return mix(color,wet,strength*smoothstep(0.,0.38,beach)*(1.-0.68*water));
}

// Two filtered footprints estimate optical depth from the shoreline.
// The terrain already shaded under the lake supplies submerged rock colour.
// Keep cinematic reflections out of the illustrated Metal pipeline entirely.
// Compiling both paths there can exhaust the Apple shader compiler.
fn lake_surface(world: vec3<f32>, base: vec3<f32>, ground: vec3<f32>, visibility: f32, cinema: bool) -> vec3<f32> {
    let delta = world-frame.camera_pos.xyz;
    let range_m = max(length(delta),0.01);
    let uv = (world.xz-frame.cover.xy)*frame.cover.z;
    var interior = 1.;
    if frame.camera_pos.w < 0. {
        let cove = textureSampleLevel(map_lakes,ortho_sampler,uv,1.5).r;
        let basin = textureSampleLevel(map_lakes,ortho_sampler,uv,3.).r;
        interior = smoothstep(0.39,0.99,0.55*cove+0.45*basin);
    }
    let lagoon = mix(vec3<f32>(0.055,0.21,0.27),vec3<f32>(0.046,0.51,0.46),daylight());
    let depth = mix(lagoon,vec3<f32>(0.008,0.085,0.177),interior);
    let body = mix(base,ridge_tone(depth),0.88)*(0.65+0.35*visibility);
    let reflection = select(1.-smoothstep(550.,1250.,range_m),
        1.-smoothstep(850.,2100.,range_m), cinema);
    if reflection <= 0. { return body; }
    let eye_ray = delta/range_m;
    let wind = frame.wind.xy;
    let speed = length(wind);
    let axis = select(vec2<f32>(1.,0.),wind/max(speed,0.001),speed>0.01);
    let crosswind = vec2<f32>(-axis.y,axis.x);
    let p = vec2<f32>(dot(world.xz,axis),dot(world.xz,crosswind));
    let t = frame.cover.w;
    let rain = select(0.,frame.weather.w*(2.-frame.weather.y),frame.weather.y>=1.);
    let rough = min(1.,smoothstep(0.6,10.,speed)+0.55*rain);
    let travel = t*(0.14+0.16*min(speed,12.));
    let detail = 1.-smoothstep(40.,260.,range_m);
    let swell = ridge_noise(vec2<f32>(p.x-travel,p.y)*vec2<f32>(0.57,0.14));
    let chop = ridge_noise(p*vec2<f32>(2.8,0.63)-vec2<f32>(travel*1.7,t*0.19));
    let wave = sin(3.4*p.x+0.43*p.y-travel*3.4+2.6*swell);
    var slope = (axis*(swell+detail*(0.52*chop+0.35*wave))+crosswind*chop*detail*0.49)
        *(0.009+0.057*rough)*(1.-smoothstep(140.,680.,range_m));
    // At a distance, keep wind lanes in the reflected skyline instead of a
    // hard straight boundary. Fade out short waves before they alias.
    var fetch = 0.;
    if cinema {
        let lane = ridge_noise((p-vec2<f32>(travel,0.))*vec2<f32>(0.084,0.026));
        let crest = ridge_noise(p*vec2<f32>(0.21,0.065)+vec2<f32>(lane-0.24*travel,0.));
        fetch = lane + 0.6*crest*(1.-smoothstep(330.,1050.,range_m));
        let shelter = 0.62+0.38*interior;
        slope += (axis*fetch+crosswind*lane*0.46)*(0.018+0.056*rough)*shelter;
        // Longer gravity waves carry smaller, slower capillary ripples.
        // Taper short wavelengths before their projected spacing aliases.
        let ripple = 1.-smoothstep(8.,74.,range_m/max(0.22,abs(eye_ray.y)));
        let bend = sin(1.47*p.x+0.48*p.y-3.8*t+2.3*lane);
        let back = sin(2.26*p.x-1.19*p.y-4.9*t+1.6*crest);
        slope += (axis*(bend+0.62*back)+crosswind*(0.39*bend-0.58*back))
            * (0.008+0.027*rough)*detail*shelter;
        if ripple > 0. {
            let peaks = sin(17.3*p.x+5.9*p.y-13.2*t+1.6*bend);
            let troughs = sin(22.7*p.x-10.2*p.y-16.1*t+2.1*back);
            slope += (axis*(peaks+troughs)+crosswind*0.52*(peaks-troughs))
                *(0.004+0.019*rough)*ripple;
        }
    }
    let ray = reflect(eye_ray,normalize(vec3<f32>(slope.x,1.,slope.y)));
    let facing = abs(eye_ray.y);
    let fresnel = 1.-smoothstep(0.025,0.83,facing);
    var weight = (0.13+0.79*fresnel)*(1.-0.33*rough)*(0.78+0.22*interior);
    let shallow = (1.-interior)*smoothstep(0.04,0.69,facing);
    let bed = ground*vec3<f32>(0.55,0.87,0.84);
    var pool = mix(body,bed,0.64*shallow)*(1.+detail*(0.09*chop+0.12*wave*shallow));
    if cinema {
        // Optical proxy only. Sheltered coves lose red light before green
        // and blue. No bathymetry is inferred for the swimming simulation.
        let path = (0.16+1.85*interior)/max(0.42,facing);
        let transmission = exp(-path*vec3<f32>(2.8,1.35,1.08));
        let scatter = mix(vec3<f32>(0.022,0.26,0.24),vec3<f32>(0.006,0.063,0.093),interior);
        let water_light = frame.ambient.rgb + 0.73*frame.sun_light.rgb*visibility;
        pool = mix(scatter*water_light,bed,transmission)*(1.+0.16*fetch+0.08*chop*detail);
        // The moving surface refracts the shallow bed. A steeper wave
        // lengthens the optical path on its lee side.
        let bend = dot(slope, eye_ray.xz) * shallow * detail;
        pool *= exp(clamp(bend, -0.15, 0.15) * vec3<f32>(1.8, 1.15, 0.75));
        pool = mix(body,pool,reflection);
        weight = (0.09+0.72*fresnel)*(1.-0.27*rough)*(0.68+0.32*interior);
    }
    if !cretes() && detail>0. {
        let lattice = abs(ridge_noise(p*3.4+vec2<f32>(swell,t*0.24))-ridge_noise(p*2.7-travel*0.39));
        let focus = 1.-smoothstep(0.01,0.11,lattice);
        pool *= 1.+0.32*focus*shallow*detail*visibility*daylight();
    }
    let cone = select(0.,0.018+0.058*rough+0.024*smoothstep(150.,1150.,range_m),cinema);
    var mirror = lake_view(world,ray,cone);
    if cinema {
        let haze = mix(vec3<f32>(0.49,0.69,0.82),vec3<f32>(0.84,0.92,1.),visibility);
        mirror = mix(mirror*haze,pool,0.14+0.12*rough);
    }
    let glint = smoothstep(0.89,1.35,chop+0.48*wave)*detail*frame.disc.w*visibility
        *smoothstep(0.77,0.99,dot(ray,frame.sun_dir.xyz))*(1.-frame.atmosphere.x);
    return mix(pool,mirror,weight*reflection)+glint*mix(vec3<f32>(1.,0.96,0.82),vec3<f32>(1.,0.48,0.15),frame.ridge_rim.w);
}

// Two nearest fracture centres define a straight joint. Vary its
// depth along the slope so only broken sections remain visible.
fn granite_faces(p: vec2<f32>, sun: vec2<f32>, beam: f32, weathering: f32) -> f32 {
    let cell = floor(p);
    let uv = fract(p);
    var first = 8.;
    var second = 8.;
    var facet = vec3<f32>(0.);
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let offset = vec2<f32>(f32(x),f32(y));
            let seed = hash33(vec3<f32>(cell+offset,3.8));
            let d = uv-offset-0.5-0.43*seed.xy;
            let r = dot(d,d);
            second = min(second,max(first,r));
            if r < first {
                first = r;
                facet = seed;
            }
        }
    }
    let crack = 1.-smoothstep(0.,0.105,second-first);
    let split = smoothstep(-0.25,0.6,weathering+0.52*facet.z);
    return 0.12*facet.z+0.17*beam*dot(facet.xy,sun)-0.25*crack*split;
}

// One mineral field crosses the DEM and instanced blocks. Project the
// bedding in three dimensions so steep walls retain their quartz seams.
fn mineral_tint(world: vec3<f32>, pixel: f32) -> vec3<f32> {
    let q = world.xz + world.y*vec2<f32>(0.53,-1.34);
    let grit = ridge_noise(q*4.3);
    let fold = ridge_noise(q*0.68);
    let band = dot(world,vec3<f32>(0.41,1.7,-0.26))+0.084*grit+0.38*fold;
    let gap = abs(fract(band)-0.5);
    let seam = (1.-smoothstep(0.014,0.062+pixel,gap))*(1.-smoothstep(0.012,0.085,pixel));
    let oxide = smoothstep(0.08,0.71,fold+0.32*grit);
    let matrix = mix(vec3<f32>(0.92,0.97,1.06),vec3<f32>(1.23,0.94,0.68),oxide);
    return matrix*(1.+0.26*grit)+vec3<f32>(0.65,0.61,0.54)*seam;
}

// One jittered cell yields both the dark contact and the sun-facing chip.
// The same patches become short brush strokes in turf and buried fragments
// on a packed trail. All dimensions are local metres, independent of tiles.
fn ground_chips(world: vec3<f32>, pixel: f32, mineral: f32, scatter_bias: f32,
                beam: f32, sun: vec2<f32>) -> vec3<f32> {
    var p = vec2<f32>(world.x+0.54*world.z,world.z-0.54*world.x)*2.65;
    p += vec2<f32>(0.35,-0.22)*scatter_bias;
    p.x += floor(p.y)*0.382;
    let seed = hash33(vec3<f32>(floor(p),1.0));
    let q = fract(p)-0.5-0.145*seed.xy;
    // Rotate each fragment independently and shear a single corner.
    // The clipping circle keeps the rim inside its jittered cell.
    let axis_chip = normalize(vec2<f32>(0.54,seed.x+0.42*seed.z));
    let local = vec2<f32>(dot(q,axis_chip),dot(q,vec2<f32>(-axis_chip.y,axis_chip.x)));
    let edge = abs(local.y)*mix(2.75,1.16+0.30*seed.z,mineral);
    let bevel = abs(local.x+0.32*seed.y*local.y);
    let facet = max(length(q),max(bevel,edge)+0.34*min(bevel,edge)+0.15*local.x);
    let radius = clamp(0.214+0.092*seed.y+0.078*scatter_bias,0.08,0.31);
    let scatter = smoothstep(-0.88,-0.16,seed.z+0.68*scatter_bias);
    let aa = clamp(1.65*pixel,0.025,0.14);
    let chip = 1.-smoothstep(radius-aa,radius+aa,facet);
    let base = 1.-smoothstep(radius,radius+0.09+aa,facet);
    let axis = vec2<f32>(sun.x+0.54*sun.y,sun.y-0.54*sun.x);
    let rim = smoothstep(-aa,aa,dot(q,axis)+0.06*seed.x);
    let chip_tint = mix(vec3<f32>(1.10,1.28,0.77),vec3<f32>(1.10,1.04,0.98),mineral);
    let value = 0.68+0.26*seed.y+rim*(0.34+0.48*beam);
    return mix(vec3<f32>(1.),mix(vec3<f32>(1.-mix(0.19,0.49,mineral)*base),chip_tint*value,chip),scatter);
}

// A few planes of colour, defined in linear RGB. Height contours are
// filtered in screen space and disappear before they alias at distance.
// Two stacked RGBA8 fields, filtered independently at the atlas edges.
// The first contains directional skylines, the second the height of the
// terrain returning light. Both are baked once from the same elevation rays.
fn horizon_uv(world: vec3<f32>) -> vec2<f32> {
    let edge = 0.5/f32(textureDimensions(terrain_horizons).x);
    let uv = (world.xz-frame.lake_grid.xy)*frame.lake_grid.z;
    return clamp(uv,vec2<f32>(edge),vec2<f32>(1.-edge))*vec2<f32>(1.,0.5);
}

// Paired horizons distinguish a narrow ravine from an equally steep open
// hillside. Only diffuse light is trapped, preserving sunlit ridgelines.
fn basin_light(color: vec3<f32>, world: vec3<f32>, n: vec3<f32>, h: vec4<f32>,
               uv: vec2<f32>, exposure: f32, cavity: f32) -> vec3<f32> {
    let amount = (1.-night())*(1.-smoothstep(1.,2.,frame.sun_dir.w));
    if amount <= 0. { return color; }
    let sun = frame.sun_dir.xyz;
    let shade = 1.-smoothstep(0.03,0.72,exposure);
    let valley = dot(h.xy,h.zw);
    let blocked = min(0.76,0.29*dot(h,h)+0.50*valley+0.48*cavity);
    let ambient = color*(1.-blocked*(0.24+0.69*shade));
    let clear = 1.-0.86*frame.atmosphere.x;
    let walls = textureSampleLevel(terrain_horizons,horizon_sampler,uv+vec2<f32>(0.,0.5),0.);
    let height = world.y+walls*2040.;
    let normal = vec4<f32>(n.xz,-n.xz);
    let toward = max(vec4<f32>(-sun.xz,sun.xz),vec4<f32>(0.));
    let view = max(vec4<f32>(0.),0.38+normal*0.68);
    let flux = view*h*(toward+0.37*max(0.,sun.y));
    let snowline = min(2870.,frame.atmosphere.z);
    let snow = smoothstep(vec4<f32>(snowline-135.),vec4<f32>(snowline+120.),height);
    let stone = smoothstep(vec4<f32>(1910.),vec4<f32>(2430.),height);
    let gold = frame.ridge_rim.w;
    let granite = mix(vec3<f32>(1.,0.61,0.38),vec3<f32>(1.,0.30,0.115),gold);
    let ice = mix(vec3<f32>(0.38,0.72,1.24),vec3<f32>(0.59,0.48,1.14),gold);
    let green = vec3<f32>(0.21,0.48,0.24);
    let mineral = dot(flux*(1.-snow),stone);
    let grass = dot(flux*(1.-snow),1.-stone);
    let returned = granite*mineral+green*grass+ice*dot(flux,snow)*1.32;
    let gain = clear*frame.disc.w*(0.05+0.36*shade)*(1.-blocked*0.77);
    let fill = returned*gain;
    return mix(color,ambient+fill/(1.+2.4*fill),amount);
}

// Near the ground, trace sunlight back to an arched sail. The global
// terrain shadow map cannot resolve a moving wing a few metres across.
fn sail_shade(world: vec3<f32>, sun: vec3<f32>, visibility: f32) -> f32 {
    let wing = frame.wing_shadow;
    let offset = world - wing[3].xyz;
    if wing[3].w <= 0. || dot(offset,offset) > 3600. { return 1.; }
    let basis = transpose(mat3x3<f32>(wing[0].xyz * wing[0].w,
        wing[1].xyz * wing[1].w, wing[2].xyz * wing[2].w));
    let p = basis * offset;
    let d = basis * sun;
    // Intersect y = -2.05 x², where x is the fraction of half-span.
    let b = d.y + 4.1 * p.x * d.x;
    let c = p.y + 2.05 * p.x * p.x;
    let det = b * b - 8.2 * d.x * d.x * c;
    if det <= 0. { return 1.; }
    // Use the stable form of the outward root on each side of the arch.
    let t = select((sqrt(det) - b) / max(1.e-7, 4.1 * d.x * d.x),
        -2. * c / max(1.e-7, b + sqrt(det)), b >= 0.);
    if t <= 0. || t > 54. { return 1.; }
    let hit = p + t * d;
    let z = (hit.z + 0.8 * hit.x * hit.x) / 1.48;
    let blur = 0.055 + 0.011 * t;
    let rim = smoothstep(1.-blur,1.+blur,hit.x * hit.x + z*z);
    let beam = visibility * smoothstep(0.02,0.22,sun.y) * (1.-0.86 * frame.atmosphere.x);
    return 1. - 0.52 * wing[3].w * (1.-rim) * beam * (1.-smoothstep(27.,54.,t));
}

// Compare each actual terrain fragment with the body on the same sun ray.
// No tangent plane or division by the angle between slope and light.
fn runner_shade(world: vec3<f32>, facing: f32, visibility: f32) -> f32 {
    if facing <= 0. || visibility <= 0. { return 1.; }
    var shade = 0.;
    for (var i = 0; i < 3; i++) {
        let caster = frame.runner_casters[i];
        if caster.w <= 0. { continue; }
        let offset = world - caster.xyz;
        if dot(offset,offset) > 22.*22. { continue; }
        let p = frame.runner_light * vec4<f32>(offset,1.);
        // Leave a texel at each edge so filtering cannot read the next runner.
        if any(abs(p.xy) > vec2<f32>(0.99)) || p.z <= 0. { continue; }
        let uv = p.xy * vec2<f32>(0.5,-0.5) + 0.5;
        let atlas = vec2<f32>((f32(i)+uv.x)/3.,uv.y);
        let lit = textureSampleCompareLevel(runner_depth,shadow_sampler,atlas,p.z);
        let fade = 1.-smoothstep(14.,22.,length(offset));
        shade = max(shade, caster.w * (1.-lit) * fade);
    }
    return 1.-shade * visibility * smoothstep(0.,0.12,facing);
}

fn terrain_visibility(world: vec3<f32>, n: vec3<f32>, sun: vec3<f32>, h: vec4<f32>) -> f32 {
    let sectors = max(vec4<f32>(sun.xz,-sun.xz),vec4<f32>(0.));
    let weights = sectors/max(dot(sectors,vec4<f32>(1.)),0.001);
    let skyline = dot(h,weights);
    // Keep the precise depth comparison wherever the shadow map is live.
    // When the performance governor disables it, retain soft valley shadows.
    var visibility = ridge_visibility(world,n,sun);
    if frame.shadow.x < 0.5 && sun.y > 0. {
        visibility *= mix(1.,smoothstep(skyline-0.085,skyline+0.085,sun.y),
            0.84*smoothstep(0.01,0.12,skyline));
    }
    return visibility;
}

fn ridge_terrain(world: vec3<f32>, n: vec3<f32>) -> vec3<f32> {
    let atlas = smoothstep(1.0, 2.0, frame.sun_dir.w);
    let day = daylight();
    let sun = normalize(frame.sun_dir.xyz);
    let facing = dot(n,sun);
    // Shift the colour breaks with the sun. At noon a fixed low threshold
    // flattens almost every meadow into one sunlit plane.
    let key = facing - day * 0.56;
    let plane = 0.36*smoothstep(0.04,0.09,key) + 0.38*smoothstep(0.21,0.26,key)
        + 0.26*smoothstep(0.35,0.41,key);
    // Horizon elevation stored as sine in the four cardinal sectors.
    // The projected solid angle blocked by a sector scales with sine².
    let basin_uv = horizon_uv(world);
    let h = textureSampleLevel(terrain_horizons,horizon_sampler,basin_uv,0.);
    let occlusion = min(0.65,dot(h,h)*0.31);
    let visibility = terrain_visibility(world,n,sun,h);
    let direct = frame.sun_light.r * visibility;
    // A little skylight on tilted faces keeps gullies legible in shade.
    let sky_view = dot(n,normalize(vec3<f32>(-0.38,1.0,0.28)));
    let diffuse = frame.atmosphere.x*(0.14+0.38*smoothstep(0.55,1.0,sky_view));
    let light = mix(diffuse,0.75*plane+0.25*max(facing,0.0),direct);
    let dist = distance(world,frame.camera_pos.xyz);
    let pixel = max(length(fwidth(world)),0.001);
    let detail = frame.pad1.y*(1.0-smoothstep(0.2,0.8,pixel))*(1.0-atlas);

    // The survey mesh is untouched. Break up the edges of painted materials
    // at two scales and feather the mapped areas in the same local grid.
    let uv_cover = (world.xz-frame.cover.xy)*frame.cover.z;
    var mapped = vec4<f32>(0.0);
    if frame.cover.z > 0.0 {
        mapped = textureSampleLevel(land_cover,ortho_sampler,uv_cover,0.0);
    }
    let field = ridge_noise(world.xz*0.013 + world.y*0.005);
    let strata = world.y + dot(world.xz,vec2<f32>(0.16,-0.09));
    let mottle = ridge_noise(vec2<f32>(world.x+world.z*0.41,strata)*vec2<f32>(0.073,0.16)+field*0.68);
    let fleck = 0.64*field+0.36*mottle;
    let cliff = 1.0-smoothstep(0.62,0.82,n.y+0.12*fleck);
    let alpine = smoothstep(2240.0,2690.0,world.y+220.0*fleck+65.0*n.z);
    let fan = smoothstep(0.67,0.8,n.y)*(1.0-smoothstep(0.87,0.96,n.y));
    let scree = max(mapped.g,fan*smoothstep(0.16,0.55,alpine+0.56*fleck));
    let rock = max(max(alpine,cliff),max(mapped.b,0.85*scree));
    // Exposure and local irregularities break up the tree line. Reuse
    // the existing metre-scale fields instead of another noise lookup.
    let elevation = world.y + 120.0*n.z + 88.0*fleck;
    let timber = 1.0-smoothstep(1960.0,2240.0,elevation);
    let forest = mapped.r*timber*(1.0-rock)*smoothstep(0.62,0.89,n.y);
    let fresh = select(smoothstep(-55.,65.,world.y-frame.atmosphere.z+40.*n.z+22.*fleck),
        settling_snow(world.y,n.z,fleck),frame.cloud_sheet.w>0.5);
    let snowline = world.y+215.0*n.z+115.0*fleck;
    // The existing rock mask supplies both the shadow and its sheltered
    // apron. Move the snow boundary into the apron, leaving bare verticals.
    var foot = vec2<f32>(0.);
    var shelter = 0.;
    let local_range = frame.contact.w;
    if dist < local_range && atlas < 1. {
        let uv = (world.xz-frame.contact.xy)*frame.contact.z+0.5;
        let fade = (1.-smoothstep(local_range*0.63,local_range,dist))*smoothstep(0.8,2.,dist)*(1.-atlas);
        foot = textureSampleLevel(contact_map,ortho_sampler,uv,0.).rg*fade;
        let side = textureSampleLevel(contact_map,ortho_sampler,uv+sun.xz*frame.contact.z*0.85,0.).r;
        shelter = 0.39*foot.r+0.23*foot.g+0.22*side*fade*clamp(direct*plane,0.,1.);
    }
    let apron = clamp(foot.g*1.35+0.22*occlusion,0.,1.);
    let broken_edge = (0.095*mottle+0.065*field)*(1.-smoothstep(0.6,4.,pixel));
    let close = (1.-smoothstep(12.,44.,dist))*(1.-smoothstep(0.035,0.14,pixel))*(1.-atlas);
    var grain = 0.;
    if max(detail,close) > 0. {
        grain = ridge_noise(world.xz*0.79 + world.y*0.35)*max(detail,close);
    }
    let retention = smoothstep(0.54,0.82,n.y+broken_edge+0.23*apron+0.11*grain*close);
    let ice = smoothstep(0.12,0.88,mapped.a+broken_edge);
    let permanent = max(ice,background_snow(smoothstep(2780.,2890.,snowline+40.*apron)*retention));
    let snow = max(permanent,min(1.,fresh*(1.+apron*0.7))*retention);

    let grass = mix(vec3<f32>(0.026,0.039,0.068),vec3<f32>(0.041,0.126,0.095),day);
    let stone = mix(vec3<f32>(0.053,0.045,0.088),vec3<f32>(0.074,0.098,0.155),day);
    // A fan of broken stone grades into turf around outcrops.
    let debris = smoothstep(0.12,0.83,apron+0.38*grain+0.29*scree)*close;
    let mineral = mix(rock,1.,debris);
    let shade = mix(grass,stone,mineral)*frame.ridge_shade.rgb;
    let grass_sun = mix(vec3<f32>(0.29,0.13,0.073),vec3<f32>(0.35,0.49,0.117),day);
    let lit = mix(grass_sun,mix(vec3<f32>(0.40,0.19,0.15),vec3<f32>(0.51,0.46,0.40),day),mineral);
    let warm = mix(vec3<f32>(1.0),frame.disc.rgb,0.32*direct);
    var ground = mix(shade,lit*warm*frame.ridge_sun.rgb,light) * (1.0-WET_DARKEN*frame.pad1.w);
    // Ochre dry grass, cooler turf and dark woods; striations follow the
    // bedding plane, fading out before they become thinner than a pixel.
    let dry = smoothstep(-0.26,0.27,0.78*field+0.17*mottle-0.28*n.z-0.16*frame.pad1.w);
    let turf = mix(vec3<f32>(0.58,0.85,0.93),vec3<f32>(1.33,1.04,0.73),dry);
    let heath = smoothstep(1880.0,2440.0,elevation+110.0*field);
    let season = season_at(world.y+85.*field+50.*n.z);
    let beech = (1.-smoothstep(1450.,1820.,world.y))*smoothstep(-0.45,0.36,field);
    let meadow = pasture(season) * turf * mix(vec3<f32>(0.77,0.98,0.92),vec3<f32>(1.32,0.91,0.79),heath);
    let granite = 0.98+0.17*mottle+0.16*field;
    // Islands of new growth give the strokes a shared colour, with
    // straw around the dry edges and cooler moss in damp hollows.
    let growth = smoothstep(-0.26,0.37,grain+0.31*mottle+0.27*frame.pad1.w);
    let tussock = mix(vec3<f32>(1.24,1.09,0.76),vec3<f32>(0.60,0.91,0.86),growth);
    ground *= mix(meadow*mix(vec3<f32>(1.),tussock,close),vec3<f32>(granite),mineral);
    // Grazing light catches the bent blades. Fade the wave before it
    // becomes thinner than the terrain footprint, leaving the atlas still.
    let breeze = smoothstep(0.35,11.,length(frame.wind.xy));
    let pasture_mask = (1.-mineral)*(1.-snow)*(1.-forest)*(1.-atlas)*(1.-0.45*season.w);
    if frame.cover.w > 0. && pasture_mask > 0.02 && pixel < 3. && breeze > 0. {
        let gust = meadow_gust(world.xz);
        let glint = smoothstep(0.25,0.88,gust+0.17*mottle+0.08*grain);
        let sheen = mix(vec3<f32>(0.77,0.84,0.96),vec3<f32>(1.64,1.42,1.03),glint);
        ground *= mix(vec3<f32>(1.),sheen,pasture_mask*sqrt(breeze)*(1.-smoothstep(0.6,3.,pixel)));
    }
    // Inclined sheets cut by transverse joints. Fade before subpixel aliasing.
    let exposure = cliff*rock*(1.-snow)*(1.-atlas)*(1.-smoothstep(1.5,6.,pixel));
    if exposure > 0.01 {
        // Drainage follows long vertical folds. Reuse the two terrain fields
        // to interrupt bedding across gullies without another noise lookup.
        // Match the broad gaps left by granite_bank in the placement grid.
        let fold = dot(world.xz,vec2<f32>(0.018,0.013))+0.125*sin(dot(world.xz,vec2<f32>(0.048,-0.059)))+0.022*mottle;
        let channel = abs(fract(fold)-0.5);
        let aa = clamp(pixel*0.095,0.008,0.28);
        let rill = 1.-smoothstep(0.018,0.105+aa,channel);
        let shoulder = 1.-smoothstep(0.025,0.16+aa,abs(channel-0.17));
        let bedding = strata*0.073+0.83*field+0.22*mottle+0.52*channel;
        let edge = fract(bedding)-0.5;
        let seam = 1.-smoothstep(0.018,0.065+aa,abs(edge));
        let lip = 1.-smoothstep(0.02,0.11+aa,abs(edge-0.105));
        let intact = smoothstep(-0.35,0.48,mottle-0.5*field)*(1.-rill);
        let strength = exposure*(1.-smoothstep(0.08,0.29,aa));
        let wash = rill*(0.68-0.31*mottle)*(0.43+0.15*frame.pad1.w);
        ground *= 1.+strength*(intact*(0.15*edge-0.30*seam)-wash);
        ground += ground*vec3<f32>(0.23,0.17,0.11)*(lip*intact+0.45*shoulder)*direct*strength;
    }
    // Keep fractures fixed in world space as the terrain LOD changes.
    let talus = max(scree,0.68*rock);
    // Larger outcrops bridge the gap between nearby clasts and the DEM.
    // Use world coordinates so neighbouring tiles share the same fractures.
    if frame.veg.w > 0.5 && pixel < 2.4 && talus > 0.05 && atlas < 1. {
        let face = world.xz*vec2<f32>(0.18,0.24)+world.y*vec2<f32>(0.14,-0.17);
        let shade = granite_faces(face+0.12*mottle,sun.xz,direct,field+mottle);
        ground *= 1.+0.72*shade*talus*(1.-atlas)*(1.-smoothstep(0.45,2.4,pixel));
    }
    let relief = talus*(1.-snow)*(1.-atlas)*(1.-smoothstep(0.055,0.26,pixel));
    var rock_grit = 0.;
    if relief > 0.01 {
        let q = world.xz*vec2<f32>(1.8,2.4)+world.y*vec2<f32>(0.71,-0.83);
        let grit = ridge_noise(q*2.7);
        rock_grit = grit * relief;
        let facets = granite_faces(q+0.075*grit,sun.xz,direct,mottle+grit);
        ground *= 1.+relief*(facets+0.18*grit);
    }
    // Broken undergrowth merges into the canopy at the scale of a stand.
    // Reuse the terrain fields so the tree line costs no new texture reads.
    let thicket = smoothstep(-0.35,0.43,field+0.56*mottle);
    let understory = mix(vec3<f32>(0.15,0.34,0.56),vec3<f32>(0.48,0.69,0.52),thicket);
    ground *= mix(vec3<f32>(1.),understory*canopy(season,beech,0.45),forest);
    if close*mineral*(1.-snow) > 0.01 {
        ground *= mix(vec3<f32>(1.),mineral_tint(world,pixel),close*mineral);
    }
    if snow > 0. {
        let margin = 4.*snow*(1.-snow);
        let drift = (0.09*mottle+0.045*field)*(1.-smoothstep(0.8,5.,pixel));
        var mantle = snow_palette(day,warm,light+drift+0.14*apron);
        mantle = mix(mantle,mantle*vec3<f32>(1.22,1.15,1.05),fresh*(1.-atlas)*day);
        // Shallow streamers travel across the windward shoulder below
        // the airborne snow. Bare ice and sheltered gullies stay quiet.
        let scour = smoothstep(5.,13.,length(frame.wind.xy))*(1.-shelter)
            *smoothstep(2550.,3100.,world.y)*(1.-ice*(1.-fresh))*(1.-atlas);
        if scour > 0.01 && frame.cover.w > 0. && pixel < 1.2 {
            let axis = normalize(frame.wind.xy);
            let q = world.xz-frame.cloud_sheet.xy*0.68;
            let lane = vec2<f32>(dot(q,axis)*0.14,dot(q,vec2<f32>(-axis.y,axis.x))*1.65);
            let stream = ridge_noise(lane+0.43*mottle);
            let streak = smoothstep(0.12,0.79,stream)*meadow_gust(world.xz);
            mantle *= 1.+scour*(1.-smoothstep(0.21,1.2,pixel))*(0.62*streak-0.065);
        }
        // Blue compressed ice and broken transverse fissures, softened
        // with pixel footprint and buried by new weather-driven snowfall.
        if ice > 0.01 {
            let bare_ice = ice*(1.-fresh)*(1.-atlas);
            let phase = dot(world.xz,vec2<f32>(0.017,-0.032))+world.y*0.072+0.43*field+0.07*mottle;
            let gap = fract(phase)-0.5;
            let aa = clamp(0.09*pixel,0.006,0.19);
            let fracture = (1.-smoothstep(0.008,0.035+aa,abs(gap)))*smoothstep(-0.25,0.48,mottle+field)*(1.-smoothstep(0.4,2.2,pixel));
            let rim = 1.-smoothstep(0.006,0.05+aa,abs(gap-0.055));
            let crystal = mantle*vec3<f32>(0.51,0.89,1.04)*(0.94+0.11*field+0.075*mottle);
            mantle = mix(mantle,crystal,bare_ice*(0.80+0.20*cliff));
            mantle *= 1.+bare_ice*(0.10*rim*direct-0.54*fracture);
        }
        if close > 0. {
            // Wind-packed ribs fragment into soft hollows across the slope.
            let rib = ridge_noise(vec2<f32>(world.x+world.z*0.48,world.z-world.x*0.48)*vec2<f32>(0.58,3.8)+0.66*grain);
            let crust = smoothstep(0.24,0.65,rib+0.42*grain);
            mantle *= 1.+close*(0.10*grain+0.21*crust-vec3<f32>(0.19,0.14,0.075)*smoothstep(0.12,0.74,-rib));
        }
        let edge_shade = vec3<f32>(0.20,0.13,0.065)*margin;
        ground = mix(ground,mantle,snow)*(1.-edge_shade);
    }
    ground *= 0.72+0.31*max(0.0,sky_view);
    ground *= 1.0 + grain*mix(0.14,0.31,mineral)*(1.0-snow);
    // Alpine turf and broken rock catch grazing light. Keep the pattern
    // fixed on the slope and fade it before the detail falls below a pixel.
    if frame.swimmer.w < -1.5 && detail > 0. && pixel < 0.09 {
        let micro = noise_d(world * vec3<f32>(3.6,4.2,2.8));
        let tangent = micro.yzw - n*dot(n,micro.yzw);
        let grazing = dot(tangent, sun)*direct + 0.28*dot(tangent,vec3<f32>(-0.38,1.,0.28));
        let strength = (1.-smoothstep(0.025,0.09,pixel))*detail*(1.-0.8*snow);
        let texture_light = micro.x*0.32 - grazing*mix(0.14,0.23,rock);
        ground *= 1. + strength*clamp(texture_light,-0.36,0.36);
    }
    // Cool the open shadows, then let adjacent slopes colour them.
    let shade_weight = 1.-clamp(direct*plane,0.,1.);
    let clear_sky = 1.-0.78*frame.atmosphere.x;
    let fill = mix(vec3<f32>(0.68,0.64,1.13),vec3<f32>(0.62,0.83,1.15),day);
    ground *= mix(vec3<f32>(1.),fill,shade_weight*clear_sky*0.76);
    ground *= 1.-0.14*(1.-visibility)*frame.sun_light.r*clear_sky;
    let incidence = visibility*max(facing,0.);
    ground = face_light(ground,incidence);
    let cavity = clamp(0.42*apron+0.46*foot.g+0.25*scree*max(0.,-mottle),0.,1.);
    ground = basin_light(ground,world,n,h,basin_uv,incidence,cavity);
    ground = alpenglow(ground,world.y,sun.y,facing,visibility,snow);
    if diorama() > 0. {
        let cut = cut_light(facing,direct);
        // Broad bands of colour follow the face, rather than metre-scale grit.
        let sunward = smoothstep(0.22,0.31,cut);
        let lime = mix(vec3<f32>(0.21,0.48,0.082),vec3<f32>(0.76,0.69,0.13),smoothstep(0.52,0.74,cut));
        let meadow = mix(vec3<f32>(0.095,0.18,0.045),lime,sunward);
        let pine = mix(vec3<f32>(0.018,0.065,0.058),vec3<f32>(0.22,0.39,0.083),cut);
        let turf = mix(meadow,pine,0.72*smoothstep(0.34,0.74,forest));
        // Cool opposing facets remain distinct even in a mountain's shadow.
        let aspect = dot(n,vec3<f32>(0.78,0.24,-0.56));
        let facet_light = 0.64+0.32*smoothstep(-0.3,-0.18,aspect)
            +0.34*smoothstep(0.24,0.36,aspect);
        let granite = cut_stone(smoothstep(0.17,0.93,cut))*facet_light;
        let crag = max(smoothstep(2330.,2660.,world.y+80.*n.z),
            1.-smoothstep(0.56,0.73,n.y));
        let mineral_mask = max(crag,max(mapped.b,0.43*mapped.g));
        let slope = mix(turf,granite,smoothstep(0.46,0.56,mineral_mask));
        let ice = mix(vec3<f32>(0.38,0.44,0.73),vec3<f32>(1.,0.94,0.79),cut);
        let paint = mix(slope,ice,smoothstep(0.29,0.53,snow));
        ground = mix(ground,paint*(1.-0.38*occlusion-0.18*frame.pad1.w),0.99*diorama());
    }
    ground *= 1.-vec3<f32>(1.,0.92,0.78)*shelter*(1.-0.42*snow);
    let beam = headlamp_light(world,n) * (vec3<f32>(0.43) + min(ground,vec3<f32>(0.72)));
    ground = ridge_haze(ridge_tone(ground)+moonlight(world,n,snow)+camp_light(world),dist);

    let band = abs(fract(world.y/50.0 + 0.5)-0.5)*50.0;
    let width = max(fwidth(world.y),0.1);
    let contour = (1.0-smoothstep(0.0,width,band))*(1.0-smoothstep(8.0,24.0,width));
    let paper = mix(vec3<f32>(0.44,0.45,0.21),vec3<f32>(0.92,0.78,0.54),rock);
    let slope = dot(n,normalize(vec3<f32>(-0.60,0.55,0.58)));
    let print = mix(vec3<f32>(0.035,0.095,0.16),mix(paper,vec3<f32>(1.0,0.94,0.82),snow),
        0.18 + 0.38*smoothstep(-0.06,0.08,slope) + 0.44*smoothstep(0.45,0.58,slope));
    ground = mix(ground, print*(1.0-0.38*contour), atlas);
    // Air pooled below the crests, separate from the weather inversion.
    // Fade before the player reaches it and preserve the atlas contours.
    let pool = 1.-smoothstep(2050.,2950.,world.y);
    let depth = smoothstep(320.,3600.,dist);
    let veil = pool*depth*(0.12+0.27*frame.ridge_rim.w)*(1.-0.65*atlas);
    ground = mix(ground,mix(frame.ridge_mist.rgb,frame.ridge_rim.rgb,0.44),veil);

    let r = distance(world.xz,frame.swimmer.xy);
    var path_cover = 0.;
    var local_lake = 0.;
    if frame.lake.w > 0.0 && r < 93.0 {
        let uv = (world.xz-frame.lake.xy)*frame.lake.z;
        let mask = textureSampleLevel(lake_mask,ortho_sampler,uv,0.0).rg;
        let near_path = (1.-smoothstep(8.,24.,dist))*step(1.5,frame.lake.w);
        // On exposed summits the painted trace breaks into bare granite.
        let summit = smoothstep(3180.,3360.,world.y);
        let wear = mask.g + 0.12*grain + 0.08*mottle - 0.21*summit;
        let edge = smoothstep(0.26,0.65,wear);
        var path = mix(ridge_path(light),ground,0.42*summit)*(0.72+0.25*edge+0.11*grain);
        var cover = smoothstep(0.35,0.43,wear);
        if near_path > 0. && mask.g > 0.02 {
            // Fixed in metres. Broad patches of compact earth break into
            // angular gravel at the margins. Only the nearest chips get a rim.
            let soil = 0.65*grain+0.55*rock_grit-0.23*mottle;
            let broken = wear+0.105*soil;
            let packed = smoothstep(0.45,0.95,broken);
            let dust = path*(0.78+0.39*packed+0.19*soil+0.09*grain);
            path = mix(path,dust,near_path);
            cover = mix(cover,smoothstep(0.20,0.55,broken),near_path);
        }
        cover = mix(cover,smoothstep(0.22,0.46,mask.g-0.21*summit),diorama());
        path = mix(path,ridge_tone(vec3<f32>(1.,0.69,0.37)*(0.42+0.58*light)),diorama());
        path_cover = cover*(1.-smoothstep(58.,90.,r));
        ground = mix(ground,snow_tread(ground,path,snow,fresh),path_cover);
        if frame.lake.w > 1.5 && r < 24.0 {
            let shadow = world.xz-frame.swimmer.xy+0.26*sun.xz;
            ground *= 1.0-(0.18+0.30*direct)*(1.0-smoothstep(0.05,0.40,dot(shadow,shadow)));
        }
        local_lake = mask.r;
    }
    // The worn path replaces the ground colour, but still receives the lamp.
    ground += beam*(1.-atlas);
    let chip_weight = close*(1.-smoothstep(0.015,0.069,pixel))*(1.-snow)
        *smoothstep(0.52,0.84,n.y)*(1.-0.76*path_cover);
    if chip_weight > 0.01 && diorama() < 0.5 {
        let scatter_bias = 0.84*grain+0.32*mottle+0.62*apron+0.29*scree-0.55*path_cover;
        let chips = ground_chips(world,pixel,max(mineral,path_cover),scatter_bias,direct,sun.xz);
        ground *= mix(vec3<f32>(1.),chips,chip_weight);
    }
    if frame.print_region.w > 0. && atlas < 0.5 {
        ground *= track_relief(world,n,pixel,snow,permanent,clamp(0.25*fleck+0.12*n.z,-0.26,0.26),path_cover,rock);
    }
    let coverage = lake_coverage(world,r,local_lake);
    if coverage > 0. {
        let water = mix(vec3<f32>(0.17,0.11,0.24),vec3<f32>(0.012,0.29,0.35),day);
        let surface = lake_surface(world,ridge_tone(water),ground,visibility,false);
        let shallows = 1.-smoothstep(0.45,0.98,coverage);
        let jade = ridge_tone(mix(vec3<f32>(0.014,0.36,0.46),vec3<f32>(0.21,0.83,0.68),shallows)
            *(0.62+0.38*visibility));
        ground = mix(ground,ridge_haze(mix(surface,jade,0.68*diorama()),dist),coverage);
    }
    return ground * runner_shade(world,facing,visibility);
}

// Advect two overlapping samples, resetting each one only while invisible.
// This keeps streaks moving downstream even around bends without stretching.
fn flow_noise(p: vec2<f32>, dir: vec2<f32>, t: f32) -> f32 {
    let a = fract(t);
    let b = fract(t+0.5);
    return mix(ridge_noise(p-dir*a),ridge_noise(p-dir*b),abs(2.*a-1.));
}

fn flowing_water(base:vec3<f32>, world:vec3<f32>, n:vec3<f32>) -> vec3<f32> {
    if frame.rivers.w==0. {return base;}
    let p=world.xz;
    let uv=(p-frame.rivers.xy)*frame.rivers.z;
    let far=textureSampleLevel(river_atlas,ortho_sampler,uv,0.).r;
    let dist=distance(world,frame.camera_pos.xyz);
    let near=(1.-smoothstep(120.,188.,dist))*frame.currents.w;
    var current=vec4<f32>(0.);
    if near>0. {
        current=textureSampleLevel(current_map,ortho_sampler,(p-frame.currents.xy)*frame.currents.z,0.);
    }
    let coverage=mix(far,max(current.r,current.a),near);
    if coverage<0.008 {return base;}
    let slope=1.-abs(n.y);
    let rapids=max(0.68*current.a,smoothstep(0.012,0.19,slope));
    let dir=normalize(current.gb*255.-vec2<f32>(127.99));
    let time=frame.cover.w*0.85;
    let speed=0.76+0.68*rapids;
    let grain=ridge_noise(p*1.8);
    let bank=ridge_noise(p*0.49)+0.4*grain;
    var ripples=0.;
    var foam=0.;
    if current.r>0. {
        ripples=flow_noise(p*1.55,dir*2.7*speed,time);
        let chop=flow_noise(p*4.6,dir*5.2*speed,time*1.7);
        let shoal=1.-smoothstep(0.48,1.,current.r);
        // Carry broken foam along the local OSM flow direction.
        let cross_flow=vec2<f32>(-dir.y,dir.x);
        let ribbon=flow_noise(p*2.7+cross_flow*0.34*ripples,dir*3.2*speed,time);
        foam=smoothstep(0.38,0.9,0.17+0.33*ripples+0.24*chop+0.45*rapids+0.22*shoal+0.39*ribbon);
    }
    let from_eye=normalize(world-frame.camera_pos.xyz);
    let reflection=reflect(from_eye,normalize(n+vec3<f32>(ripples*0.08,0.,grain*0.06)));
    let fresnel=0.07+0.32*pow(1.-clamp(abs(dot(n,from_eye)),0.,1.),3.);
    let shallows=0.18+0.34*(1.-coverage)+0.24*rapids+0.15*ripples+0.12*grain;
    let bed=mix(vec3<f32>(0.008,0.105,0.145),vec3<f32>(0.06,0.54,0.52),shallows);
    let water=mix(bed*(0.89+0.25*ripples),vec3<f32>(0.91,0.99,1.),foam);
    // Sparkles track the perturbed water normal, not the camera pixel.
    let sunspot = pow(clamp(dot(reflection,frame.sun_dir.xyz),0.,1.),112.);
    let sheen = (1.-foam)*near*sunspot*0.72;
    let photo=water*(frame.ambient.rgb+0.55*frame.sun_light.rgb)+frame.sun_light.rgb*sheen;
    var surface=mix(select(photo,ridge_tone(water),cretes()),ridge_sky(reflection),fresnel*(1.-foam));
    let wet=smoothstep(0.02,0.38,coverage+0.13*bank);
    // On wide OSM outlines, reduce the current on steep banks. Do not
    // suppress the core of a stream, even on a very steep downstream face.
    let margin=1.-smoothstep(0.85,1.,current.r);
    let cross_grade=abs(dot(n.xz,vec2<f32>(dir.y,-dir.x)));
    let bank_rock=margin*max(smoothstep(0.12,0.52,cross_grade),smoothstep(0.07,0.22,slope));
    let mineral=vec3<f32>(0.14,0.16,0.17)*(1.+0.42*grain+0.27*bank);
    let stones=select(mineral*(frame.ambient.rgb+0.45*frame.sun_light.rgb),ridge_tone(mineral),cretes());
    let shore=mix(base,stones,near*wet*max(bank_rock,0.62+0.36*current.a));
    if frame.photo_gain.w>0. && near>0. && current.r>0. {
        // The channel bed shows through slack water. Oxygenated runs
        // obscure the bottom and collect streaks on the downstream side.
        let clear = (1.-foam)*(1.-rapids)*(1.-fresnel)*near;
        let bottom = mix(base,stones,0.45+0.22*grain)*vec3<f32>(0.51,0.93,0.87);
        surface = mix(surface,bottom,clear*(0.26+0.44*(1.-current.r)));
        let across = dot(p,vec2<f32>(-dir.y,dir.x));
        let wake = ridge_noise(vec2<f32>(across*4.,dot(p,dir)-time*speed*3.4)+ripples);
        let white = smoothstep(0.32,0.83,wake+0.34*foam)*rapids*near;
        surface = mix(surface,frame.ambient.rgb+0.71*frame.sun_light.rgb,0.65*white);
    }
    let edge=smoothstep(0.37,0.62,current.r+0.23*bank+0.13*current.a-0.64*bank_rock);
    let torrent = ridge_tone(mix(vec3<f32>(0.024,0.47,0.49),vec3<f32>(0.76,0.96,0.89),
        smoothstep(0.21,0.57,foam)));
    return mix(shore,mix(surface,torrent,0.72*diorama()),mix(far,edge,near));
}

// Same relative stroke for the summit circle and the small walking target.
fn selection_ring(point: vec2<f32>) -> f32 {
    let radius = frame.pad0.z;
    let edge = abs(distance(point, frame.pad0.xy) - radius);
    return (1.0 - smoothstep(0.0, 0.12 * radius, edge)) * frame.pad0.w;
}

// Negative speed normally denotes dry ground. The scripted walk also
// carries a headlamp which fades with the first light.
fn dawn_beam(p: vec2<f32>) -> vec3<f32> {
    if frame.swimmer.w > -1.5 { return vec3<f32>(0.); }
    let dir = vec2<f32>(sin(frame.swimmer.z),cos(frame.swimmer.z));
    let delta = p-frame.swimmer.xy;
    let along = dot(dir,delta);
    let crossroad = dot(vec2<f32>(-dir.y,dir.x),delta);
    let v = vec2<f32>((along-4.)*0.19,crossroad/max(0.6,0.85+along*0.24));
    return vec3<f32>(0.21,0.22,0.19)*night()*exp(-1.5*dot(v,v))*smoothstep(-0.2,1.4,along);
}

fn map_water(base: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
    if frame.camera_pos.w <= 0. { return base; }
    let uv = (world.xz-frame.cover.xy)*frame.cover.z;
    let lake = textureSampleLevel(map_lakes,ortho_sampler,uv,0.).r;
    let blue = mix(vec3<f32>(0.12,0.64,0.85),vec3<f32>(0.012,0.27,0.60),lake);
    return mix(base,blue,smoothstep(0.18,0.65,lake));
}

// A moving penumbra in world coordinates crosses the ridge before totality.
fn eclipse_shade(world: vec3<f32>) -> vec3<f32> {
    if frame.film.w != 1. { return vec3<f32>(1.); }
    let edge = frame.film.y * 11500.;
    let shadow = 1.-smoothstep(850.,2600.,abs(world.x-3415.-edge));
    return mix(vec3<f32>(1.),vec3<f32>(0.32,0.42,0.64),shadow);
}

fn clip_passage(world: vec3<f32>) {
    // When the lens is inside a steep slope, clear only the immediate
    // foreground. The ground must still meet the rock across the exit.
    if frame.passage.w > 0.44 {
        let radius = 2. * smoothstep(0.44,0.82,frame.passage.w);
        if distance(world,frame.camera_pos.xyz) < radius { discard; }
    }
}

@fragment
fn fs_terrain(in: TerrainOut) -> @location(0) vec4<f32> {
    clip_passage(in.world);
    let rounded = normalize(in.normal);
    let facet = cross(dpdx(in.world),dpdy(in.world));
    let face = facet*inverseSqrt(max(1.e-16,dot(facet,facet)));
    let weight = (1.-smoothstep(0.54,0.84,rounded.y))*(1.-smoothstep(1.,2.,frame.sun_dir.w));
    let normal = normalize(mix(rounded,select(-face,face,face.y>=0.),mix(0.30*weight,1.,diorama())));
    let color = flowing_water(ridge_terrain(in.world,normal),in.world,normal) * site_shade(in.world) * eclipse_shade(in.world) + dawn_beam(in.world.xz);
    let ring = selection_ring(in.world.xz);
    let fog = fog_amount(in.world);
    let delta = in.world-frame.camera_pos.xyz;
    let ray = normalize(delta);
    let aired = sun_air(mix(color,ridge_sky(ray),fog),ray,length(delta));
    return vec4<f32>(mix(map_water(through_valley(aired,in.world),in.world),vec3<f32>(1.0,0.32,0.09),ring),1.0);
}

// Keep only the relief and deviations from the mean red channel. The
// photographed granite should not take the colour of the sandstone or grit.
// UV points down the image, the OpenGL normal points up it.
fn stone_sample(uv: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>, layer: i32) -> vec3<f32> {
    let value = textureSampleGrad(strata_maps, strata_sampler, uv, layer, dx, dy).r;
    let tilt = textureSampleGrad(strata_maps, strata_sampler, uv, layer + 1, dx, dy).xy * 2. - 1.;
    return vec3<f32>(tilt, value - select(0.38, 0.313, layer == 0));
}

// Each projection needs both axes of the pixel. One long axis across
// the rock must not blur the entire wall at a grazing angle.
fn stone_band(p: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, weights: vec3<f32>, span: f32) -> vec4<f32> {
    let scale = vec2<f32>(1., -1.) / span;
    var x = vec3<f32>(0.);
    var y = vec3<f32>(0.);
    var z = vec3<f32>(0.);
    if weights.x > 0. {
        x = stone_sample(p.zy * scale, dx.zy * scale, dy.zy * scale, 6) * weights.x;
    }
    if weights.y > 0. {
        y = stone_sample(p.xz * scale, dx.xz * scale, dy.xz * scale, 6) * weights.y;
    }
    if weights.z > 0. {
        z = stone_sample(p.xy * scale, dx.xy * scale, dy.xy * scale, 6) * weights.z;
    }
    return vec4<f32>(y.x + z.x, x.y + z.y, x.x + y.y, x.z + y.z + z.z);
}

fn stone_relief(world: vec3<f32>, n: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>,
                pixel: f32, loose: f32) -> vec4<f32> {
    let q = n * n;
    let axes = max(q * q - 0.002, vec3<f32>(0.));
    let weights = axes / (axes.x + axes.y + axes.z);
    // Bend the bedding in metres. Carry the warp through the gradients
    // explicitly because this code runs only on exposed rock.
    let phase = world.yzx * 0.037 + world.zxy * 0.021;
    let p = world + 8. * sin(phase);
    let bend = 8. * cos(phase);
    let px = dx + bend * (dx.yzx * 0.037 + dx.zxy * 0.021);
    let py = dy + bend * (dy.yzx * 0.037 + dy.zxy * 0.021);
    var rock = stone_band(p, px, py, weights, 137.);
    // Use smaller, loose fragments over the gentler debris fans. Retain
    // some underlying bedrock so the edge of a mapped patch stays soft.
    if loose > 0.001 {
        let scale = vec2<f32>(1., -1.) / 56.;
        let grit = stone_sample(p.xz * scale, px.xz * scale, py.xz * scale, 0);
        rock = mix(rock, vec4<f32>(grit.x, 0., grit.y, grit.z), 0.78 * loose);
    }
    if pixel < 1.8 {
        let ripple = world.zxy * 0.41;
        let slope = (0.73 * 0.41) * cos(ripple);
        let fine = stone_band(p + 0.73 * sin(ripple), px + slope * dx.zxy,
                              py + slope * dy.zxy, weights, 18.);
        rock += fine * (1. - smoothstep(0.35, 1.8, pixel)) * 0.68;
    }
    return rock;
}

// Two families of joints cross the wall in 3D. Tilted bedding follows
// elevation, the steeper cuts break into short runs. Both keep their
// width in metres and lose contrast as a pixel grows wider than a seam.
fn wall_joints(world: vec3<f32>, pixel: f32, sun: vec3<f32>) -> f32 {
    let bed = dot(world, vec3<f32>(0.36, 0.88, -0.29));
    let split = dot(world, vec3<f32>(-0.72, 0.23, -0.65));
    let plane = vec2<f32>(bed, split);
    let fold = ridge_noise(plane * 0.018);
    let chip = ridge_noise(plane * 0.14 + fold) * (1. - smoothstep(1., 4., pixel));
    let period = vec2<f32>(17., 31.);
    let q = plane + vec2<f32>(5., -8.) * fold + vec2<f32>(0.61, 0.83) * chip;
    let gap = (fract(q / period) - 0.5) * period;
    let width = vec2<f32>(0.54, 0.83);
    let filter_width = width + pixel * 0.58;
    let energy = width / filter_width;
    let seam = (1. - smoothstep(vec2<f32>(0.), filter_width, abs(gap))) * energy;
    let rim = (1. - smoothstep(vec2<f32>(0.), filter_width, abs(gap - width))) * energy;
    let broken = smoothstep(vec2<f32>(-0.27), vec2<f32>(0.57), vec2<f32>(fold, -fold) + 0.86 * chip);
    let facing = vec2<f32>(sun.y, abs(dot(sun.xz, vec2<f32>(0.74, 0.67))));
    let shade = dot(broken, 0.32 * rim * facing - 0.63 * seam);
    return clamp(shade + 0.18 * chip + 0.11 * fold, -0.68, 0.48);
}

// The trail mask is continuous across the local map. Anchor exposed roots
// in world metres and taper each fork before its cell boundary.
fn trail_root(p: vec2<f32>, pixel: f32, sun: vec2<f32>) -> vec3<f32> {
    let grid = p / 2.8;
    let seed = hash33(vec3<f32>(floor(grid), 7.6));
    let q = (fract(grid) - 0.5) * 2.8;
    let exposed = smoothstep(-0.48, 0.21, seed.z) * (1. - smoothstep(0.82, 1.36, length(q)));
    let along = normalize(seed.xy + vec2<f32>(0.31, 0.17));
    let across = vec2<f32>(-along.y, along.x);
    let x = dot(q, along);
    let y = dot(q, across) + 0.084 * sin(x * 5. + seed.y) + 0.3 * seed.x;
    let taper = smoothstep(-1.3, 1.1, x);
    let main = y / (0.034 + 0.05 * taper);
    let fork = (y + 0.39 * x + 0.028 * sin(x * 11.)) / 0.033;
    let rib = select(main, fork, x < 0. && abs(fork) < abs(main));
    let aa = clamp(pixel * 10., 0.07, 0.88);
    let shadow = 1. - smoothstep(0.8, 2.3 + aa, abs(rib));
    let bark = 1. - smoothstep(1. - aa, 1. + aa, abs(rib));
    let light = 0.91 + 0.55 * rib * dot(sun, across);
    let wood = vec3<f32>(1.31, 1.02, 0.72) * light;
    return mix(vec3<f32>(1.), mix(vec3<f32>(1. - 0.57 * shadow), wood, bark), exposed);
}

// The mesh supplies the ledges. Keep fine erosion on the shoulders,
// where loose soil collects and rain darkens the untrampled edges.
fn trail_detail(world: vec3<f32>, pixel: f32, wear: f32, sun: vec2<f32>) -> vec3<f32> {
    let chips = ridge_noise(world.xz * 4.2);
    let bank = 1. - smoothstep(0.52, 0.82, wear + 0.1 * chips);
    let wash = bank * (0.14 + 0.12 * frame.pad1.w + 0.13 * chips);
    var tint = vec3<f32>(1. - wash + 0.09 * chips);
    let uv = (world.xz - frame.cover.xy) * frame.cover.z;
    if world.y < 2240. && pixel < 0.11 && frame.cover.z > 0. && all(uv >= vec2<f32>(0.)) && all(uv <= vec2<f32>(1.)) {
        let woods = textureSampleLevel(land_cover, ortho_sampler, uv, 0.).r;
        let roots = woods * (1. - smoothstep(1940., 2240., world.y)) * (1. - smoothstep(0.03, 0.11, pixel));
        if roots > 0. { tint *= mix(vec3<f32>(1.), trail_root(world.xz, pixel, sun), roots); }
    }
    return tint;
}

// Shallow wind rolls on old snow, with smaller melt hollows on top.
// The analytic slope bends the existing light without changing the
// photograph's hue. Each band fades before its shortest axis aliases.
fn firn_relief(world: vec3<f32>, n: vec3<f32>, pixel: f32, visibility: f32) -> f32 {
    let turn = mat3x3<f32>(
        vec3<f32>(0.8, 0., -0.6),
        vec3<f32>(0., 1., 0.),
        vec3<f32>(0.6, 0., 0.8),
    );
    let scale = vec3<f32>(0.36, 0.8, 1.);
    let rolls = noise_d((turn * world) * scale / 9.);
    var slope = transpose(turn) * (rolls.yzw * scale);
    var height = rolls.x;
    if pixel < 0.94 {
        let cups = noise_d(world / 2.2);
        let weight = 1. - smoothstep(0.35, 0.94, pixel);
        slope += 0.37 * weight * cups.yzw;
        height += 0.28 * weight * cups.x;
    }
    let tangent = slope - n * dot(slope, n);
    let beam = (0.18 + 0.82 * visibility) * smoothstep(-0.02, 0.12, frame.sun_dir.y);
    return clamp(0.14 * height - 0.17 * beam * dot(tangent, frame.sun_dir.xyz), -0.20, 0.18);
}

// Ice fractures stay in world metres. The elevation term compresses the
// transverse joints on steeper ground. These are decorative, not a survey.
fn glacial_surface(lit: vec3<f32>, world: vec3<f32>, n: vec3<f32>, pixel: f32,
                   ice: f32, firn: f32, fresh: f32, visibility: f32) -> vec3<f32> {
    let exposed = ice*(1.-fresh)*(1.-smoothstep(1.6,5.5,pixel));
    let old_snow = firn * (1. - fresh) * (1. - smoothstep(1.55, 3.9, pixel));
    var surface = lit;
    if old_snow > 0.001 && exposed < 1. {
        surface *= 1. + old_snow * firn_relief(world, n, pixel, visibility);
    }
    let view = normalize(frame.camera_pos.xyz - world);
    let grazing = pow(1. - clamp(dot(view,n),0.,1.), 4.);
    let powder = max(old_snow, fresh) * (1. - exposed);
    if powder > 0.001 {
        // Cool skylight on grazing snow, warmed where the sun shines
        // through a thin lip of fresh snow.
        let through = pow(max(0., dot(-view, frame.sun_dir.xyz)), 5.);
        surface += powder * grazing * (frame.ambient.rgb * vec3<f32>(0.07,0.12,0.19)
            + 0.14 * through * visibility * frame.sun_light.rgb);
    }
    if exposed < 0.001 { return surface; }
    let drift = ridge_noise(world.xz*0.024);
    let fold = ridge_noise(world.xz*0.12 + drift);
    let shear = smoothstep(0.035,0.20,1.-abs(n.y));
    let axis = vec2<f32>(world.x+0.32*world.z,world.z-0.32*world.x);
    let plane = vec2<f32>(axis.x*0.031,0.054*world.y+0.018*axis.y)
        + vec2<f32>(0.31*drift,0.21*drift+0.06*fold);
    let f = fract(plane);
    var closest = 8.;
    var second = 8.;
    var facet = vec3<f32>(0.);
    for (var j = -1; j<=1; j++) {
        for (var i = -1; i<=1; i++) {
            let cell = vec2<f32>(f32(i),f32(j));
            let seed = hash33(vec3<f32>(floor(plane)+cell,5.2));
            let d = f-cell-0.5-0.36*seed.xy;
            let r = dot(d,d);
            second = min(second,max(closest,r));
            if r < closest {
                closest = r;
                facet = seed;
            }
        }
    }
    // Break the joints into discrete leads. Broaden the filter with the
    // pixel footprint while conserving the apparent area of the groove.
    let gap = max(0.,second-closest);
    let width = 0.032+0.063*shear;
    let filter_m = min(0.23,0.045*pixel);
    let broken = smoothstep(-0.15,0.52,0.63*drift+0.37*fold+0.42*shear);
    let seam = broken*(1.-smoothstep(0.,width+filter_m,gap))*width/(width+filter_m);
    let rim = broken*(1.-smoothstep(0.,0.07+filter_m,abs(gap-width-0.05)));
    let sky = 0.12+0.88*visibility;
    let tilt = dot(facet.xy,frame.sun_dir.xz);
    let bevel = 1.+(0.09+0.14*shear)*sky*tilt*broken+0.14*sky*rim;
    let blue = mix(vec3<f32>(0.91,0.98,1.04),vec3<f32>(0.58,0.84,1.03),broken);
    let reflected_sky = frame.ambient.rgb * vec3<f32>(0.57,0.81,1.08);
    let crystal = mix(lit*blue*bevel*(1.+0.07*fold), reflected_sky, 0.46*grazing);
    return mix(surface,crystal*mix(vec3<f32>(1.),vec3<f32>(0.09,0.30,0.49),seam),exposed);
}

// Integrate thin aerosol below the high ridges, including in otherwise
// clear weather. Sample only the broad cloud field along the sun rays.
// A cloud crossing the sun therefore darkens the air and the ground together.
fn mountain_air(color: vec3<f32>, world: vec3<f32>, ray: vec3<f32>, dist: f32) -> vec3<f32> {
    let sun = frame.sun_dir.xyz;
    let weight = smoothstep(90.,650.,dist)*smoothstep(-0.02,0.14,sun.y)
        * (1.-smoothstep(0.54,0.96,frame.atmosphere.x));
    if weight < 0.001 || frame.film.w == 1. { return color; }
    let bearing = max(vec4<f32>(sun.xz,-sun.xz),vec4<f32>(0.));
    let sectors = bearing/max(0.001,dot(bearing,vec4<f32>(1.)));
    let eye = frame.camera_pos.xyz;
    let span = min(dist,5500.);
    var density = 0.;
    var beam = 0.;
    for (var i = 0; i<3; i++) {
        let p = eye+ray*(span*(f32(i)+0.5)/3.);
        let h = textureSampleLevel(terrain_horizons,horizon_sampler,horizon_uv(p),0.);
        let horizon = dot(h,sectors);
        var light = smoothstep(horizon-0.11,horizon+0.11,sun.y);
        if frame.cloud_sheet.z>0. {
            let hit = p.xz+sun.xz*(max(4300.-p.y,0.)/max(0.035,sun.y));
            let bank = 0.78*ridge_noise(cloud_uv(hit-frame.cloud_sheet.xy))
                +1.35*(frame.atmosphere.x-0.5);
            light *= 1.-frame.cloud_sheet.z*smoothstep(-0.21,0.21,bank);
        }
        let basin = min(1.,dot(h,h));
        let air = 0.16+(0.5+0.85*basin)*(1.-smoothstep(1400.,3050.,p.y));
        beam += light*air;
        density += air;
    }
    let gold = frame.ridge_rim.w;
    let forward = pow(clamp(dot(ray,sun),0.,1.),5.);
    let haze = mix(frame.ridge_mist.rgb,frame.ridge_rim.rgb,0.36);
    let warm = mix(vec3<f32>(1.,0.94,0.82),vec3<f32>(1.,0.57,0.28),gold);
    // Short wavelengths scatter more strongly away from the solar disc.
    let angle = dot(ray, sun);
    let blue = vec3<f32>(0.58,0.79,1.) * (1. + angle * angle);
    let scatter = mix(haze*0.64, blue*0.42, 0.26*(1.-gold))
        + warm*(0.25+0.78*forward)*(beam/density);
    let extinction = 1.-exp(-span*density*(0.000014+0.000013*gold));
    return mix(color,scatter,weight*extinction);
}

fn ground_uv(v: vec3<f32>) -> vec2<f32> {
    return (v.xz + v.y * vec2<f32>(0.42, -0.61)) * 0.37;
}

// Local dielectric layer. The regional orthophoto remains the colour reference.
fn mineral_layer(base: vec3<f32>, world: vec3<f32>, n: vec3<f32>, visibility: f32,
                 dx: vec2<f32>, dy: vec2<f32>, layer: i32) -> vec3<f32> {
    let uv = ground_uv(world);
    let texel = textureSampleGrad(strata_maps, strata_sampler, uv, layer, dx, dy).rgb;
    let bump = textureSampleGrad(strata_maps, strata_sampler, uv, layer + 1, dx, dy).rgb * 2. - 1.;
    let arm = textureSampleGrad(strata_maps, strata_sampler, uv, layer + 2, dx, dy).rgb;
    // Project the UV gradients onto the slope so turning a corner cannot
    // flip the tangent basis. The normal map uses the OpenGL Y convention.
    let grain=vec3<f32>(bump.x,0.42*bump.x+0.61*bump.y,-bump.y);
    let normal=normalize(n+0.68*(grain-dot(grain,n)*n));
    let sun=normalize(frame.sun_dir.xyz);
    let eye=normalize(frame.camera_pos.xyz-world);
    let halfway=normalize(sun+eye);
    let wet=frame.pad1.w;
    let rough=clamp(arm.g*(1.-wet*0.57),0.28,1.);
    let a2=rough*rough*rough*rough;
    let nh=max(dot(normal,halfway),0.);
    let d=1.+nh*nh*(a2-1.);
    let fresnel=0.035+0.965*pow(1.-clamp(dot(eye,halfway),0.,1.),5.);
    let spec=min(0.42,fresnel*a2/(3.14159*d*d+0.0001));
    let sunlit=frame.sun_light.rgb*visibility*max(dot(normal,sun),0.);
    let albedo=texel*texel*select(vec3<f32>(1.02),vec3<f32>(0.74,1.10,0.57),layer==3);
    return (base*0.44+albedo*(frame.ambient.rgb+sunlit)*0.56)*(0.58+0.42*arm.r)*(1.-wet*0.24)+sunlit*spec;
}

@fragment
fn fs_realistic(in: TerrainOut) -> @location(0) vec4<f32> {
    let dx = dpdx(in.world);
    let dy = dpdy(in.world);
    let footprint = length(abs(dx) + abs(dy));
    clip_passage(in.world);
    let photo = ortho_photo(in.world);
    // Keep slope and aspect fixed when the shading normal flips at grazing angles.
    let terrain_n = normalize(in.normal);
    let view_dir = normalize(frame.camera_pos.xyz - in.world);
    var n = select(terrain_n, -terrain_n, dot(terrain_n, view_dir) < 0.);
    let slope = acos(clamp(abs(terrain_n.y), 0.0, 1.0)) * 57.29578;
    let height = in.world.y;
    let dist = distance(in.world, frame.camera_pos.xyz);
    let cover_map = surface_cover(in.world);
    let cinema = frame.photo_gain.w > 0.;
    // Irregular margins in surface metres. The same field breaks up the
    // snow edge and mineral boundary. Keep the clean distant silhouette.
    var margin = 0.;
    if cinema && dist < 470. && footprint < 1.6 {
        let q = in.world.xz + in.world.y * vec2<f32>(0.37, -0.51);
        let coarse = ridge_noise(q * 0.21);
        let grit = ridge_noise(q * 1.85) * (1. - smoothstep(0.06, 0.28, footprint));
        margin = (coarse + 0.48 * grit) * (1. - smoothstep(95., 470., dist))
            * (1. - smoothstep(0.4, 1.6, footprint));
    }

    let forest = vec3<f32>(0.184, 0.290, 0.227);
    let meadow = vec3<f32>(0.490, 0.541, 0.353);
    let scree = vec3<f32>(0.549, 0.529, 0.490);
    let rock = vec3<f32>(0.639, 0.620, 0.580);
    let snow_lit = vec3<f32>(0.957, 0.969, 0.980);

    let meadow_w = smoothstep(1700.0, 1950.0, height)
        * (1.0 - smoothstep(2400.0, 2650.0, height))
        * (1.0 - smoothstep(28.0, 42.0, slope));
    let forest_w = (1.0 - smoothstep(1850.0, 2200.0, height))
        * (1.0 - smoothstep(26.0, 40.0, slope));
    let rock_w = max(smoothstep(2450.0, 2800.0, height), smoothstep(32.0, 48.0, slope));

    var color = scree;
    let season = season_at(height);
    color = mix(color, meadow*pasture(season), meadow_w);
    color = mix(color, forest*canopy(season,0.36*(1.-smoothstep(1450.,1820.,height)),0.5), forest_w * (1.0 - rock_w));
    color = mix(color, rock, rock_w);

    // When the aerial imagery is missing or still streaming, keep the same
    // forest, scree and outcrop boundaries as the Aventure cover atlas.
    let school = frame.veg.w >= 4.;
    let detailed = (u32(frame.veg.w) & 2u) != 0u;
    if school && frame.pad1.x * photo.a < 1. {
        let mapped = cover_map.rgb;
        let field = ridge_noise(in.world.xz*0.017 + height*0.005);
        var mottle = 0.;
        if detailed && footprint < 5. {
            mottle = ridge_noise(in.world.xz*0.128 + field*0.71) * (1.-smoothstep(1.,5.,footprint));
        }
        let heath = smoothstep(-0.45,0.65,field + 0.61*mottle);
        color *= mix(vec3<f32>(0.58,0.75,0.61),vec3<f32>(1.08,0.98,0.83),heath)*meadow_w + (1.-meadow_w);
        let timber = 1.-smoothstep(2040.,2280.,height + field*80.);
        color = mix(color,forest*canopy(season,0.24,0.5),mapped.r*timber*(1.-rock_w));
        color = mix(color,scree,mapped.g);
        color = mix(color,rock,mapped.b);
        color *= 0.90 + 0.17*field + 0.16*mottle;
    }

    // Snow on the fallback terrain. North aspects carry snow lower.
    let north = clamp(terrain_n.z, 0.0, 1.0);
    let snow_line = mix(2750.0, 2500.0, north);
    let retention = 1.0 - smoothstep(35.0, 55.0, slope + 5. * margin);
    var fresh = 0.;
    var fleck = 0.;
    if frame.cloud_sheet.w > 0.5 {
        fleck = ridge_noise(in.world.xz*0.055);
        fresh = retention * settling_snow(height,terrain_n.z,fleck - 0.35 * margin);
    }
    let ice = smoothstep(0.12, 0.88, cover_map.a);
    let photo_snow = max(ice,fresh);
    let blue_ice = vec3<f32>(0.58,0.84,0.99);
    let mantle = mix(snow_lit,blue_ice,ice*(1.-fresh));
    let permanent = background_snow(retention*smoothstep(snow_line - 150.0, snow_line + 150.0, height - 32. * margin));
    let snow = max(photo_snow,permanent);
    color = mix(color, mantle, clamp(snow, 0.0, 1.0));

    let sun = normalize(frame.sun_dir.xyz);
    let geo_n = n;

    // A snow line inferred for missing photos must not hide photographed
    // bare rock. Preserve actual ice, fresh snow and bright snow in the image.
    let coverage_photo = clamp(frame.pad1.x * photo.a, 0., 1.);
    let white = smoothstep(0.38, 0.72, min(photo.r, min(photo.g, photo.b)));
    let bare = 1. - mix(snow, max(white, photo_snow), coverage_photo);
    let mineral = max(rock_w, (1. - meadow_w) * (1. - forest_w)) * bare;
    let cliff = smoothstep(38., 69., slope);
    // At grazing angles a pixel may span several metres on one triangle
    // and only centimetres on its neighbour. Filter fine seams by that
    // footprint, but keep the same base colour on both sides of the edge.
    let wall = select(0., smoothstep(32., 59., slope) * bare * (1. - cover_map.r)
        * (1. - smoothstep(1400., 4100., dist)), cinema);
    let detail = frame.pad1.y * max(cliff, 1. - coverage_photo)
        * (1. - smoothstep(300., 1500., dist)) * mineral;
    var stone = 0.;
    var contrast = 1.;
    if frame.photo_gain.w >= 4. && dist < 2400. {
        // Mapped scree can lie well below the alpine rock line. Where
        // coverage is sparse, allow neutral, unvegetated high ground too.
        let brightest = max(photo.r, max(photo.g, photo.b));
        let darkest = min(photo.r, min(photo.g, photo.b));
        let neutral = 1. - smoothstep(0.13, 0.39, (brightest - darkest) / max(0.04, brightest));
        let alpine = smoothstep(2040., 2370., height) * coverage_photo * neutral;
        let debris = max(cover_map.g, alpine * (1. - cover_map.b) * (1. - rock_w));
        let exposed = max(mineral, bare * max(cover_map.b, debris)) * (1. - cover_map.r);
        // Fade by the area of a pixel, limited by the sampler's 4:1
        // anisotropy. Keep the larger footprint for procedural seams.
        let pixel = max(sqrt(length(cross(dx, dy))), 0.25 * max(length(dx), length(dy)));
        stone = exposed * (1. - smoothstep(750., 2400., dist)) * (1. - smoothstep(2.5, 9., pixel));
        if stone > 0.001 {
            let loose = debris * (1. - smoothstep(32., 48., slope));
            let field = stone_relief(in.world, geo_n, dx, dy, pixel, loose);
            let tilt = field.xyz - dot(field.xyz, geo_n) * geo_n;
            n = normalize(n + tilt * (1.15 + 0.75 * cliff) * stone);
            contrast += clamp(field.w * 7.2, -0.57, 0.56) * stone;
        }
    }
    let seams = wall * (1. - smoothstep(4., 14., footprint));
    if seams > 0.001 {
        contrast *= 1. + seams * wall_joints(in.world, footprint, sun);
    }
    if (detail > 0.001) {
        let bump = rock_bump(in.world, footprint);
        // Gradient along the surface tilts the normal (bump mapping).
        let g = bump.yzw - dot(bump.yzw, n) * n;
        n = normalize(n - g * 1.4 * detail);
        // Slight tint and brightness variation: warmer and cooler patches,
        // darker hollows.
        let patchy = noise_d(in.world / 23.0).x;
        let tint = vec3<f32>(1.0 + 0.04 * patchy, 1.0, 1.0 - 0.04 * patchy);
        color = color * mix(vec3<f32>(1.0), tint * (1.0 + 0.08 * patchy + 0.10 * bump.x), detail);
    }

    let ndl = dot(n, sun);
    let wrap = clamp((ndl + 0.3) / 1.3, 0.0, 1.0);
    let ambient = frame.ambient.rgb + frame.bounce.rgb * clamp(n.y, 0.0, 1.0);
    // Cast shadows darken the direct sun only. The wrap's soft tail (light
    // past the terminator) keeps 40 % in shadow so the terminator and the
    // shadow edges meet without a step.
    let basin_uv = horizon_uv(in.world);
    let horizons = textureSampleLevel(terrain_horizons,horizon_sampler,basin_uv,0.);
    let visibility = terrain_visibility(in.world, geo_n, sun, horizons);
    let lambert = max(ndl, 0.0) / 1.3;
    let tail = wrap - lambert;
    let direct_lit = lambert * visibility + tail * mix(0.4, 1.0, visibility);
    let light_open = ambient + frame.sun_light.rgb * wrap;
    let light = ambient + frame.sun_light.rgb * direct_lit;
    var lit = color * light;

    // Orthophoto over the relief shading. The photo has its own shadows; a
    // slight hillshade from the drawn mesh (MDT05 at levels 5–6 when loaded)
    // relative to flat ground keeps the 3D shape readable, and the cast
    // shadow is attenuated so it does not double the photo's own.
    let flat_wrap = clamp((sun.y + 0.3) / 1.3, 0.0, 1.0);
    let flat_light = frame.ambient.rgb + frame.bounce.rgb + frame.sun_light.rgb * flat_wrap;
    let shade = clamp(dot(light_open, vec3<f32>(0.333)) / max(dot(flat_light, vec3<f32>(0.333)), 1.0e-3), 0.45, 1.5);
    let cast_ratio = dot(light, vec3<f32>(0.333)) / max(dot(light_open, vec3<f32>(0.333)), 1.0e-3);
    // US-21: under the 3D trees the photographed canopy is darkened and
    // desaturated, weighted by the trees' opacity, out to their range. Off
    // (strength 0) the photo is untouched.
    var photo_rgb = photo.rgb;
    if (frame.veg.x > 0.0 && photo.a > 0.0) {
        let reach = 1.0 - clamp((dist - (frame.veg.y - frame.veg.z)) / max(frame.veg.z, 1.0), 0.0, 1.0);
        let w = frame.veg.x * reach * canopy_weight(photo.rgb);
        if (w > 0.0) {
            let l = dot(photo_rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
            let under = mix(vec3<f32>(l), photo_rgb, UNDERSTORY_SATURATION) * UNDERSTORY_DARKEN;
            photo_rgb = mix(photo_rgb, under, w);
        }
    }
    // In deep aerial shadows the sensor sometimes records almost no
    // colour. Restore a little reflected skylight and leaf litter on
    // low wooded slopes only, fading into the close ground material.
    if frame.photo_gain.w >= 3. && coverage_photo > 0. && dist < 450. {
        let luma = dot(photo.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
        let dark = 1. - smoothstep(0.005, 0.049, luma);
        let wood = max(cover_map.r, forest_w * (1. - rock_w)) * (1. - max(cover_map.g, cover_map.b));
        let fill = dark * wood * bare * smoothstep(12., 50., dist) * (1. - smoothstep(175., 450., dist));
        if fill > 0.001 {
            let litter = textureSampleGrad(strata_maps, strata_sampler, in.world.xz / 11., 3,
                                           dx.xz / 11., dy.xz / 11.).rgb;
            let moss = smoothstep(-0.45, 0.4, ridge_noise(in.world.xz * 0.18 + margin));
            let hue = mix(vec3<f32>(0.91,0.82,0.70),vec3<f32>(0.56,0.91,0.54),moss);
            photo_rgb += litter * litter * hue * (0.32 * fill);
        }
    }
    let sky_fill = mix(vec3<f32>(0.74,0.84,1.04),vec3<f32>(1.),visibility);
    let exposed = photo_rgb * frame.photo_gain.rgb * mix(1.0, shade, 0.57)
        * mix(vec3<f32>(1.), sky_fill * cast_ratio, 0.65);
    // Keep the photographed crevasses, even inside a mapped glacier.
    let reflected = basin_light(exposed,in.world,geo_n,horizons,basin_uv,visibility*lambert,0.);
    var photo_lit = mix(mix(exposed,reflected,0.42),blue_ice*light,ice*0.12);
    if cinema && coverage_photo > 0. && dist > 85. && dist < 5600. {
        let weight = smoothstep(85., 300., dist) * (1. - smoothstep(2600., 5600., dist))
            * (1. - night()) * bare;
        let sunlit = visibility * max(dot(geo_n, sun), 0.);
        photo_lit *= mix(vec3<f32>(1.), slope_relief(in.world, sunlit), weight);
    }
    // Keep the full photo when detail is unavailable. Only replace stretched
    // areas where another source actually supplies rock, never with snow.
    let rock_detail = cliff * max(detail, stone);
    let k = coverage_photo * (1. - max(0.32 * rock_detail, 0.58 * wall));
    lit = mix(lit, rock * light * (0.52 - 0.09 * wall), coverage_photo * max(rock_detail, wall));
    lit = alpenglow(mix(lit, mix(photo_lit,snow_lit*light,fresh), k),in.world.y,sun.y,dot(geo_n,sun),visibility,snow)
        + moonlight(in.world,geo_n,snow)+camp_light(in.world);

    lit *= contrast;
    if frame.photo_gain.w > 0. {
        let firn = permanent * mix(1., white, coverage_photo) * (1. - cover_map.r);
        lit = glacial_surface(lit,in.world,geo_n,footprint,ice,firn,fresh,visibility);
    }

    // US-35: wet ground ∝ H, darker and glossy where mineral (not under the
    // decorative snow, not on meadows and forests).
    if (frame.pad1.w > 0.0) {
        let wet = frame.pad1.w * mineral;
        lit = lit * (1.0 - WET_DARKEN * wet);
        let half_v = normalize(sun + view_dir);
        let spec = pow(max(dot(n, half_v), 0.0), 48.0) * WET_GLOSS * wet * visibility;
        lit = lit + frame.sun_light.rgb * spec;
    }

    // Local OSM lake mask. The surface follows the drawn DEM so the
    // character can pass through the waterline even at a tile boundary.
    let delta = in.world.xz - frame.swimmer.xy;
    let radius = length(delta);
    var path_cover = 0.;
    var tread = vec3<f32>(1.);
    var local_lake = 0.;
    if (frame.lake.w > 0.0 && radius < 93.0) {
        let uv = (in.world.xz - frame.lake.xy) * frame.lake.z;
        let mask = textureSampleLevel(lake_mask, ortho_sampler, uv, 0.0).rg;
        if frame.lake.w == 3.0 && mask.g > 0.0 {
            // The mask falls from 1 to 0 over 1.5 m. Centre the soft edge
            // about 50 cm from the axis, widening only for distant views.
            let near = 1. - smoothstep(12., 56., dist);
            let scour = ridge_noise(in.world.xz * 0.79);
            let wear = mask.g + 0.12 * scour;
            let worn = smoothstep(mix(0.20, 0.45, near), mix(0.57, 0.87, near), wear);
            path_cover = 0.94 * worn * (1. - mask.r) * (1. - smoothstep(58., 90., radius));
            // Let the local rock, including its cracks and shadows, show through.
            let exposed_rock = max(rock_w, max(cover_map.g, cover_map.b));
            let earth = trail_soil(direct_lit, scour) * cast_ratio;
            let path = mix(earth, lit, 0.17 + 0.33 * exposed_rock);
            lit = mix(lit, snow_tread(lit,path,mix(snow,photo_snow,k),fresh), path_cover);
            let relief = path_cover * bare * near * (1. - smoothstep(0.06, 0.19, footprint));
            if cinema && relief > 0.001 {
                tread = mix(tread, trail_detail(in.world, footprint, wear, sun.xz), relief);
            }
        }
        local_lake = mask.r;
    }
    if frame.print_region.w > 0. {
        lit *= track_relief(in.world,geo_n,footprint,mix(snow,photo_snow,k),permanent,
            clamp(0.25*fleck+0.12*terrain_n.z,-0.26,0.26),path_cover,mineral);
    }
    // A continuous substrate scale runs from forest floor through grit
    // to exposed bedrock. A worn path or loose scree pulls it toward grit.
    let alpine = smoothstep(2200.,2580.,height);
    let ground_rock = max(rock_w, cover_map.b);
    let loose = smoothstep(0., 0.68, max(cover_map.g, path_cover));
    let soil = mix(max(ground_rock, alpine * 0.49), 0.5, loose);
    let blend = clamp(soil + 0.16 * margin, 0., 1.);
    // At launch the camera looks obliquely across several large triangles.
    // Ground derivatives jump at their edges. Use the smooth terrain normal
    // and the 55 degree field of view to filter nearby turf continuously.
    var soil_pixel = footprint;
    if school && dist < 43. {
        let projected = 1.04 * dist / (max(1., frame.params.z) * max(0.14, dot(geo_n,view_dir)));
        soil_pixel = mix(projected, footprint, smoothstep(25.,43.,dist));
    }
    if dist < 43. && soil_pixel < 0.45 {
        // A 13 mm grain should disappear before a pixel covers it. Fade
        // both bands individually to avoid sparkling on a moving camera.
        let grain = ridge_noise(in.world.xz*18.7) * (1. - smoothstep(0.013, 0.043, soil_pixel));
        let mottling = 0.5+0.5*ridge_noise(in.world.xz*1.35);
        let near = (1.-smoothstep(8.,43.,dist))*(1.-smoothstep(0.06,0.45,soil_pixel));
        let turf = mix(vec3<f32>(0.122,0.132,0.039),vec3<f32>(0.34,0.31,0.155),mottling);
        let gravel = mix(vec3<f32>(0.18,0.148,0.103),vec3<f32>(0.41,0.36,0.28),mottling);
        let gravel_weight = select(max(path_cover, max(rock_w, alpine)), smoothstep(0.05, 0.5, blend), cinema);
        var substrate = mix(turf,gravel,gravel_weight);
        if detailed {
            // Darker, cooler earth on the tread, green between the clumps.
            substrate *= mix(vec3<f32>(0.62,0.78,0.51),vec3<f32>(0.64,0.63,0.68),gravel_weight);
        }
        lit = mix(lit,substrate*light,near*(0.50+0.26*path_cover)*bare);
        let grit = ridge_noise(in.world.xz*76.3) * (1. - smoothstep(0.003, 0.010, soil_pixel));
        var texture_band = grain*0.35+grit*0.24;
        if school && soil_pixel < 0.135 {
            // Keep clumps of cut grass legible after individual blades fade.
            let tufts = ridge_noise(in.world.xz*7.2 + mottling*0.45);
            texture_band += tufts * 0.27 * (1.-smoothstep(0.047,0.135,soil_pixel));
        }
        lit *= 1.+near*bare*(texture_band+(mottling-0.5)*0.26);
    }
    if frame.photo_gain.w>=2. && dist<95. && soil_pixel<0.24 && bare>0. {
        // Preserve the photographed patches of grass and stone on a
        // receding hillside instead of painting broad bands of substrate.
        let photo_share = 0.58 * coverage_photo * smoothstep(8., 46., dist);
        let close = (1. - smoothstep(32., 95., dist)) * (1. - photo_share);
        // Fade through the shared grit layer at both transitions. A fully
        // covered pixel still reads just one complete material.
        let layer = select(3, 6, blend > 0.5);
        let amount = select(0., smoothstep(0.08, 0.39, abs(blend - 0.5)),
            frame.photo_gain.w >= select(3., 4., layer == 6));
        let du = ground_uv(dx);
        let dv = ground_uv(dy);
        var mapped = lit;
        if amount < 1. {
            mapped = mineral_layer(lit,in.world,geo_n,visibility,du,dv,0);
        }
        if amount > 0. {
            mapped = mix(mapped, mineral_layer(lit,in.world,geo_n,visibility,du,dv,layer), amount);
        }
        lit=mix(lit,mapped,close*bare*(1.-smoothstep(0.10,0.24,soil_pixel)));
    }
    // Level 5 adds the seamless granite used on the climbing approach.
    // Keep baked contact shadows but reuse the terrain lighting. Crossfade
    // two sizes in broad patches to break up repetition without blurring
    // individual stones everywhere.
    if frame.photo_gain.w >= 5. && dist < 48. && soil_pixel < 0.075 {
        let gravel = bare * max(cover_map.g, 0.64 * path_cover)
            * (1. - smoothstep(30., 48., slope)) * (1. - smoothstep(18., 48., dist))
            * (1. - smoothstep(0.018, 0.075, soil_pixel));
        if gravel > 0.001 {
            let uv = in.world.xz / 3.6;
            let blocks = textureSampleGrad(strata_maps, strata_sampler, uv, 9, dx.xz / 3.6, dy.xz / 3.6).rgb;
            let rot = mat2x2<f32>(vec2<f32>(0.8, 0.6), vec2<f32>(-0.6, 0.8)) * (1. / 1.8);
            let chips = textureSampleGrad(strata_maps, strata_sampler, rot * in.world.xz, 9,
                                          rot * dx.xz, rot * dy.xz).rgb;
            let fine = smoothstep(-0.22, 0.22, ridge_noise(uv * 1.7) + 0.3 * path_cover);
            let granite = mix(blocks, chips, fine);
            lit = mix(lit, granite * granite * light, gravel * 0.87);
        }
    }
    // Apply the beam after path and rock replacement, before contact shading.
    lit += headlamp_light(in.world,geo_n)*(vec3<f32>(0.40)+mix(color,photo_rgb,k));
    lit *= tread;
    var contact_dist = dist;
    if school { contact_dist = distance(in.world.xz,frame.contact.xy); }
    if contact_dist < frame.contact.w {
        let uv=(in.world.xz-frame.contact.xy)*frame.contact.z+0.5;
        let shade_at_foot=textureSampleLevel(contact_map,ortho_sampler,uv,0.).r;
        lit *= 1.-select(0.42,0.72,detailed)*shade_at_foot*(1.-smoothstep(frame.contact.w*0.6,frame.contact.w,contact_dist));
        if cinema {
            // A broad occlusion skirt around the compact contact mark.
            // Offset the sunward lookup so the shadow falls down-sun.
            let step_uv = frame.contact.z * 0.19;
            let cast_contact = textureSampleLevel(contact_map,ortho_sampler,uv + sun.xz * step_uv,0.).r;
            let side = vec2<f32>(step_uv, 0.);
            let ao = textureSampleLevel(contact_map,ortho_sampler,uv + side,0.).r
                + textureSampleLevel(contact_map,ortho_sampler,uv - side,0.).r
                + textureSampleLevel(contact_map,ortho_sampler,uv + side.yx,0.).r
                + textureSampleLevel(contact_map,ortho_sampler,uv - side.yx,0.).r;
            let fade = 1. - smoothstep(frame.contact.w*0.55,frame.contact.w,contact_dist);
            lit *= 1. - fade * (1. - shade_at_foot) * (0.045 * ao + 0.27 * cast_contact * visibility * daylight());
        }
        if detailed { lit *= canopy_shade(in.world,sun); }
    }
    lit *= sail_shade(in.world, sun, visibility);
    let coverage = lake_coverage(in.world,radius,local_lake);
    if coverage > 0. {
        var water = lake_surface(in.world,vec3<f32>(0.016,0.165,0.21)*light,lit,visibility,frame.photo_gain.w > 0.);
        if frame.swimmer.w >= 0.0 && radius < 5.0 {
            let time = frame.params.x;
            let p = in.world.xz;
            // Break up long wave fronts and filter tiny ripples near the horizon.
            let rough = noise_d(vec3<f32>(p*0.68, time*0.37));
            let ripple = sin(p.x*3.1+p.y*5.7+time*1.6+rough.x*4.2)
                + sin(p.y*8.3-p.x*1.3-time*2.7+rough.y*1.4);
            let chop = sin(p.x*16.0+p.y*11.2+ripple-time*3.1+rough.z);
            let forward = vec2<f32>(sin(frame.swimmer.z),cos(frame.swimmer.z));
            let along = dot(delta,forward);
            let lateral = abs(dot(delta,vec2<f32>(forward.y,-forward.x)));
            let trail = lateral+0.41*along-0.42;
            let wake = exp(-12.0*abs(trail+0.06*ripple))*smoothstep(0.1,0.8,-along)*min(frame.swimmer.w,1.0);
            let ringlets = pow(0.5+0.5*sin(16.0*radius-time*5.0+ripple*0.55),6.0);
            let foam = (0.32*ringlets*exp(-1.3*radius)+0.4*wake)*(1.0-smoothstep(1.0,4.0,radius));
            water += light*foam*(0.68+0.32*chop);
        }
        lit = mix(lit,water,coverage);
    }

    if frame.photo_gain.w > 0. && frame.lake.w>0. && radius<58. && footprint<0.16 && bare>0. {
        let bank = (1.-smoothstep(34.,58.,radius))*(1.-smoothstep(0.052,0.16,footprint));
        lit = shore_stones(lit,in.world,local_lake,footprint,visibility,bank*bare*(1.-path_cover));
    }
    lit = flowing_water(lit,in.world,normalize(in.normal)) * site_shade(in.world) * eclipse_shade(in.world) + dawn_beam(in.world.xz);
    lit *= runner_shade(in.world,dot(geo_n,sun),visibility);
    let ring = selection_ring(in.world.xz);
    lit = mix(lit, vec3<f32>(1.0, 0.478, 0.239), clamp(ring, 0.0, 0.85));

    // Haze in the colour of the sky behind the point.
    let fog = fog_amount(in.world);
    if frame.photo_gain.w > 0. {
        lit = mountain_air(lit,in.world,-view_dir,dist);
    }
    lit = through_valley(sun_air(mix(lit, haze_color(-view_dir), fog), -view_dir, dist),in.world);
    return vec4<f32>(map_water(lit,in.world), 1.0);
}

// Imported tracks (US-11): each segment is widened in screen space, so a
// track keeps its pixel width at any distance. Vertices are pulled toward the
// camera along the view ray: the projection does not move, but the ribbon
// wins the depth test against coarse terrain tiles. A ridge in front still
// hides it.

struct TrackIn {
    @location(0) position: vec3<f32>,
    @location(1) other: vec3<f32>,
    @location(2) side: f32,
    @location(3) width_px: f32,
    @location(4) color: vec4<f32>,
}

struct TrackOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) color: vec4<f32>,
    @location(1) world: vec3<f32>,
    // 1 for the wide halo of the selected track, which pulses.
    @location(2) halo: f32,
}

fn pull_toward_camera(p: vec3<f32>) -> vec3<f32> {
    let to = p - frame.camera_pos.xyz;
    let d = max(length(to), 1.0e-3);
    let k = min((2.0 + 0.004 * d) / d, 0.5);
    return p - to * k;
}

@vertex
fn vs_track(in: TrackIn) -> TrackOut {
    var p = frame.view_proj * vec4<f32>(pull_toward_camera(in.position), 1.0);
    var o = frame.view_proj * vec4<f32>(pull_toward_camera(in.other), 1.0);
    // Clip the segment to the near plane (z = 0 in the wgpu depth range) so
    // the screen direction stays meaningful when one end is behind.
    if (p.z < 0.0 && o.z > 0.0) {
        p = mix(p, o, p.z / (p.z - o.z) + 1.0e-4);
    }
    if (o.z < 0.0 && p.z > 0.0) {
        o = mix(o, p, o.z / (o.z - p.z) + 1.0e-4);
    }
    let half_vp = 0.5 * frame.params.yz;
    let ps = p.xy / p.w * half_vp;
    let os = o.xy / o.w * half_vp;
    var dir = os - ps;
    let len = length(dir);
    if (len > 1.0e-4) {
        dir = dir / len;
    } else {
        dir = vec2<f32>(1.0, 0.0);
    }
    let normal = vec2<f32>(-dir.y, dir.x);
    let half_w = 0.5 * in.width_px * frame.params.w;
    // Sideways by half the width, and outward by as much to close the joins.
    let offset_px = normal * in.side * half_w - dir * half_w;
    var out: TrackOut;
    out.clip = vec4<f32>(p.xy + offset_px / half_vp * p.w, p.z, p.w);
    out.color = in.color;
    out.world = in.position;
    out.halo = select(0.0, 1.0, in.width_px >= 14.0);
    return out;
}

@fragment
fn fs_track(in: TrackOut) -> @location(0) vec4<f32> {
    // A share of the terrain's height fog, so far tracks sit in the haze.
    let fog = fog_amount(in.world) * 0.55;
    let haze = haze_color(normalize(in.world - frame.camera_pos.xyz));
    // Slow, slight pulse on the selected track's halo (period 1.6 s).
    let pulse = 1.0 + in.halo * 0.28 * sin(frame.params.x * 3.9270);
    return vec4<f32>(mix(in.color.rgb, haze, fog), clamp(in.color.a * pulse, 0.0, 1.0));
}
