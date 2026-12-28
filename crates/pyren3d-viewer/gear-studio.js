// Close-up Blender layers for the interactive portrait and storage previews.
// The trail rig remains responsible for poses involving grips and climbing gear.
import { gearColors } from "./gear-models.js";

const pending = new Map();
export function studioAsset(kind) {
  if (!kind || kind === "bag") return "assets/adventure-studio.bin";
  if (["food","meal","bottle","care"].includes(kind)) return "assets/gear-supplies.bin";
  if (["camp","battery","binoculars","chart","gps"].includes(kind)) return "assets/gear-camp.bin";
  if (["top","middle","jacket","shorts","shoes","climbingShoes","watch","lamp"].includes(kind))
    return "assets/gear-clothes.bin";
  return "assets/gear-alpine.bin";
}

export function loadStudio(kind) {
  const asset = studioAsset(kind);
  if (pending.has(asset)) return pending.get(asset);
  const request = fetch(asset)
    .then(response => {
      if (!response.ok) throw new Error("Missing studio");
      return response.arrayBuffer();
    })
    .then(decodeStudio)
    .catch(() => {
      pending.delete(asset);
      return null;
    });
  pending.set(asset, request);
  return request;
}

// AVS1, exported by tools/studio_bake.py. Each group uses local indices and
// 12 bytes per vertex (3 positions, 3 normals, ambient visibility, material).
export function decodeStudio(bytes) {
  const view = new DataView(bytes);
  if (view.getUint32(0) !== 0x41565331) throw new Error("Unknown studio revision");
  const size = view.getUint32(4, true);
  const [shapes, palette, recipes] = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, size)));
  const parts = new Map();
  let offset = size + 8;
  for (const [name, [count, length]] of Object.entries(shapes)) {
    if (count < 1 || count > 65536 || offset+12*count+2*length > bytes.byteLength)
      throw new Error("Truncated studio layer");
    const xyz = new Float32Array(count*3);
    const normals = new Float32Array(count*3);
    const visibility = new Float32Array(count);
    const paint = new Uint16Array(count);
    for (let i=0; i<count; i++, offset+=12) {
      for (let k=0; k<3; k++) {
        xyz[3*i+k] = view.getInt16(offset+2*k, true)/16000;
        normals[3*i+k] = view.getInt8(offset+6+k)/127;
      }
      visibility[i] = view.getUint8(offset+9)/255;
      paint[i] = view.getUint16(offset+10, true);
      if (paint[i] >= palette.length) throw new Error("Invalid studio fabric");
    }
    const indices = new Uint16Array(bytes, offset, length);
    if (length % 3 || indices.some(i => i >= count)) throw new Error("Invalid studio face");
    parts.set(name, { count, xyz, normals, visibility, paint, indices });
    offset += length*2;
  }
  if (offset !== bytes.byteLength) throw new Error("Unexpected studio size");
  if (recipes) {
    for (const { parts: layers, angle, scale, roll = 0 } of Object.values(recipes)) {
      if (!layers.length || layers.some(name => !parts.has(name)) ||
          angle.length !== 2 || !angle.every(Number.isFinite) || !Number.isFinite(roll) ||
          (scale && (scale.length !== 3 || !scale.every(x => Number.isFinite(x) && x > 0))))
        throw new Error("Invalid studio recipe");
    }
  } else if (!parts.has("pack") || !parts.has("head")) throw new Error("Incomplete studio");
  return { parts, palette, recipes };
}

