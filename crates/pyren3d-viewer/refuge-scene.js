import { multiLevel } from "./refuge-layout.js";
import { maiaSeat, refugeActors, roomOccupants } from "./refuge-actors.js";
import { visitorMesh } from "./adventure-avatar.js";
import { renderMesh } from "./gear-render.js";

export function portrait(canvas, look) {
  canvas.width = 88;
  canvas.height = 144;
  renderMesh(canvas, visitorMesh(look), -0.5, 0.06);
}

// Coordinates in metres as in tools/huts.py. One indexed draw per Blender
// collection, plus individual batches for the occupants.
const huts = {
  "refuge:way/63820853": ["hospice", [0.21, 0.41, 0.42]],
  "refuge:way/220270171": ["renclusa", [0.11, 0.32, 0.26]],
  "refuge:way/390374444": ["llauset", [0.09, 0.51, 0.55]],
  "refuge:way/1190012180": ["venasque", [0.17, 0.34, 0.52]],
  "refuge:way/326817179": ["portillon", [0.53, 0.18, 0.14]],
  "refuge:node/11190742937": ["maupas", [0.79, 0.12, 0.36]],
};

const vertex = `#version 300 es
layout(location=0) in vec3 mm;
layout(location=1) in vec4 paint;
uniform vec3 eye, lid;
uniform float door;
uniform bool dynamicMesh;
uniform mat3 camera;
uniform vec2 lens;
out vec3 p;
out vec3 tint;
flat out int surface;
void main(){
  p = mm * .001;
  // The door, its glazing and its handle all rotate around the right stile.
  // Bounds are those of entrance() in tools/huts.py, excluding the frame.
  if (!dynamicMesh && door > 0. && abs(mm.x) < 690. && mm.y >= -3881. && mm.y < -3650.) {
    vec2 hinge = vec2(.685, -3.84);
    p.xy = hinge + mat2(cos(door),-sin(door),sin(door),cos(door)) * (p.xy - hinge);
  }
  // Lid and knob from hut_furniture.py. The pan rim stays put at 1312 mm.
  if (!dynamicMesh && abs(mm.x+4489.) <= 207. && abs(mm.y-2390.) <= 207.
    && mm.z >= 1305. && mm.z <= 1400. && mm.z != 1312.) p += lid;
  tint = paint.rgb / 255.;
  surface = int(paint.a);
  vec3 q = (p - eye) * camera;
  gl_Position = vec4(q.xy * lens, q.z * 1.002 - .08, q.z);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 p;
in vec3 tint;
flat in int surface;
uniform sampler2D wood, stone, tile, peaks, shade, print, directions;
uniform vec3 eye, accent;
uniform float daylight, storm, time, door, wing;
uniform bool dynamicMesh, snow, hospice, large;
out vec4 color;

float light(vec3 normal, vec3 source) {
  vec3 delta = source - p;
  return (.16 + .84 * max(0., dot(normal, normalize(delta)))) / (1. + .51 * dot(delta, delta));
}

// Keep the projection in sync with bake_shade() in tools/huts.py.
float ambient() {
  vec2 uv;
  if (large) {
    if (abs(p.z)<.001) uv = vec2(p.x+17.,p.y+4.);
    else if (p.x>=6. && abs(p.z-2.9)<.001) uv = vec2(p.x-6.,p.y+16.);
    else if (p.x<6. && abs(p.y-4.)<.001) uv = vec2(p.x+17.,8.+p.z);
    else if (p.x>=6. && abs(abs(p.y)-4.)<.001) uv = vec2(p.x-6.+wing,(p.y>0.?12.:16.)+p.z-2.9);
    else if (abs(p.x-6.)<.001 && p.z<3.35) uv = vec2(p.y+4.+2.*wing,12.+p.z);
    else if (abs(p.x-6.-wing)<.001) uv = vec2(p.y+4.+2.*wing,16.+p.z-2.9);
    else return .81 + .19*smoothstep(0.,.31,p.z-(p.x>6.?2.9:0.));
    return .27 + .73*texture(shade,uv*32./vec2(textureSize(shade,0))).r;
  }
  if (abs(p.z) < .001) uv = vec2(p.x+6.,p.y+4.);
  else if (p.z<4. && abs(abs(p.y)-4.) < .001) uv = vec2(p.x+6.,(p.y>0.?8.:12.)+p.z);
  else if (p.z<4. && abs(p.x+6.) < .001) uv = vec2(p.y+4.,16.+p.z);
  else if (p.z<4. && abs(p.x-6.-wing)<.001) uv = vec2(p.y+12.,16.+p.z);
  else if (p.z<4. && abs(p.x-6.) < .071) uv = vec2(p.y+20.,16.+p.z);
  else return .82 + .18*smoothstep(0.,.28,p.z);
  return .27 + .73 * texture(shade,uv/vec2(24,20)).r;
}

// Water stays on the pane as the camera moves. Flakes drift past it.
float randomCell(vec2 cell) {
  vec3 q = fract(cell.xyx * vec3(.1031,.103,.0973));
  q += dot(q,q.yzx + 33.33);
  return fract((q.x+q.y)*q.z);
}
vec3 windowView(vec2 pane) {
  vec3 ray = normalize(p-eye);
  vec2 view = vec2(.5+atan(ray.x,ray.y)/6.2831853,clamp(.5-asin(ray.z)/2.35619,.002,.998));
  vec3 sky = mix(vec3(1.,.96,.86),vec3(.29,.62,.97),smoothstep(-.03,.62,ray.z));
  float glint = 0.;
  if (storm > .0) {
    vec2 grid = pane * vec2(23.,snow ? 8. : 3.5);
    float speed = randomCell(vec2(floor(grid.x),.3));
    grid.y += speed * 7. + time*(snow ? 2.+speed : .12+.45*speed);
    float seed = randomCell(floor(grid));
    vec2 d = fract(grid)-vec2(.24+.52*seed,.51);
    if (snow) d.x += .19*sin(2.*time+seed*28.);
    d.y *= snow ? 2.8 : 4.7;
    float radius = length(d);
    float drop = (1.-smoothstep(.035,.14,radius)) * smoothstep(.16,.67,seed);
    if (snow) glint = drop;
    else {
      view += d*.15*drop;
      float trail = (1.-smoothstep(.005,.04,abs(d.x)))*smoothstep(.0,.11,d.y)
                    *(1.-smoothstep(.1,2.1,d.y));
      glint = drop*(.34-6.*d.y) + .17*trail*seed;
    }
  }
  vec4 ridge = texture(peaks,view);
  vec3 valley = mix(sky, ridge.rgb*1.1+.08, ridge.a);
  valley = mix(valley,vec3(.68,.75,.81),storm*(.79-.4*ridge.a));
  vec3 dawn = mix(vec3(1.11,.66,.42),vec3(1.),smoothstep(.35,1.,daylight));
  return mix(valley*vec3(.12,.2,.39),valley*dawn,sqrt(daylight)) + glint*(.26+.54*daylight);
}

void main(){
  if (!dynamicMesh && (door > 0. || eye.y < -3.84) && abs(p.x) < .68 && p.y < -3.849 && p.z < 2.26) discard;
  vec3 n = normalize(cross(dFdx(p), dFdy(p)));
  vec3 axis = abs(n);
  vec2 uv = axis.z > .7 ? p.xy : vec2(axis.x > axis.y ? p.y : p.x, p.z);
  vec3 base = tint;
  if (surface == 1) {
    vec3 grain = texture(wood, uv/2.2).rgb;
    base *= grain * vec3(1.33,1.42,1.53);
  }
  if (surface == 2) base *= texture(stone, uv/2.1).rgb;
  if (surface == 3) {
    vec3 clay = texture(tile, uv/2.95).rgb;
    base *= mix(clay, vec3(clay.r), .83) * 1.19;
  }
  if (surface == 4) {
    color = vec4(windowView(uv),1);
    return;
  }
  if (surface == 5) { color = vec4(tint,1); return; }
  if (surface == 6) {
    float x = 26.*p.x + 3.*sin(7.*p.z+time);
    float h = p.z + .052*sin(x+time*2.) + .085*cos(1.7*x-time*3.) + .035*sin(x*3.);
    float flame = (1.-smoothstep(.55,.78,h))*(1.-smoothstep(.31,.41,abs(p.x+3.95)));
    float coal = randomCell(floor(uv*vec2(23.,42.))) * (1.-smoothstep(.37,.48,p.z));
    vec3 heat = mix(vec3(.13,.043,.018),vec3(1.,.26,.025),smoothstep(.0,.55,flame));
    heat += vec3(.2,.65,.31)*smoothstep(.64,1.,flame)*(1.-coal);
    color = vec4(heat,1);
    return;
  }
  if (surface == 7) {
    vec2 blur = max(fwidth(uv)*68., vec2(.15));
    vec2 checks = smoothstep(-blur,blur,sin(uv*109.));
    base = mix(base,vec3(1.,.96,.89),.5*(checks.x+checks.y));
  }
  if (surface == 8) base = mix(vec3(1.),base,smoothstep(.08,.14,length(fract(uv*17.)-.5)));
  if (surface == 9 && p.z < 1.04+1.66*abs(fract(uv.x*.27)*2.-1.)) base = vec3(.51,.52,.52);
  if (surface == 10) base = texture(print,vec2((p.x-1.595)/3.38,.25+(2.18-p.z)*.625)).rgb;
  if (surface == 11) base = texture(print,vec2((p.x+5.585)/4.81,(2.848-p.z)*.665)).rgb;
  if (surface == 12) base = texture(print,vec2(.5+(p.x+3.8)/2.72,.25+(2.134-p.z)*.677)).rgb;
  if (surface == 13) base = accent;
  if (surface == 14) {
    float u = .5+(p.x-.31)/2.82;
    base = texture(directions,vec2(n.y>0.?1.-u:u, (n.y>0.?.375:.125)+(2.574-p.z)*.615)).rgb;
  }
  if (surface == 15) base = texture(directions,vec2(.5-(p.y+.32)/2.12,.625+(2.4-p.z)*.753)).rgb;

  if (surface == 16) base = texture(directions,vec2(.5+(p.x+9.)/2.56,.75+(1.66-p.z)*.41)).rgb;

  float sun = daylight * (1.-.52*storm);
  vec3 lit = mix(vec3(.43,.34,.31),vec3(.56,.55,.55),sun) + n.z*.094;
  float spots = light(n,vec3(-3.2,2.,2.85)) + light(n,vec3(2.,2.,2.85))
              + light(n,vec3(sign(p.x)*3.95,-2.,2.88)) + light(n,vec3(0.,-2.,2.94));
  lit += vec3(1.,.78,.53)*spots*(1.1-.31*sun)*(1.-.39*max(0.,-n.z));
  if (hospice) {
    float bar = light(n,vec3(-5.05,2.31,2.26)) + light(n,vec3(-.56,2.31,2.26));
    lit += vec3(.38,.245,.11)*bar*(1.-smoothstep(2.2,2.46,p.z));
    lit += vec3(.64,.43,.22)*light(n,vec3(clamp(p.x,9.3,11.4),-3.68,5.25));
  }
  if (large && p.x < -5.3) {
    float west = hospice ? 3.2 : 2.85;
    float bay = clamp(round((-p.x-(hospice?8.25:7.6))/west),0.,hospice?2.:1.);
    float x = -(hospice?8.25:7.6)-bay*west;
    float lamps = light(n,vec3(x,-1.05,3.04)) + light(n,vec3(x,2.13,3.04));
    lit += vec3(1.,.82,.62)*lamps*1.13;
    lit += vec3(.78,.89,1.)*sun*light(n,vec3(x,-3.69,1.94))*1.44;
    vec2 beam = p.xz + (p.y+3.83)*vec2(.26,.63);
    float pane = abs(beam.x-x);
    float strip = (1.-smoothstep(.88,1.08,pane))*smoothstep(.01,.12,pane);
    lit += vec3(.63,.5,.31)*sun*max(0.,n.z)*strip*(1.-smoothstep(2.49,2.72,beam.y))
           *smoothstep(.62,1.,beam.y)*(1.-storm);
    if (!hospice) lit += vec3(.92,.78,.62)*light(n,vec3(-9.,4.4,2.51));
  } else if (!large && p.x>=6.) {
    // At Maupas the decks are lit from across the aisle, at Vénasque
    // the daylight comes through the narrow windows in the end wall.
    float x = 8.5 + 2.95*clamp(round((p.x-8.5)/2.95),0.,wing>8.?2.:1.);
    lit += vec3(1.,.86,.68)*(light(n,vec3(x,-1.1,3.26)) + light(n,vec3(x,1.91,3.26)));
    vec3 pane = wing>8. ? vec3(min(x,11.58),3.83,1.74) : vec3(11.88,sign(p.y)*1.56,1.55);
    lit += vec3(.79,.91,1.)*sun*light(n,pane)*1.57;
  } else if (large && p.x>=6.) {
    lit += vec3(1.,.8,.58)*(light(n,vec3(clamp(p.x,7.,wing+4.84),.36,5.95))
        + .67*light(n,vec3(7.,-2.,5.52)) + .47*light(n,vec3(10.,-1.6,5.48)));
    lit += vec3(.76,.9,1.)*sun*(light(n,vec3(wing+5.6,.14,4.72))+light(n,vec3(7.,3.68,4.68)));
  } else if (large && p.y < -1.6 && p.x > 1.4) {
    float x = clamp(p.x,2.22,5.38);
    lit += vec3(1.,.77,.5)*light(n,vec3(x,-1.96,1.82+(x-1.6)*2.9/4.4));
  } else if (!large || p.x>0.) {
    lit += vec3(.76,.9,1.)*sun*(light(n,vec3(sign(p.x)*5.95, .97,2.1))+
                   (large ? 0. : light(n,vec3(sign(p.x)*5.95,-1.6,2.1))))*.95;
  }
  float fire = 1.57+.115*sin(time*5.)+.083*sin(time*9.7)+.042*sin(time*13.4);
  lit += vec3(1.,.39,.082)*light(n,vec3(-3.95,-2.62,.65))*fire;
  // Project the western casements across the aisle, including the sill
  // and mullions. A softer pool of light remains in overcast weather.
  vec2 pane = p.yz + (p.x+5.85)*vec2(.28,.334);
  float distanceToFrame = min(abs(pane.x-.97), abs(pane.x+1.6));
  float beam = (1.-smoothstep(.71,.83,distanceToFrame))*smoothstep(0.,.11,distanceToFrame)
             * smoothstep(.96,1.08,pane.y)*(1.-smoothstep(2.54,2.68,pane.y))
             * smoothstep(.0,.13,abs(pane.y-2.246));
  float aisle = smoothstep(-2.61,-2.36,p.x);
  float table = smoothstep(.76,.81,p.z);
  if (!large) lit += vec3(.54,.42,.26) * max(0.,n.z) * max(aisle,table) * beam * sun * (1.-storm);
  if (dynamicMesh) lit += vec3(.23,.215,.21) * (.6+.4*dot(n,normalize(eye-p)));
  vec3 rgb = base * lit * ambient();
  // Roll off bright lamps on pale walls and skin.
  vec3 excess = max(vec3(0.),rgb-.78);
  color = vec4(min(vec3(.78),rgb) + excess/(1.+excess*4.4),1.);
}`;

