// A local, illustrated route profile. Paths are quadratic arcs in screen
// coordinates so the rope team follows the same line as the selected track.
const TAU = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
const arc = (a, c, b, t) => blend(blend(a, c, t), blend(c, b, t), t);

function paint(ctx, fill, ...points) {
  ctx.beginPath();
  for (const p of points) ctx.lineTo(...p);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
function circle(ctx, [x, y], r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}
function landscape(c, sky, elapsed, aspect) {
  // Draw in a 1000 x 800 design space. The tracks and hikers use CSS pixels.
  let seed = 12047;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const sunX = 217 + elapsed * .72;
  const sunY = 257 - elapsed * .7;
  const colors = c.createLinearGradient(0, 0, 0, 560);
  colors.addColorStop(0, "#3679a6");
  colors.addColorStop(.38, "#a2d8e6");
  colors.addColorStop(.59, "#ffdbab");
  colors.addColorStop(1, "#f5eecc");
  c.fillStyle = colors;
  c.fillRect(0, -800, 1000, 1600);
  c.fillStyle = "#133444";
  c.fillRect(0, 800, 1000, 800);
  const glow = c.createRadialGradient(sunX, sunY, 20, sunX, sunY, 205);
  glow.addColorStop(0, "#fff6b8eb");
  glow.addColorStop(1, "#ffcf8600");
  c.fillStyle = glow;
  c.fillRect(0, 0, 1000, 560);
  c.beginPath();
  c.ellipse(sunX, sunY, 35 / aspect, 35, 0, 0, TAU);
  c.fillStyle = "#fffde6";
  c.fill();
  // Feathery strata of high cloud.
  for (let i = 0; i < 32; ++i) {
    const x = rand()*1200-200, y = 52+rand()*258, w = 66+rand()*280;
    paint(c, "#fff8db40", [x,y], [x+w*.43,y-10*rand()], [x+w,y-4], [x+w*.67,y+rand()*6]);
  }
  for (let layer = 0; layer < 3; layer++) {
    const light = ["#ffedde", "#ffe4c7", "#98b6cc"][layer];
    const dark = ["#a6b0bd", "#748dab", "#44698e"][layer];
    const foot = 450 + layer * 132;
    for (let x = -120; x < 1240; x += 38 + rand()*112) {
      const y = foot-113-rand()*115;
      const tip = [x, y], left = [x-160,foot], right = [x+164,foot];
      const shadow = [x-80+rand()*72,foot];
      const crag = [x-40,y+61];
      paint(c, light, left, crag, [x-23,y+48], tip, shadow);
      paint(c, dark, tip, [x+36,y+54], [x+47,y+58], right, shadow, [x-6,y+43]);
      paint(c, "#6a849854", crag, [x-52,y+142], left);
    }
    const fog = c.createLinearGradient(0, foot-185, 0, foot);
    fog.addColorStop(0, "#e1ecf000");
    fog.addColorStop(1, "#dce9ec");
    c.fillStyle = fog;
    c.fillRect(0, foot-185, 1000, Math.min(195,800-foot+185));
  }

  // A folded ridge, cut by two rock ribs and the shadowed glacier.
  const summit = [613, 125];
  const ridge = [[-20,550],[103,443],[154,387],[182,401],[227,333],[252,354],[325,285],
    [372,302],[409,247],[441,256],[520,193],[541,197],summit,[662,202],[690,219],
    [719,270],[753,250],[808,329],[834,323],[895,413],[1020,500]];
  paint(c, "#e7f2ef", ...ridge, [1020,820], [-20,820]);
  for (let i = 1; i < ridge.length; ++i) {
    const a = ridge[i-1], b = ridge[i];
    const foot = [a[0]-155+rand()*160, 660+rand()*180];
    const sun = i <= 12 && a[1] > b[1];
    const bend = blend(a,foot,.33);
    bend[0] += 78*rand()-39;
    paint(c, sun?"#fff0d4":"#8caccb", a,b,foot,bend);
    paint(c, sun?"#dcebf0":"#6c8aae", a,bend,foot,[a[0]-131,foot[1]]);
    for (let j = 0; j < 11; j++) {
      const tip = blend(blend(a,b,rand()),foot,rand()*.84);
      const toe = [tip[0]-20+rand()*60, tip[1]+13+rand()*90];
      const size = 6+23*rand();
      const left = [tip[0]-size,tip[1]+size*1.1];
      paint(c, sun?"#eec7a3":"#6682a7", tip,left,toe);
      paint(c, sun?"#657894":"#3f5676", tip, [tip[0]+size*.72,tip[1]+size],toe);
    }
  }
  paint(c, "#c8e1eb", summit,[526,311],[652,413],[420,608],[253,784],[-20,800],[218,510],[326,433],[416,331]);
  paint(c, "#fff4db", summit,[498,290],[469,384],[396,406],[254,631],[162,704],[285,462],[411,330]);
  paint(c, "#e9f4f4", [514,245],[615,390],[472,461],[288,691],[326,523],[466,347]);
  paint(c, "#94bbd7", [526,311],[651,413],[584,460],[580,375]);
  paint(c, "#abcde3", [326,523],[580,356],[472,461],[288,691]);
  paint(c, "#4c6c8d", [733,320],[826,474],[1000,587],[1000,800],[246,800],[623,531],[673,517]);
  paint(c, "#7ca2bf", [733,320],[708,433],[805,550],[543,680],[337,800],[217,800],[613,510]);
  paint(c, "#a3c6d9", [733,320],[664,523],[630,455],[527,641],[460,656],[260,800],[109,800],[301,673],[450,580],[598,461]);
  for (let i = 0; i < 78; ++i) {
    const x=120+rand()*780, y=411+rand()*304;
    paint(c, i%3?"#4270983d":"#f2fbff82",[x,y],[x+42*rand(),y-16],[x+22,y-6]);
  }
  paint(c, "#4c6b81", [0,531],[110,649],[293,693],[573,640],[694,675],[960,563],[1000,521],[1000,800],[0,800]);
  paint(c, "#b4cdd5",[0,560],[119,670],[329,633],[581,640],[312,696],[101,742],[0,730]);
  paint(c, "#7ea9b4",[581,640],[432,744],[312,696]);
  paint(c, "#4d756f",[0,590],[149,712],[378,744],[526,800],[0,800]);
  paint(c, "#2c5060",[1000,593],[750,708],[517,734],[228,800],[1000,800]);
  for (let i=0; i<180; ++i) {
    const x=rand()*1000, y=784-Math.abs(x-462)*.29+rand()*78, h=18+rand()*74;
    paint(c, y < 688 ? "#21465a":"#133444", [x,y-h],[x-h*.15,y-h*.41],[x-h*.08,y-h*.43],
      [x-h*.26,y],[x+h*.24,y],[x+h*.1,y-h*.39],[x+h*.16,y-h*.31]);
  }
  if (sky !== "clear") {
    c.fillStyle = sky==="snow"?"#30547d59":"#24475e33";
    c.fillRect(0,-800,1000,2400);
    for(let i=0; i<390; i++) {
      const x=rand()*1000, y=rand()*800;
      if (sky==="snow") circle(c,[x,y],rand()*3,"#ffffffce");
      else paint(c,"#d4eef961", [x,y],[x+rand()*44,y-6],[x+6,y+.8]);
    }
  }
}

function party(c, x, y, scale, down) {
  c.save();
  c.translate(x,y);
  c.scale(down ? -scale : scale, scale);
  c.lineWidth=2;
  c.strokeStyle="#ee8424";
  c.beginPath();
  c.moveTo(-50, 1);
  c.quadraticCurveTo(-40, 8, -25, -5);
  c.quadraticCurveTo(-10, -1, 0, -13);
  c.stroke();
  for (let i=2;i>=0;i--) {
    c.save();
    c.translate(-25*i, 7*i);
    paint(c,"#173445",[-7,1],[-3,-13],[3,-12],[7,0],[4,0],[0,-6],[-4,1]);
    paint(c,"#163749",[-10,-10],[-8,-23],[-1,-23],[5,-15],[3,-9]);
    paint(c,["#fd632d","#ffc35f","#07b9c9"][i],[-5,-10],[-3,-22],[5,-22],[11,-16],[11,-13],[4,-16],[3,-10]);
    circle(c,[3,-25],4.7,"#142c3d");
    circle(c,[3,-27],4.4,i?"#fff6d9":"#ff8028");
    c.beginPath();
    c.strokeStyle="#123147";
    c.moveTo(11,-20);
    c.lineTo(13,-3);
    c.stroke();
    c.restore();
  }
  c.restore();
}

export function drawMountain(canvas, state, selected, sky, move = null) {
  const {clientWidth:w,clientHeight} = canvas;
  if (!w || !clientHeight) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(clientHeight*ratio)) {
    canvas.width = Math.round(w*ratio);
    canvas.height = Math.round(clientHeight*ratio);
  }
  const c=canvas.getContext("2d");
  // Keep the summit and refuge visible between the two HUD bars, even in
  // short landscape windows and with safe-area insets.
  const header = canvas.previousElementSibling;
  const top = header.offsetTop + header.offsetHeight;
  const bottom = canvas.nextElementSibling.offsetTop;
  const k=Math.min(1.35,Math.max(.56,clientHeight/655));
  const pad = Math.max(0, top + 39*k - clientHeight*.157);
  const extra = Math.max(0, clientHeight*.84 + 23*k - bottom);
  const h = Math.max(clientHeight*.4, clientHeight - (pad+extra)/.683);
  const dy = pad + (clientHeight-h)*.157;
  c.setTransform(ratio*w/1000,0,0,ratio*h/800,0,ratio*dy);
  landscape(c, sky, state.elapsed, .8*w/h);
  c.setTransform(ratio,0,0,ratio,0,ratio*dy);
  const targets=[];
  const points=[[.318,.84],[.404,.683],[.51,.577],[.435,.455],[.531,.32],[.613,.157]]
    .map(([x,y])=>[x*w,y*h]);
  const control = (i,side) => {
    const [x,y]=blend(points[i],points[i+1],.5);
    const spread = h<300 ? Math.min(w*.36,h*.67) : Math.min(w*.24,h*.32);
    return [x+(side?1:-1)*spread, y];
  };
  c.lineCap="round";
  function trace(i,side,fill,width,dash=[]) {
    c.beginPath();
    c.moveTo(...points[i]);
    c.quadraticCurveTo(...control(i,side), ...points[i+1]);
    c.lineWidth=width;
    c.strokeStyle=fill;
    c.setLineDash(dash);
    c.stroke();
    c.setLineDash([]);
  }
  for (let i=0;i<5;i++) {
    if (i<state.ascent.length) trace(i,state.ascent[i],"#194256c2",3);
    else {
      c.beginPath();
      c.moveTo(...points[i]);
      c.lineTo(...points[i+1]);
      c.lineWidth=2.6;
      c.strokeStyle="#142f47ad";
      c.setLineDash([2,6]);
      c.stroke();
      c.setLineDash([]);
    }
    const side=state.descent[state.ascent.length-i-1];
    if (side!==undefined) trace(i,side,"#ff922e",3);
  }
  const [x,y]=points[5];
  c.fillStyle="#1a3448";
  c.fillRect(x-1,y-39*k,2,39*k);
  paint(c,"#f85731",[x,y-39*k],[x+30*k,y-31*k],[x,y-23*k]);
  const [base,height]=points[0];
  c.save();
  c.translate(base-83*k,height+7*k);
  c.scale(k,k);
  c.fillStyle="#ead4a6"; c.fillRect(-15,-17,32,17);
  c.fillStyle="#39506a"; c.fillRect(-9,-12,6,12); c.fillRect(5,-11,6,6);
  paint(c,"#b44630",[-21,-16],[1,-31],[23,-16]);
  c.restore();
  for(const [i,p] of points.entries()) {
    circle(c,p,6*k,"#153047");
    circle(c,p,3.8*k,i<state.ascent.length?"#ffb355":"#ffffff");
  }
  if (state.status==="playing" && !move) {
    const section = state.station-Number(state.down);
    for (const side of [1-selected,selected]) {
      const chosen=side===selected, color=chosen?"#ffb74f":"#ebfaff";
      trace(section,side,"#10263dc9",chosen?7:5);
      trace(section,side,color,chosen?4:2,chosen?[]:[4,5]);
      const p=arc(points[section],control(section,side),points[section+1],.5);
      targets.push({x:p[0], y:p[1]+dy, side});
      const marker = Math.max(k,.83);
      circle(c,p,15*marker,"#10293e");
      circle(c,p,13*marker,color);
      c.fillStyle="#10293e";
      c.font="800 "+14*marker+"px system-ui";
      c.textBaseline="middle";
      c.textAlign="center";
      c.fillText(side?"B":"A",p[0],p[1]+.5);
    }
  }
  const p = move ? arc(points[move.from],control(Math.min(move.from,state.station),move.side),points[state.station],move.t)
    : points[state.station];
  circle(c,p,10*k,"#fff");
  circle(c,p,8*k,"#f48627");
  party(c,...p,k,state.down);
  return targets;
}
