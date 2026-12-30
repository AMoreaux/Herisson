import { assetUrl } from "./public-assets.js";
// The two poses share a 512 × 1536 coordinate system. Clothing is projected
// onto each pose offline. Only the visible layers are composited here.
import { gearColors } from "./gear-models.js";
import { product } from "./race-catalog.js";
import { accessories, attachments, carried, grips } from "./runner-equipment.js";
import { garmentLayer } from "./runner-textiles.js";
import { sprites } from "./runner-sprites.js";

const width = 512, height = 1536;

export function portraitOutfit(avatar, items = []) {
  const active = items.filter(i => i.qty > 0);
  const worn = Object.fromEntries(active.filter(i => i.slot === "worn").map(i => [i.kind, i]));
  const top = worn.jacket || worn.middle || worn.top;
  const type = product(top?.id)?.vetement?.type_iso9920;
  const shell = !!worn.jacket || type === "veste_isolante";
  const long = !shell && (!!worn.middle || type === "maillot_long");
  const bag = worn.bag;
  const belt = bag && (bag.capacityMl === 2000 || bag.id === "ceinture-trail-2");
  const pack = bag && (bag.capacityMl >= 20000 || bag.id.startsWith("sac-"));
  const carrier = !bag ? null : belt ? "belt" : pack ? "pack" : "vest";
  const female = !!avatar.female;
  // A closed outer layer hides the midlayer and the shirt. The shorts go
  // under the untucked hem. Blades and bindings always go over the footwear.
  const layers = [worn.shorts, top, worn.shoes]
    .map(item => garmentLayer(item?.id, female)).filter(Boolean);
  const sheets = new Set(["base", ...layers.map(g => g.sheet)]);
  if (worn.watch || carrier === "vest") sheets.add("vest");
  if (worn.helmet || worn.harness || pack || belt || worn.crampons) sheets.add("alpine");
  const bottles = ["pocket", "flaskright"].map(slot =>
    bag && active.find(i => i.slot === slot && i.kind === "bottle"));
  const flasks = bottles.map(Boolean);
  const hose = active.find(i => i.slot === "hose");
  const hands = grips(active);
  const straps = Object.fromEntries(active.filter(i => i.slot === "strap").map(i => [i.kind, i]));
  const extended = [...Object.values(straps), ...Object.values(hands)];
  const padding = extended.length ? 128 : 0;
  if (worn.gps) sheets.add("tools");
  if ([...extended,...bottles,worn.chart,worn.binoculars,worn.lamp].some(i => i && sprites[i.id])) sheets.add("gear");
  return { female, layers, shell, long, carrier, sheets, worn, flasks,
    bottles, hose, hands, straps, padding };
}

// Only the head and the uncovered arms and legs show behind the clothing.
// The edge of the visible sleeve, collar and hem comes from the WebP alpha.
const cuts = {
  head: "M0 0H512V249H323L315 402H215L199 258H0Z",
  shortArms: [
    "M0 408H135L142 500L121 635L109 748H0Z M406 407H512V748H438L419 583Z",
    "M0 401H145L150 501L132 614L106 748H0Z M382 400H512V748H422L392 567Z",
  ],
  vest: [
    "M148 291L197 269C203 309 236 315 247 365L248 466Q240 564 214 571L157 581L138 467Q199 391 148 291Z M348 269L396 291Q377 323 401 455L384 578Q344 579 332 562Q312 506 313 368Q344 306 348 269Z",
    "M151 305L195 284Q201 319 240 379L238 488Q239 575 209 576L170 582L153 470Q186 371 151 305Z M332 284L377 302Q358 360 382 465L362 582Q324 580 316 559L301 385Q334 310 332 284Z",
  ],
  pack: [
    "M147 288L201 265Q239 347 166 503L139 564L123 555L148 472Q166 343 147 288Z M350 261L402 281L412 553L393 548L387 477Q347 384 350 261Z M187 385L376 381L381 410H187Z",
    "M148 302L201 277Q234 356 165 508L140 562L124 559L154 480Q172 355 148 302Z M334 277L384 296L395 554L375 550L358 468Q328 374 334 277Z M185 384H362L362 409H185Z",
  ],
  belt: [
    "M135 575Q220 589 246 610H330Q344 585 401 576L417 654L344 662L313 646H235L202 663L136 652Z",
    "M142 574Q204 586 235 609H324Q360 583 387 576L403 653L344 663L304 647H224L190 664L136 651Z",
  ],
  harness: [
    "M142 654L283 687L394 655L442 779L421 802L395 733L371 698L306 719V744L426 810V853L358 823L277 880L268 852L343 800L306 760L269 765L218 808L266 848L258 877L190 827L109 856L113 815L207 789L263 735V716L182 694L143 801L103 795Z",
    "M148 650L273 689L374 652L425 789L390 796L353 697L293 717V738L417 801L420 851L345 818L268 879L264 847L322 798L284 755L256 758L216 804L261 846L254 873L190 822L112 853V811L204 781L252 738V714L185 695L151 795L110 793Z",
  ],
};