// A single atlas for the hut name, paper map and chalkboard.
function signs(name, atlas) {
  const panel = document.createElement("canvas");
  panel.width = 1024;
  panel.height = 512;
  const c = panel.getContext("2d");
  c.fillStyle = "#183737";
  c.fillRect(0, 0, 1024, 512);
  c.textAlign = "center";
  c.fillStyle = "#ffe6b7";
  c.font = "bold 63px Georgia, serif";
  c.fillText(name.toUpperCase(), 512, 87, 947);
  c.drawImage(atlas, 0, 128, 512, 384);
  c.fillStyle = "#192a29";
  c.fillRect(512, 128, 512, 384);
  c.font = "italic 54px Georgia, serif";
  c.fillStyle = "#fff6da";
  c.fillText("À la carte", 768, 218);
  c.font = "italic 33px Georgia, serif";
  ["Menu montagnard", "Demi-pension", "Petit-déjeuner"].forEach((label, i) => c.fillText(label, 768, 299 + 61*i));
  return panel;
}

function wayfinding(house) {
  const panel = document.createElement("canvas");
  panel.width = 1024;
  panel.height = 512;
  const c = panel.getContext("2d");
  const spanish = house === "renclusa" || house === "llauset";
  const dining = spanish ? "COMEDOR" : house === "portillon" ? "BIBLIOTHÈQUE" : "RESTAURANT";
  const beds = house === "llauset" ? "HABITACIONES" : spanish ? "DORMITORIO" : "DORTOIR";
  c.fillStyle = spanish ? "#183847" : "#1d5247";
  c.fillRect(0,0,1024,512);
  c.fillStyle = "#fff1ce";
  c.textAlign = "center";
  c.font = "bold 61px sans-serif";
  for (const [i, label] of [`←  ${dining}    ·    ${beds}  →`, `←  ${beds}    ·    ${dining}  →`,
    house === "llauset" ? "ZAPATERO     /     CASIERS" : "TAQUILLAS     /     CASIERS"].entries()) c.fillText(label,512,86+i*128,953);
  if (house === "portillon") {
    c.fillStyle = "#1f302f";
    c.fillRect(0,256,1024,256);
    c.fillStyle = "#f8edd3";
    c.font = "italic 55px Georgia, serif";
    c.fillText("La table du Portillon",512,325);
    c.fillRect(247,345,530,2);
    c.font = "italic 41px Georgia, serif";
    c.fillText("Soupe     ·     Omelette     ·     Sandwich",512,405);
    c.fillText("Petit-déjeuner      /      Épicerie",512,475);
  }
  return panel;
}

