// Accessory layers in 512 × 1536 body coordinates. Anatomical left is
// screen right. Allow room outside this frame for an axe or pole tips.
import { handQuantity } from "./adventure-drag.js";
import { gearColors } from "./gear-models.js";
import { sprites } from "./runner-sprites.js";

const twoHands = item => ["poles", "rope"].includes(item.kind) || handQuantity(item) === 2;
const sideOf = item => item.side || (item.kind === "axe" ? "right" : "left");

export function grips(items) {
  const held = items.filter(i => i.slot === "hand" && i.qty > 0);
  const hands = {};
  for (const item of held) {
    // Older saves can have a rope and a separate tool. In that case
    // show the coil in one hand only, as in the pack's grip assignment.
    if (twoHands(item) && (item.kind !== "rope" || held.length === 1))
      return { left:item, right:item };
    const side = sideOf(item);
    const other = side === "left" ? "right" : "left";
    if (hands[side] && !item.side) hands[other] = item;
    else {
      if (hands[side]) hands[other] = hands[side];
      hands[side] = item;
    }
  }
  return hands;
}

// An isolated trial may expose a layer beneath the jacket. It must not
// change any saved location or displace gear on another attachment point.
export function fittingLayers(items, trial) {
  let slot = trial.slots?.includes("hose") ? "hose" : trial.slot;
  const bag = items.find(i => i.kind === "bag" && i.qty && i.slot === "worn");
  if (["pocket","flaskright"].includes(slot) && !bag) slot = "hand";
  const item = { ...trial, slot, qty:1, portions:undefined };
  const hidden = item.kind === "top" ? ["middle","jacket"] : item.kind === "middle" ? ["jacket"] : [];
  const retained = items.filter(i => {
    if (item.kind === "bag" && i.slot === "strap" && item.straps && !item.straps.includes(i.kind)) return false;
    if (item.kind === "bag" && item.id === "ceinture-trail-2" && ["flaskright","hose"].includes(i.slot)) return false;
    if (item.id === i.id || (i.slot === "worn" && hidden.includes(i.kind))) return false;
    if (i.slot !== slot) return true;
    if (slot === "worn" || slot === "strap") return i.kind !== item.kind;
    if (slot === "hand") return !twoHands(item) && !twoHands(i) && sideOf(i) !== sideOf(item);
    return false;
  });
  return [...retained, item];
}

function decal(ctx, atlas, id, x, y, w, h, angle = 0, flip = false) {
  const rect = sprites[id];
  if (!rect) return;
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  if (flip) ctx.scale(-1,1);
  ctx.shadowColor = "#120c1166";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 4;
  ctx.drawImage(atlas, ...rect, -w/2,-h/2,w,h);
  ctx.restore();
}

function line(ctx, path, color, size) {
  ctx.strokeStyle = color;
  ctx.lineWidth = size;
  ctx.stroke(path);
}

// Tension straps with a small metal keeper. These are behind the torso
// along with their cargo, so the shoulders naturally obscure the mounts.
function tie(ctx, x, y, length, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = "#101421";
  ctx.fillRect(0,-8,length,16);
  ctx.fillStyle = "#505968";
  ctx.fillRect(0,-6,length,3);
  ctx.strokeStyle = "#a3afb4";
  ctx.lineWidth = 3;
  ctx.strokeRect(10,-9,14,18);
  ctx.restore();
}

export function attachments(ctx, atlas, { female, straps }) {
  const dy = female ? 18 : 0;
  ctx.save();
  ctx.translate(0,dy);
  if (sprites[straps.axe?.id]) {
    const { id } = straps.axe;
    const [, , w,h] = sprites[id];
    const length = 300 + 2.4 * Number(id.match(/\d+/)[0]);
    const bent = id.startsWith("petzl");
    const x = bent ? 46 : 79;
    decal(ctx, atlas, id, x, 88+length/2, length*w/h, length, -.19);
    tie(ctx,bent ? 60 : 54,221,115,.18);
    if (!bent) tie(ctx,68,295,115,.05);
  }
  if (sprites[straps.poles?.id]) {
    const x = female ? 454 : 478;
    const id = straps.poles.id;
    const [, , w,h] = sprites[id];
    const length = 308 + Number(id.slice(-3)) * .45;
    // Both halves of the folded pair are bound to the same side rail.
    decal(ctx,atlas,id,x,303,length*w/h*.56,length,.23);
    tie(ctx,x-93,233,165,.23);
    tie(ctx,x-93,382,126,.23);
  }
  if (straps.crampons) {
    const x = female ? 35 : 22;
    decal(ctx,atlas,straps.crampons.id,x,423,136,188,-.16);
    tie(ctx,x-60,395,192,-.12);
    tie(ctx,x-43,470,153,-.18);
  }
  ctx.restore();
}

