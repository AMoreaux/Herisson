// Fixed camera. Paint opaque geometry back to front once, then animate only
// the hearth. The keeper, equipment and guests share the shop's 3D meshes.
import { previewMesh } from "./adventure-avatar.js";
import { renderMesh } from "./gear-render.js";
import { product } from "./race-catalog.js";

export function portrait(canvas, look) {
  canvas.width = 88;
  canvas.height = 144;
  const [female, skin, hair, style, beard, shorts, cap] = look.style;
  const kinds = ["top", "shoes", "lamp", "bag", "bottle", "bottle", "food", "food", "crampons",
    "poles", "axe", "crampons", "poles", "axe"];
  const items = [];
  look.models.forEach((id, i) => {
    if (!id) return;
    const spec = product(id);
    let kind = kinds[i];
    if (i === 0 && spec?.vetement?.impermeable) kind = "jacket";
    if (kind === "food" && spec?.hydratation?.volume_ml) kind = "bottle";
    const slot = i >= 11 ? "strap" : i === 4 || i === 5 ? "pocket" : i === 6 || i === 7 ? "hand" : "worn";
    items.push({ id, kind, slot });
  });
  if (look.shorts) items.push({ id: look.shorts, kind: "shorts", slot: "worn" });
  if (look.harness) items.push({ kind: "harness", slot: "worn" });
  renderMesh(canvas, previewMesh({ female, skin, hair, style, beard, shorts, cap }, items), -0.5, 0.06);
}

const fabrics = {
  "refuge:way/220270171": "#285950",
  "refuge:way/390374444": "#a64c27",
  "refuge:way/1190012180": "#316180",
  "refuge:way/326817179": "#823b36",
  "refuge:way/63820853": "#3e676c",
  "refuge:node/11190742937": "#ac3924",
};