async function resource(name, signal) {
  const response = await fetch("assets/huts/" + name, { signal });
  if (!response.ok) throw Error(name);
  if (name.endsWith(".bin")) return response.arrayBuffer();
  return createImageBitmap(await response.blob(), { premultiplyAlpha: "none" });
}

// Use the very same triangles for taps and rendering. Five shorts per vertex
// cover XYZ in millimetres and the four bytes of paint without copying them.
export function roomGeometry(common, room, house) {
  const large = multiLevel(house);
  const occupants = roomOccupants(house);
  const meshes = [common, room].map(data => {
    const count = new DataView(data).getUint16(0, true);
    return { vertices: new Int16Array(data, 2, count*5), indices: new Uint16Array(data, 2+count*10) };
  });
  const [furniture, shell] = meshes;
  meshes.push(...occupants.meshes,...occupants.scenery);
  function pick([x,y,z], [dx,dy,dz], point) {
    const ox = 1000*x, oy = 1000*y, oz = 1000*z;
    let nearest = Infinity, hit;
    // Two-sided Möller–Trumbore. Even a non-interactive surface blocks the ray.
    for (const mesh of meshes) {
      const { vertices: v, indices } = mesh;
      for (let i=0; i<indices.length; i+=3) {
        const a = 5*indices[i], b = 5*indices[i+1], c = 5*indices[i+2];
        const bx = v[b]-v[a], by = v[b+1]-v[a+1], bz = v[b+2]-v[a+2];
        const cx = v[c]-v[a], cy = v[c+1]-v[a+1], cz = v[c+2]-v[a+2];
        const px = dy*cz-dz*cy, py = dz*cx-dx*cz, pz = dx*cy-dy*cx;
        const det = bx*px + by*py + bz*pz;
        if (!det) continue;
        const tx = ox-v[a], ty = oy-v[a+1], tz = oz-v[a+2];
        const u = (tx*px + ty*py + tz*pz)/det;
        if (u < 0 || u > 1) continue;
        const qx = ty*bz-tz*by, qy = tz*bx-tx*bz, qz = tx*by-ty*bx;
        const w = (dx*qx + dy*qy + dz*qz)/det;
        if (w < 0 || u+w > 1) continue;
        const t = (cx*qx + cy*qy + cz*qz)/det;
        if (t <= 0 || t >= nearest) continue;
        nearest = t;
        hit = mesh;
      }
    }
    if (hit?.key) return hit.key;
    const X = ox+dx*nearest, Y = oy+dy*nearest, Z = oz+dz*nearest;
    // Take the actual triangle hit on inclined or raised floors. A ray
    // intersected with z=0 would land metres behind the tapped tread.
    if (point && hit) point.push(X/1000,Y/1000);
    if (hit === shell && large) {
      if (Z < 1) return "floor";
      // Hanging board, legible from either side. Each half walks to its room.
      if (Z > 2330 && Z < 2820 && Math.abs(Y-1890)<71 && Math.abs(X-310)<1460)
        return X < 310 ? "restaurant" : "bedroom";
      if (X >= 6000 && Z >= 2899 && Z <= 2920) return "floor";
      if (X >= 1580 && X < 6000 && Y < -1650 && Z < 280+(X-1600)*2.9/4.4) return "floor";
      const bridge = house === "llauset";
      const u = X - (bridge ? 2000 : 0);
      if (u > 8130 && u < 12830 && Math.abs(Y)<3950 && Z < 5180 &&
          (Y < -2700 || (bridge ? Y > 2770 && X > 11600 || Y > 1580 && X > 13800 : Y > 2650 && X > 10500)))
        return "dorm";
      if ((house === "renclusa" || bridge) && X >= 1550 && X < 2630 && Y >= -1500 && Y < 860 && Z < 2600)
        return "locker";
      if (house === "portillon" && X < -7340 && X > -11640 && Y > 2950 && Z < 2340)
        return Z < 1050 ? "guide" : "buffet";
      if (X < -6360 && Y > 2950 && Z < (house === "hospice" ? 1510 : 2310)) return "buffet";
      if (X < -6750 && X > -9460 && Y > -1700 && Y < 390 && Z < 1320) return "seat";
      return null;
    }
    if (hit === shell) {
      if (Z < 1) return "floor";
      // Both single-storey huts have a flush threshold, on opposite sides of the hall.
      const decks = house === "maupas";
      if (Math.abs(X-6000)<190 && Math.abs(Y-(decks ? 1588 : -1475))<(decks ? 810 : 340) &&
          Z>2380 && Z<2870) return "bedroom";
      if (decks) {
        if (X > 6660 && X < 14940 && Y < -1730 && Y > -3960 && Z < 3220) return "dorm";
        if (Y > 3570 && X > -450 && X < 3430) return X > 1450 ? "map" : "board";
        if (Y > 1910 && X < -660 && Z < 1050) return X < -3920 ? "kitchen" : X > -2360 ? "shop" : "advice";
      } else if (house === "venasque" && Z < 2310 && (
        X > 7620 && X < 11900 && Math.abs(Y) > 2720 && Math.abs(Y)<3950 ||
        X > 6120 && X < 7330 && Y > -350 && Y < 3850)) return "dorm";
      if (X>2580 && X<5230 && Y>-1700 && Y<380 && Z<1320) return "seat";
    }
    if (hit !== furniture) return null;
    if (Y < 0) return X < -1000 ? "bench" : Z < 22 ? "floor" : "exit";
    // Counter bays, chalkboard behind the keeper, notices and gear rack.
    if (X > -500) return X < 1460 ? "board" : X < 3460 ? "map" : "pack";
    if (Z > 2430) return null; // Hut name.
    if (X < -3920) return "kitchen";
    if (X > -2360) return "shop";
    return Y > 3800 ? "kitchen" : "advice";
  }
  return { meshes, pick, occupants };
}