const face = new Set(["head","hair","hairline","lamp","cap","beard","locks","ponytail"]);
const outfit = new Set(["shoes","shorts","lamp","watch","top","middle","jacket","bag"]);
const fabrics = {
  fabric: "808080", knit: "808080", accent: "808080", label: "808080",
  skin: "e8a36e", hair: "432520", jacket: "e84129", shirt: "258699",
  shorts: "397761", shoes: "19868f", laces: "eaff50", pack: "234671", flask: "c0cbd9",
};
const rgb = hex => [0,2,4].map(i => parseInt(hex.slice(i,i+2),16));
function pigment([role, color], wardrobe) {
  const source = rgb(color);
  if (!wardrobe[role] || !fabrics[role]) return source;
  const target = rgb(wardrobe[role].replace(/^#/, "")), base = rgb(fabrics[role]);
  // Preserve piping, shadows and highlights when dyeing the fabric.
  return source.map((c,k) => c === base[k] ? target[k] : c < base[k] ? c*target[k]/base[k]
    : target[k]+(c-base[k])*(255-target[k])/(255-base[k]));
}

function outfitLayers(avatar, worn, layers, dye) {
  const has = kind => worn.find(item => item.kind === kind);
  const top = has("jacket") || has("middle") || has("top");
  const shoe = has("shoes");
  if (worn.some(item => !outfit.has(item.kind)) || (!top && avatar.female)) return false;
  layers.push("body", "head", "shorts", shoe ? "shoes" : "feet");
  if (avatar.style) {
    layers.push("hairline");
    if (!avatar.cap) layers.push("hair");
    if (avatar.style === 2) layers.push("ponytail");
    if (avatar.style === 3) layers.push("locks");
  }
  if (avatar.cap) layers.push("cap");
  if (avatar.beard) layers.push("beard");
  if (has("lamp")) layers.push("lamp");
  if (has("watch")) layers.push("watch");
  const shirt = top?.kind === "top" ? "shirt" : "jacket";
  layers.push(top ? shirt : "bare");
  if (top) dye[shirt] = gearColors(top.id).color;
  if (shoe) {
    const { color, accent } = gearColors(shoe.id);
    dye.shoes = color;
    if (shoe.id !== "chaussures-sentier") dye.laces = accent;
  }
  const bottom = has("shorts");
  if (bottom) dye.shorts = bottom.id === "short-trail" ? null : gearColors(bottom.id).color;
  return true;
}

export function studioMesh(studio, avatar, items, shades = {}, alpine) {
  if (studio.recipes) {
    const item = items[0];
    const spec = studio.recipes[item?.id];
    if (avatar || !spec?.parts) return null;
    const { color, accent } = gearColors(item.id);
    const dye = { fabric:color, knit:color, accent, jacket:color, shorts:color, shoes:color, laces:accent, ...spec.tints };
    const mesh = assemble(studio, spec.parts, dye, null, item, { scale:spec.scale });
    mesh.angle = spec.angle;
    mesh.roll = spec.roll || 0;
    return mesh;
  }
  const active = items.filter(i => i.qty !== 0);
  const worn = active.filter(i => i.slot === "worn");
  const carrier = avatar ? worn.find(i => i.kind === "bag") : items[0];
  const belt = carrier?.capacityMl === 2000 || carrier?.id === "ceinture-trail-2";
  const layers = [], dye = { ...shades };
  let poles;
  if (avatar) {
    // The Blender skin is the default second swatch under warm sunlight.
    if (avatar.skin === 1) delete dye.skin;
    if (active.some(i => i.slot === "hand")) return null;
    if (!outfitLayers(avatar, worn, layers, dye)) return null;
    const straps = active.filter(i => i.slot === "strap");
    if (straps.length) {
      if (!carrier || belt || straps.length !== 1 || straps[0].kind !== "poles" || !alpine?.recipes) return null;
      poles = studioMesh(alpine, null, straps);
      if (!poles?.layers.includes("a-poles")) return null;
    }
  } else if (carrier?.kind !== "bag") return null;
  if (carrier) {
    layers.push(belt ? "belt" : "pack");
    dye.pack = gearColors(carrier.id).color;
    if (carrier.capacityMl === 5000) layers.push("capacity5");
    if (carrier.capacityMl === 12000) layers.push("capacity12");
    if (carrier.capacityMl >= 20000) layers.push("load");
    for (const slot of belt ? ["pocket"] : ["pocket","flaskright","hose"]) {
      if (active.some(i => i.slot === slot)) layers.push(belt ? "beltflask" : slot);
    }
  }
  if (layers.some(name => !studio.parts.has(name))) return null;
  const mesh = assemble(studio, layers, dye, avatar, carrier, { poles });
  if (!avatar) {
    mesh.angle = carrier.capacityMl >= 20000 ? [2.57, .21] : [.49, carrier.capacityMl === 2000 ? .34 : .1];
  }
  return mesh;
}

const finishes = { woven:1, jacket:1, shirt:1, shorts:1, pack:1, metal:2, gloss:3, flask:3, knit:4 };
const textiles = new Set(["jacket", "shorts", "middle", "top"]);

function assemble(studio, layers, dye, avatar, carrier, { scale, poles }) {
  const colors = studio.palette.map(sample => pigment(sample, dye));
  const surfaces = studio.palette.map(([role]) => finishes[role] ||
    (role === "fabric" && textiles.has(carrier?.kind) ? 1 : 0));
  let n = poles?.ao.length || 0, m = poles?.indices.length || 0;
  for (const name of layers) {
    const part = studio.parts.get(name);
    n += part.count;
    m += part.indices.length;
  }
  const positions = new Float32Array(3*n), normals = new Float32Array(3*n);
  const paint = new Float32Array(3*n), ao = new Float32Array(n);
  const finish = new Uint8Array(n);
  const indices = new Uint32Array(m);
  let base = 0, at = 0;
  for (const name of layers) {
    const part = studio.parts.get(name);
    positions.set(part.xyz, 3*base);
    normals.set(part.normals, 3*base);
    ao.set(part.visibility, base);
    for (const index of part.indices) indices[at++] = base+index;
    const height = name !== "load" ? 1 : carrier.capacityMl <= 20000 ? .82 : carrier.capacityMl >= 50000 ? 1.13 : 1;
    for (let i=0; i<part.count; i++) {
      const j = 3*(base+i);
      paint.set(colors[part.paint[i]], j);
      finish[base+i] = surfaces[part.paint[i]];
      if (height !== 1 || scale) {
        if (scale) {
          for (let k=0; k<3; k++) {
            positions[j+k] *= scale[k];
            normals[j+k] /= scale[k];
          }
        } else {
          positions[j+1] = 1.2 + (positions[j+1]-1.2)*height;
          normals[j+1] /= height;
        }
        const norm = Math.hypot(normals[j], normals[j+1], normals[j+2]) || 1;
        for (let k=0; k<3; k++) normals[j+k] /= norm;
      }
      if (avatar && face.has(name)) {
        // Tilt the gaze a little above the horizon without moving the neck.
        if (name === "lamp" && avatar.cap) {
          positions[j] *= 1.1;
          positions[j+1] += .044;
          positions[j+2] *= 1.1;
        }
        tilt(positions, j, 1.54);
        tilt(normals, j, 0);
      }
    }
    base += part.count;
  }
  if (poles) {
    // The catalogue pair is already folded and sized. Turn it outwards
    // against the back panel, in the same depth buffer as the runner.
    const back = carrier.capacityMl >= 20000 ? -.392 : -.246;
    for (const index of poles.indices) indices[at++] = base + index;
    paint.set(poles.paint, 3*base);
    finish.set(poles.finish, base);
    ao.set(poles.ao, base);
    for (let i=0, j=3*base; i<poles.positions.length; i+=3, j+=3) {
      positions[j] = -poles.positions[i];
      positions[j+1] = 1.24 + poles.positions[i+1];
      positions[j+2] = back - poles.positions[i+2];
      normals[j] = -poles.normals[i];
      normals[j+1] = poles.normals[i+1];
      normals[j+2] = -poles.normals[i+2];
    }
    layers.push("poles");
  }
  return { indices, positions, paint, normals, ao, layers, finish, portrait: !!avatar,
    projected: new Float32Array(3*n), lit: new Float32Array(3*n) };
}

function tilt(a, i, pivot) {
  const y = a[i+1]-pivot, z = a[i+2];
  a[i+1] = pivot + .995*y + .1*z;
  a[i+2] = .995*z - .1*y;
}