export function drawRoom(canvas, room, light, weather) {
  const c = canvas.getContext("2d");
  const accent = fabrics[room] || "#285950";
  const night = light === "night", dusk = light === "dusk";
  const snow = /neige/i.test(weather), rain = /pluie|averse|orage/i.test(weather);
  const wood = "#8c4c2b", beam = "#512b20", dark = "#321d1b", cream = "#ffe4ab";
  let seed = Number(room.split("/").pop()) || 1;
  const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  function poly(color, ...points) {
    c.fillStyle = color;
    c.beginPath();
    for (const [x,y] of points) c.lineTo(x,y);
    c.closePath();
    c.fill();
  }
  function rect(color,x,y,w,h) {
    c.fillStyle = color;
    c.fillRect(x,y,w,h);
  }
  function halo(x,y,r,color) {
    const g = c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);
    g.addColorStop(1,color.slice(0,7) + "00");
    rect(g,x-r,y-r,2*r,2*r);
  }
  function project(x,y,z) {
    const k = 1600 / (1600 - z);
    return [640 + (x-640)*k, 290 + (y-290)*k];
  }
  function block(x,y,z,w,h,d,color) {
    const face = (a,b,shade) => {
      const corners = [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
      const at = (i,t) => project(...corners[i],t);
      const points = [at(a,z),at(b,z),at(b,z+d),at(a,z+d)];
      poly(color,...points);
      poly(shade,...points);
    };
    if (x > 640) face(0,3,"#28120755");
    if (x+w < 640) face(1,2,"#28120755");
    if (y > 290) face(0,1,"#ffcc7b66");
    if (y+h < 290) face(3,2,"#180d0a88");
    poly(color,project(x,y,z+d),project(x+w,y,z+d),project(x+w,y+h,z+d),project(x,y+h,z+d));
  }
  function mesh(x,y,w,h,items,avatar=null,yaw=0.4) {
    const surface = document.createElement("canvas");
    surface.width = 2*w;
    surface.height = 2*h;
    renderMesh(surface, previewMesh(avatar,items),yaw,0.12);
    c.drawImage(surface,x,y,w,h);
  }
  function frame(x,y,w,h,color) {
    rect("#150e0b66",x-3,y-3,w+9,h+14);
    rect(beam,x-6,y-6,w+12,h+12);
    rect(color,x,y,w,h);
    block(x-12,y+h,0,w+24,7,12,wood);
  }
  function mug(x,y,color) {
    rect(beam,x+10,y+2,9,10);
    rect(color,x+11,y+4,6,6);
    rect(color,x,y,14,15);
    rect("#fff4d0",x-1,y,16,2);
    rect("#351c1955",x+10,y+2,4,13);
  }

  rect(dark,0,0,1280,720);
  for (let y=56;y<500;y+=22) {
    rect(["#915131","#8a492e","#985637","#86452c"][Math.floor(rand()*4)],0,y,1280,21);
    for(let i=0;i<28;i++) rect("#3b191525",rand()*1280,y+rand()*19,rand()*128,2);
  }
  for(let i=0;i<24;i++) {
    const x=i*56-32;
    poly(i%3 ? "#673820" : "#6f4027",project(x,490,0),project(x+55,490,0),project(x+55,490,900),project(x,490,900));
    block(x,100,0,55,2,900,i%3 ? "#582d1e" : "#643526");
  }
  for(const z of [0,270,480,645]) block(-15,94,z,1310,24,32,beam);
  for(const x of [10,177,433,664,835,1101,1251]) {
    block(x,96,0,23,403,28,beam);
    block(x,94,0,23,27,845,wood);
  }
  rect("#26151960",0,121,1280,18);
  // Panoramic window overlooking successive ridges.
  const sky = c.createLinearGradient(0,168,0,362);
  sky.addColorStop(0,night ? "#101c39" : dusk ? "#67669a" : snow || rain ? "#7993ab" : "#569ec6");
  sky.addColorStop(1,night ? "#486184" : dusk ? "#ffb06a" : "#e7f2ef");
  frame(692,163,138,196,sky);
  c.save();
  c.beginPath(); c.rect(692,163,138,196); c.clip();
  if (night) {
    for(let i=0;i<30;i++) rect(cream,692+rand()*138,164+rand()*80,1.8,1.8);
    c.fillStyle = cream; c.beginPath(); c.arc(785,207,14,0,Math.PI*2); c.fill();
  }
  for(const [x,y] of [[704,259],[799,246],[746,224]]) {
    poly("#54677a",[x-80,y+105],[x,y],[x+78,y+100]);
    poly("#344052",[x-80,y+105],[x,y],[x-10,y+64]);
    poly(night ? "#90a3b8" : "#fff3e0",[x-35,y+46],[x,y],[x+38,y+49],[x+3,y+29],[x-2,y+41],[x-10,y+29]);
  }
  for(let i=0;i<24;i++) {
    const x=690+i*7, y=302+rand()*37;
    poly("#15383f",[x-16,365],[x,y],[x+16,365]);
  }
  if(snow || rain) for(let i=0;i<90;i++) rect("#f4fcffaf",692+rand()*138,163+rand()*196,snow?3:1,snow?3:11);
  c.restore();
  rect(beam,757,163,7,196); rect(beam,692,268,138,7);
  halo(762,271,180,night ? "#4367b530" : "#ffe7b34d");

  // Entrance, map and expedition notices.
  frame(1137,176,108,314,accent);
  for(let x=1141;x<1245;x+=17) rect("#121c2177",x,176,2,314);
  rect(beam,1154,202,73,93); rect(sky,1160,208,61,81);
  rect(beam,1188,208,5,81); rect(beam,1160,248,61,5);
  block(1146,376,0,17,6,8,"#ffc468");
  frame(865,201,101,110,"#a36b3a");
  for(let i=0;i<6;i++) {
    const x=872+(i%3)*29,y=208+Math.floor(i/3)*45+rand()*10;
    rect(i===1 ? "#91b8bd" : cream,x,y,24,34);
    rect("#bb4625",x+10,y,4,4);
    for(let j=0;j<4;j++) rect("#ab8864",x+3,y+7+j*5,10+rand()*9,2);
  }
  frame(988,198,103,127,"#e1cf9e");
  for(let i=0;i<28;i++) {
    const x=998+rand()*81,y=204+rand()*96;
    poly("#789376",[x-9,y+13],[x,y],[x+10,y+13]);
  }
  c.strokeStyle="#c44524"; c.lineWidth=3; c.setLineDash([6,3]);
  c.beginPath(); c.moveTo(1001,306); c.bezierCurveTo(1083,283,969,263,1076,214); c.stroke(); c.setLineDash([]);
  block(871,375,0,207,11,14,beam);
  for(const [i,kind] of ["rope","axe","poles","crampons"].entries())
    mesh(864+i*53,376,59,101,[{kind,id:kind}],null,-0.23);

  // Bunks, ladder and wool blankets.
  for(const y of [277,408]) {
    block(57,y,0,118,22,78,cream);
    block(57,y-4,0,85,27,80,accent);
    block(57,y+23,0,118,17,85,wood);
    block(138,y-15,0,31,16,58,"#fff2cd");
  }
  for(const x of [57,139,170]) block(x,202,80,9,295,8,beam);
  for(let y=284;y<486;y+=32) block(139,y,83,36,6,8,wood);

  // Service counter and keeper.
  for (const y of [200,264,328]) {
    for (let i=0;i<7;i++) {
      const x=213+i*19, h=18+Math.floor(rand()*18);
      const color=[accent,cream,"#d27035","#779698"][i%4];
      block(x,y-h,0,12,h,6,color); rect("#472429",x-1,y-h,14,5);
      rect(cream,x,y-h/2,10,5);
    }
    block(209,y,0,132,9,18,beam);
  }
  mesh(318,231,124,224,[{id:"keeper",kind:"jacket",slot:"worn"}],
    {skin:2,hair:0,style:1,beard:true,shorts:1},-0.18);
  block(230,381,12,217,112,92,wood);
  for(let x=231;x<440;x+=18) block(x,385,104,16,107,2,"#733c22");
  block(220,362,0,235,19,126,"#a05a32");
  for(let i=0;i<3;i++) mug(212+i*25,351,i===1 ? accent : cream);
  mesh(269,314,42,59,[{id:"kettle",kind:"bottle"}]);
  halo(320,262,170,"#ffad353b");

  // Stone chimney with an inset firebox and stacked logs.
  rect("#55423a",466,109,186,387);
  for(let row=0;row<14;row++) {
    const w=row%2 ? 46 : 62;
    for(let x=466;x<650;x+=w)
      block(x+1,110+row*27,0,w-2,25,9,["#907462","#806453","#725a4e","#9f8875"][Math.floor(rand()*4)]);
  }
  block(451,294,0,216,21,32,beam);
  rect("#301817",490,339,139,149); rect("#160f12",500,349,119,129);
  block(456,483,0,205,19,91,"#79614d");
  for(let i=0;i<6;i++) block(508+i*16,458-i%2*8,0,20,19,6,"#733920");
  halo(561,448,235,"#ff832583");
  mesh(492,159,134,126,[{kind:"rope",id:"alpine"}]);

  // A woven rug, fireside bench and equipment table.
  for(const [z,d,color] of [[198,440,accent],[225,380,"#dd9b62"],[234,362,accent]]) {
    poly(color,project(398,490,z),project(882,490,z),project(882,490,z+d),project(398,490,z+d));
  }
  function shadow(x,y,w,h) {
    c.save();
    c.translate(x,y);
    c.scale(w,h);
    halo(0,0,1,"#170b0ad4");
    c.restore();
  }
  shadow(878,592,262,68);
  shadow(461,573,183,45);
  shadow(295,525,206,23);
  function table(x,y,z,w,d) {
    for(const a of [x+8,x+w-21]) for(const b of [z,z+d-18]) block(a,y,b,14,492-y,14,beam);
    block(x,y,z,w,15,d,"#854427");
    for(let i=0;i<5;i++) block(x,y-4,z+i*d/5,w,5,d/5-2,i%2 ? "#aa6135" : "#9a522a");
  }
  table(407,439,372,181,86);
  table(685,403,390,242,151);
  shadow(761,456,92,16);
  mesh(681,360,87,91,[{kind:"bag",id:"pack"}]);
  mesh(735,394,100,76,[{kind:"shoes",id:"salomon-speedcross-6"}]);
  mug(925,431,cream);
  table(706,450,620,194,61);
  for(const x of [294,925]) {
    rect(dark,x-2,0,4,105);
    halo(x,126,126,"#ffc66087");
    poly(accent,[x-39,130],[x-12,96],[x+12,96],[x+39,130]);
    rect("#ffdb84",x-32,130,64,6); rect("#fff3c6",x-13,135,26,6);
  }
  if (night || dusk) rect(night ? "#120c2550" : "#962c161f",0,0,1280,720);
  const edge=c.createRadialGradient(625,342,210,625,342,756);
  edge.addColorStop(0,"#1d0c0b00"); edge.addColorStop(1,"#19090caa");
  rect(edge,0,0,1280,720);

  const still = c.getImageData(420,285,282,285);
  function fire() {
    c.putImageData(still,420,285);
    halo(560,428,118+rand()*17,"#ff69009b");
    for(let i=0;i<9;i++) {
      const x=518+i*10,h=22+rand()*57;
      poly("#ff7320",[x-8,460],[x+rand()*22-11,451-h],[x+12,460]);
      poly("#ffdc56",[x-6,461],[x+3,458-h*.68],[x+11,461]);
    }
    halo(559,451,48,"#ffef87e6");
  }
  fire();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const timer=setInterval(() => { if (!document.hidden) fire(); },155);
    return () => clearInterval(timer);
  }
}