function paintBody(ctx, o, draw, images) {
  const { female, layers, long, shell, worn } = o;
  const hasTop = layers.some(g => g.kind !== "shorts" && g.kind !== "shoes");
  const shod = layers.some(g => g.kind === "shoes");
  const ankle = shod ? 1390 : worn.crampons ? 1297 : height;
  const hips = female ? 662 : 691;
  const body = "M0 748H111L138 " + hips + "H399L427 748H512V1536H0Z";
  const arms = long || shell ? "" : cuts.shortArms[+female];
  const clip = hasTop ? cuts.head + arms + body : null;
  draw("base", clip, [0,0,width,ankle]);
  for (const {kind, sheet, sx, sy, w, h, x, y} of layers) {
    ctx.drawImage(images.get(sheet), sx, sy, w, h, x, y, w, h);
    // Without an outer top the man's singlet still hangs over the waistband.
    if (!female && !hasTop && kind === "shorts")
      draw("base","M123 674H414L410 718Q270 748 129 719Z");
  }
  if (worn.crampons) crampons(ctx, draw, worn.crampons.id, shod, female);
}

const bindings = {
  "petzl-leopard-flexlock": { color: [246, 151, 62] },
  "petzl-irvis-leverlock-fil": { color: [82, 151, 213], wire: true },
  "petzl-vasak-leverlock-fil": { color: [252, 197, 47], wire: true },
  "simond-makalu-12-semi-auto": { color: [186, 42, 38] },
  "simond-makalu-12-auto": { color: [177, 197, 211], wire: true },
};

// Isolate the two bindings and points. Keep the laces, socks and soles of
// the chosen pair visible through the openings in the metal and webbing.
function crampons(ctx, draw, id, shod, female) {
  const binding = bindings[id];
  const straps = "M65 1536V1450L93 1412L106 1393Q142 1375 182 1394L194 1409L190 1419L200 1429V1536Z" +
    "M322 1536V1415L338 1393Q374 1373 411 1391L469 1450V1536Z" +
    "M98 1429L114 1408Q151 1393 178 1409L162 1443Q128 1423 98 1429Z" +
    "M346 1408Q373 1393 400 1404L420 1429Q386 1422 363 1446Z" +
    "M88 1476Q95 1424 144 1451L148 1478Z M393 1479L399 1446Q447 1423 452 1475Z";
  ctx.save();
  if (shod) ctx.clip(new Path2D(straps), "evenodd");
  draw("alpine", "M0 1297H512V1536H0Z");
  ctx.restore();
  if (!binding) return;
  const block = ctx.getImageData(0,1380,width,105);
  const rgba = block.data;
  for (let i=0; i<rgba.length; i+=4) {
    const r=rgba[i], g=rgba[i+1], b=rgba[i+2];
    if (r>1.8*g && r>b*3 && r-b>86)
      for (let c=0; c<3; c++) rgba[i+c] = binding.color[c]*r/224;
  }
  ctx.putImageData(block,0,1380);
  if (binding.wire) {
    const wire = new Path2D(female
      ? "M81 1469Q116 1494 151 1472L160 1453M396 1472Q427 1493 453 1470"
      : "M78 1468Q109 1495 148 1474L157 1455M388 1470Q418 1491 454 1471");
    ctx.save();
    ctx.strokeStyle = "#101a23";
    ctx.lineWidth = 7;
    ctx.stroke(wire);
    ctx.strokeStyle = "#dfe1e0";
    ctx.lineWidth = 3;
    ctx.stroke(wire);
    ctx.restore();
  }
}