export async function interior(canvas, journal, signal) {
  const [name, accent] = huts[journal.room] || huts["refuge:way/63820853"];
  const large = multiLevel(name);
  const [common, room, shade, wood, stone, tile, peaks, atlas] = await Promise.all([
    "common.bin", name + ".bin", "shade-"+name+".webp", "oak_wood_planks.webp", "rustic_stone_wall.webp",
    "brown_floor_tiles.webp", "view-" + name + ".webp", "map.webp",
  ].map(file => resource(file, signal)));
  signal.throwIfAborted();
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl || gl.isContextLost()) throw Error("WebGL 2");
  const program = gl.createProgram();
  signal.addEventListener("abort", () => { gl.useProgram(null); gl.deleteProgram(program); });
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  const uniform = key => gl.getUniformLocation(program, key);
  gl.uniform3fv(uniform("accent"), accent);
  gl.uniform1i(uniform("hospice"), name === "hospice");
  gl.uniform1i(uniform("large"), large);
  gl.uniform1f(uniform("wing"), name === "llauset" || name === "maupas" ? 9 : name === "venasque" ? 6 : 7);
  const images = { wood, stone, tile, peaks, shade, print: signs(journal.at, atlas) };
  if (large) images.directions = wayfinding(name);
  Object.entries(images).forEach(([key, image], i) => {
    const texture = gl.createTexture();
    signal.addEventListener("abort", () => gl.deleteTexture(texture));
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniform(key), i);
    image.close?.();
  });
  atlas.close();
  const { meshes, pick, occupants } = roomGeometry(common, room, name);
  signal.addEventListener("abort",occupants.dispose,{once:true});
  // Static Blender meshes, skinned characters and loose objects all use
  // signed XYZ millimetres and four paint bytes. Keep one VAO per stream.
  function meshSlot(indexed) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    function allocate(target) {
      const id = gl.createBuffer();
      gl.bindBuffer(target, id);
      signal.addEventListener("abort", () => gl.deleteBuffer(id));
      return id;
    }
    const buffer = allocate(gl.ARRAY_BUFFER);
    if (indexed) allocate(gl.ELEMENT_ARRAY_BUFFER);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 3, gl.SHORT, false, 10, 0);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, false, 10, 6);
    signal.addEventListener("abort", () => gl.deleteVertexArray(vao));
    return { vao, buffer };
  }
  const draws = meshes.map(mesh => {
    const { vao, buffer } = meshSlot(true);
    if (!mesh.key) {
      gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    }
    return { vao, buffer, mesh };
  });
  const { vao: actors, buffer } = meshSlot(false);
  let bytes = new DataView(new ArrayBuffer(0));
  let lastFaces;
  function stream(faces) {
    gl.bindVertexArray(actors);
    if (lastFaces === faces) {
      gl.drawArrays(gl.TRIANGLES, 0, 3*faces.length);
      return;
    }
    lastFaces = faces;
    const size = 30 * faces.length;
    if (size > bytes.byteLength) bytes = new DataView(new ArrayBuffer(size));
    let offset = 0;
    for (const face of faces) {
      const color = (parseInt(face[3].slice(1),16) << 8) | (face[4] ?? 0);
      for (let i=0; i<3; i++) {
        const xyz = face[i];
        for (let j=0; j<3; j++) bytes.setInt16(offset+2*j,Math.round(xyz[j]*1000),true);
        bytes.setUint32(offset+6,color);
        offset += 10;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bytes.buffer,0,size), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, 3*faces.length);
  }
  // At most the walker and one table companion. Upload topology once per
  // outfit and keep the packed stream out of the triangle-array fallback.
  const slots = [];
  function bodySlot() {
    const { vao, buffer } = meshSlot(true);
    let last;
    return body => {
      gl.bindVertexArray(vao);
      if (body.indices !== last) {
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, body.indices, gl.STATIC_DRAW);
        last = body.indices;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, body.vertices, gl.DYNAMIC_DRAW);
      gl.drawElements(gl.TRIANGLES, last.length, gl.UNSIGNED_SHORT, 0);
    };
  }
  function draw({ eye, camera, width, height, focal, door=0, lid, faces, bodies, cinematic }, light, storm, time, moving) {
    const ratio = Math.min(devicePixelRatio, 1.75, Math.sqrt((moving ? 340000 : 1500000)/(width*height)));
    const w = Math.round(width*ratio), h = Math.round(height*ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0,0,w,h);
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(uniform("camera"), false, camera);
    gl.uniform3fv(uniform("eye"), eye);
    gl.uniform2f(uniform("lens"), 2*focal/width, 2*focal/height);
    gl.uniform1f(uniform("daylight"), light);
    gl.uniform1f(uniform("storm"), Math.abs(storm));
    gl.uniform1i(uniform("snow"), storm < 0);
    gl.uniform1f(uniform("time"), time);
    if (cinematic) occupants.beds(cinematic,time);
    else {
      occupants.update(time);
      door = occupants.door;
      lid = occupants.lid;
    }
    gl.uniform1f(uniform("door"), door);
    gl.uniform3fv(uniform("lid"), lid ?? [0,0,0]);
    gl.uniform1i(uniform("dynamicMesh"), 0);
    for (const batch of draws) {
      const { mesh, vao, buffer } = batch;
      if (!mesh.indices.length) {
        batch.revision = mesh.revision;
        continue;
      }
      // Keep the host, seated companion and real visitors in the room
      // through the threshold shot. Dining supplies its own close-up actors.
      if (mesh.key && cinematic) {
        const crossing = cinematic === "arrival" || cinematic === "departure";
        if (!["bench","dorm","people"].includes(mesh.key) &&
            !(crossing && occupants.meshes.includes(mesh))) continue;
      }
      gl.bindVertexArray(vao);
      if (mesh.key) {
        gl.uniform1i(uniform("dynamicMesh"), 1);
        if (mesh.indices !== batch.indices) {
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
          batch.indices = mesh.indices;
        }
        if (mesh.revision !== batch.revision) {
          gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
          gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.DYNAMIC_DRAW);
          batch.revision = mesh.revision;
        }
      }
      gl.drawElements(gl.TRIANGLES,mesh.indices.length,gl.UNSIGNED_SHORT,0);
    }
    if (faces || bodies?.length) gl.uniform1i(uniform("dynamicMesh"), 1);
    if (faces?.length) stream(faces);
    bodies?.forEach((body, i) => (slots[i] ??= bodySlot())(body));
  }
  const seat = maiaSeat(name);
  function gestures(time, inView) {
    const host = inView([-3.1,3.04,1.56]) || inView([-4.48,2.4,1.34]);
    const guests = inView(seat) || inView([seat[0]+.782,.025,1.22]) ||
      inView([0,-3.69,1.62]) || inView([.44,.88,1.22]) || inView([large ? -4 : 2,.88,1.22]);
    if (!host && !guests) return false;
    occupants.update(time);
    return draws.some(({ mesh, revision }) => mesh.revision !== revision &&
      ((host && mesh.key === "advice") || (guests && mesh.key === "seat")));
  }
  return { draw, pick, house:name, seat, refugeActors: look => refugeActors(look,name),
    guests: occupants.guests, gestures,
    conditions:occupants.conditions, dialogue:() => occupants.dialogue };
}