export function accessories(ctx, atlas, o) {
  const { female:f, worn, carrier, bottles, hose } = o;
  const belt = carrier === "belt";
  if (sprites[worn.lamp?.id]) {
    const x = f ? 202 : 212, y = worn.helmet ? 55 : f ? 81 : 75;
    const [sx,sy,w,h] = sprites[worn.lamp.id];
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-.16);
    const band = new Path2D(worn.helmet ? "M-12 -3Q57 -9 145 65" : "M-12 -3Q57 -9 122 42");
    line(ctx,band,"#102033",14);
    line(ctx,band,"#e8e4df77",2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#182532";
    ctx.strokeRect(worn.helmet ? 118 : 97,worn.helmet ? 38 : 20,10,19);
    ctx.beginPath();
    ctx.roundRect(-26,-15,54,33,8);
    ctx.clip();
    // Take the lens and its housing from the front of the headband.
    ctx.drawImage(atlas,sx+w*.64,sy,w*.36,h,-28,-17,56,36);
    ctx.restore();
  }
  if (hose) {
    const x = f ? 164 : 157, y = f ? 301 : 277;
    const tube = new Path2D(`M${x+3} ${y+19}C${x+8} ${y-58} ${x+80} ${y+20} 226 413Q217 455 198 468`);
    const color = { "hydrapak-contour-2l":"#79d4eb", "forclaz-mt500-2l":"#4396bb", "forclaz-mt500-3l":"#40759c" }[hose.id];
    line(ctx,tube,"#131e29",13);
    line(ctx,tube,color,9);
    line(ctx,tube,"#dff6ff94",3);
    const valve = new Path2D("M204 463l-17 16");
    line(ctx,valve,"#1b2430",20);
    line(ctx,valve,gearColors(hose.id).accent,11);
  }
  for (const [k,bottle] of bottles.entries()) {
    if (!bottle) continue;
    const small = bottle.capacityMl === 250 || bottle.id === "salomon-soft-flask-250-28";
    const x = k ? (f ? 200 : 188) : (f ? 345 : 365);
    const y = belt ? 581 : (carrier === "pack" ? 344 : 357) + (f ? 14 : 0);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(k ? .09 : -.09);
    // The flask is tucked into the elastic pocket, with its top exposed.
    decal(ctx,atlas,bottle.id,0,small ? 10 : 0,small ? 43 : 51,small ? 95 : 132);
    const pocket = new Path2D("M-31 16Q0 24 31 16L26 67Q0 73 -26 65Z");
    ctx.fillStyle = "#0e1c32b3";
    ctx.fill(pocket);
    line(ctx,pocket,"#1c2633",3);
    line(ctx,new Path2D("M-31 17Q0 25 31 17"),"#718294",3);
    ctx.restore();
  }
  if (worn.chart) decal(ctx,atlas,worn.chart.id,190,636,104,86,-.09);
  if (worn.binoculars) {
    const y = f ? 317 : 294;
    line(ctx,new Path2D(`M196 ${y}L235 500H310L339 ${y}`),"#182634",9);
    const size = 94 + Number(worn.binoculars.id.split("-")[1])*3;
    decal(ctx,atlas,worn.binoculars.id,268,497,size,size*.78);
  }
}

function gripPoint(o, left) {
  if (o.female) return left ? [452,859] : [82,860];
  return left ? [455,852] : [83,852];
}

function tool(ctx, atlas, item, left, x, y) {
  const { id, kind } = item;
  if (!sprites[id]) return;
  const sign = left ? 1 : -1;
  if (kind === "poles") {
    const extended = id + "/extended";
    const [, , w,h] = sprites[extended];
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(sign,1);
    const loop = new Path2D("M-9 -44Q44 -41 47 -64Q58 13 9 23");
    line(ctx,loop,"#11192a",11);
    line(ctx,loop,"#677184",3);
    ctx.restore();
    const length = Number(id.slice(-3));
    const angle = -sign * (.15 + (length-110)*.004);
    const height = 685 + (length-110)*1.5;
    const offset = height*.42;
    decal(ctx,atlas,extended,x-offset*Math.sin(angle),y+offset*Math.cos(angle),height*w/h,height,angle);
  } else if (kind === "axe") {
    const [, , w,h] = sprites[id];
    const length = Number(id.match(/\d+/)[0])*7.25;
    const angle = -sign*.14;
    const offset = length*.405;
    decal(ctx,atlas,id,x+sign*length*.045-offset*Math.sin(angle),y+offset*Math.cos(angle),
      length*w/h,length,angle,left);
  } else if (kind === "rope") {
    decal(ctx,atlas,id,x+sign*33,y+109,161,256,-sign*.17);
  } else {
    const [, , w,h] = sprites[id];
    const length = kind === "bottle" ? (item.capacityMl>500 ? 204 : 167)
      : kind === "food" ? 112 : id === "trousse" ? 132 : 93;
    const scale = length/Math.max(w,h);
    decal(ctx,atlas,id,x+sign*8,y+length*.28,w*scale,h*scale,-sign*.18);
  }
}

export function carried(ctx, body, atlas, o) {
  const { left, right } = o.hands;
  const coil = left && left === right && left.kind === "rope";
  if (coil && sprites[left.id]) {
    const [x,y] = gripPoint(o,false), [u,v] = gripPoint(o,true);
    const curve = new Path2D(`M${x-16} ${y+119}L${x} ${y-15}C${x+12} ${y+207} ${u-40} ${v+220} ${u} ${v+5}L${u+9} ${v+15}`);
    const cord = { "corde-30":"#789540", "corde-legere":"#469bd4", "corde-club":"#7957aa" };
    line(ctx,curve,"#131927",15);
    line(ctx,curve,cord[left.id],11);
    ctx.save();
    ctx.setLineDash([6,12]);
    line(ctx,curve,"#ffd68a88",3);
    ctx.restore();
  }
  for (const side of ["left","right"]) {
    const item = o.hands[side];
    if (!item) continue;
    const left = side === "left";
    const [x,y] = gripPoint(o,left);
    if (!coil || left) tool(ctx,atlas,item,left,x,y);
    // Wrap the original painted fingers over the grip, leaving the
    // object in front of the thumb. Keep the sleeve and legs untouched.
    ctx.save();
    ctx.translate(x,y);
    if (left) ctx.scale(-1,1);
    ctx.clip(new Path2D("M-54 -54H-7Q-2 -41 -5 -21L-7 -6Q-3 14 16 28L22 38L17 53H-55Z"));
    if (left) ctx.scale(-1,1);
    ctx.translate(-x,-y);
    ctx.drawImage(body,0,0);
    ctx.restore();
  }
}