function equipment(ctx, o, draw) {
  const f = +o.female;
  const { worn, carrier } = o;
  if (carrier === "vest") {
    draw("pack", cuts.vest[f]);
    for (const y of f ? [390,487] : [376,475]) {
      const x = f ? 232 : 239;
      for (const d of [-1,1]) {
        ctx.lineWidth = 6;
        ctx.strokeStyle = "#1c202b";
        ctx.beginPath();
        ctx.moveTo(x,y-10*d);
        ctx.lineTo(x+81, y+10*d);
        ctx.stroke();
        ctx.strokeStyle = "#aaa497";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }
  if (carrier === "pack") {
    ctx.save();
    ctx.globalCompositeOperation = "destination-over";
    const capacity = worn.bag.capacityMl;
    // Keep the bottom fixed to the shoulders as the pack grows.
    ctx.translate(0,335);
    ctx.scale(1,capacity === 50000 ? 1.15 : capacity === 20000 ? .82 : 1);
    ctx.translate(0,-335);
    draw("pack", f
      ? "M70 192H440V341L397 323L333 299L210 289L128 325L77 342Z"
      : "M80 171H460V331L406 302L342 272L196 269L85 325Z");
    ctx.restore();
    draw("pack", cuts.pack[f]);
  }
  if (carrier === "belt" || carrier === "pack") draw("pack", cuts.belt[f]);
  if (worn.harness) {
    draw("alpine", cuts.harness[f]);
    const accent = { "baudrier-club":"#38b9c9", "baudrier-leger":"#a5e24a" }[worn.harness.id];
    if (accent) {
      ctx.save();
      ctx.clip(new Path2D(cuts.harness[f]));
      ctx.globalAlpha = .65;
      ctx.globalCompositeOperation = "color";
      ctx.fillStyle = accent;
      ctx.fill(new Path2D(f
        ? "M166 644L369 649L356 792L421 819L418 860L154 884L111 849L106 813L174 789Z"
        : "M178 643L372 649L350 795L427 822L425 865L168 887L106 850L104 807L178 790Z"));
      ctx.restore();
    }
  }
  if (worn.helmet) draw("alpine", f
    ? "M156 110L142 0H350L373 155L317 165L310 201L257 246L206 230L257 216L296 181L289 112Q234 62 156 110Z"
    : "M147 0H373L360 174L305 180L247 237L210 229L273 203L293 174L282 104Q190 58 167 119Z");
  if (worn.watch) {
    const x = f ? 433 : 448, y = f ? 739 : 732;
    const wrist = o.shell ? (f ? 750 : 740) : y;
    draw("vest", null, [x,y,60,41], [x-(o.shell && !f ? 3 : 0),wrist,60,41]);
  }
  const belt = carrier === "belt";
  if (worn.gps) draw("tools", null, [60,0,94,191],
    [carrier && !belt ? (f ? 326 : 342) : 325, carrier && !belt ? 455 : 623, 57, 110]);
}

// Dye the pack on its own surface. Straps and the shell underneath can
// both be red, so tinting a flattened image would recolour the jacket.
function packFabric(image, offset, carrier, id) {
  const vest = carrier === "vest";
  const panel = document.createElement("canvas");
  panel.width = width;
  panel.height = 682;
  const ctx = panel.getContext("2d", { willReadFrequently:true });
  ctx.drawImage(image,offset,0,width,panel.height,0,0,width,panel.height);
  const pixels = ctx.getImageData(0,0,width,panel.height);
  const data = pixels.data;
  const color = gearColors(id).color;
  const rgb = [1,3,5].map(i => parseInt(color.slice(i,i+2),16));
  for (let i=0; i<data.length; i+=4) {
    const r=data[i], g=data[i+1], b=data[i+2];
    if (!data[i+3]) continue;
    const chroma = vest ? b-Math.max(g,r) : r-Math.max(g,b);
    const mix = Math.max(0, Math.min(1, (chroma-5)/(vest ? 15 : 30)));
    if (!mix) continue;
    const light = vest ? b/94 : r/190;
    for (let c=0; c<3; c++) data[i+c] += mix*(rgb[c]*light-data[i+c]);
  }
  ctx.putImageData(pixels,0,0);
  return panel;
}

// A change of slot or side uses the same sheets. Share decoding while
// the inventory is active and release the references between visits.
const sheetCache = new Map();
let expiry;
function loadSheet(sheet) {
  if (!sheetCache.has(sheet)) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = assetUrl("assets/runner-" + sheet + ".webp");
    const ready = img.decode().then(() => img).catch(error => {
      if (sheetCache.get(sheet) === ready) sheetCache.delete(sheet);
      throw error;
    });
    sheetCache.set(sheet,ready);
  }
  return sheetCache.get(sheet);
}

export async function paintOutfit(canvas, avatar, items) {
  const o = portraitOutfit(avatar, items);
  clearTimeout(expiry);
  expiry = setTimeout(() => sheetCache.clear(), 15000);
  const images = new Map(await Promise.all(
    [...o.sheets].map(async sheet => [sheet, await loadSheet(sheet)])));
  if (!canvas.isConnected) return;
  const body = o.padding ? document.createElement("canvas") : canvas;
  body.width = width;
  body.height = height;
  const ctx = body.getContext("2d", { willReadFrequently:true });
  const offset = o.female ? width : 0;
  if (o.carrier) {
    const sheet = o.carrier === "vest" ? "vest" : "alpine";
    images.set("pack",packFabric(images.get(sheet), offset, o.carrier, o.worn.bag.id));
  }
  const draw = (sheet, path, source = [0,0,width,images.get(sheet).height], target = source) => {
    const [x,y,w,h] = source;
    ctx.save();
    if (path) ctx.clip(new Path2D(path));
    const start = sheet === "tools" || sheet === "pack" ? 0 : offset;
    ctx.drawImage(images.get(sheet), start+x,y,w,h,...target);
    ctx.restore();
  };
  paintBody(ctx, o, draw, images);
  equipment(ctx, o, draw);
  const atlas = images.get("gear");
  accessories(ctx, atlas, o);
  if (o.padding) {
    canvas.width = width + 2 * o.padding;
    canvas.height = height;
    const composite = canvas.getContext("2d");
    composite.translate(o.padding,0);
    attachments(composite, atlas, o);
    composite.drawImage(body,0,0);
    carried(composite, body, atlas, o);
  }
  canvas.dataset.painted = "true";
}
