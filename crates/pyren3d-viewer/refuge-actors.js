// Coordinates in metres as in tools/huts.py. Body parts use the wardrobe's
// local axes (side, up, forward), then move into the hut's Z-up space.
import { addGear, geometry, gearColors } from "./gear-models.js";
import { npcLook, previewMesh, roomLook, runnerHead } from "./adventure-avatar.js";
import { product } from "./race-catalog.js";

const { sin, cos, PI } = Math;
const sides = [-1, 1], ink = "#263849", linen = "#fbecd1", brass = "#edab45";
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const ease = (t, a, b) => {
  const x = Math.max(0, Math.min(1, (t-a)/(b-a)));
  return x*x*(3-2*x);
};

function frame([x,y,z], yaw = 0, lean = 0) {
  const c = cos(yaw), s = sin(yaw), u = cos(lean), v = sin(lean);
  return ([side,up,front]) => {
    const d = front*u + up*v;
    return [x+c*side+s*d, y-s*side+c*d, z+up*u-front*v];
  };
}

function append(faces, part, place) {
  for (const [a,b,c,color] of part) faces.push([place(a),place(b),place(c),color]);
}

// Solve each two-segment limb from its contacts. The bend hint keeps knees
// pointing forwards and elbows away from the torso even while seated.
function joint(a, b, hint, length) {
  const delta = b.map((v,i) => v-a[i]);
  const span = Math.max(.001, Math.hypot(...delta));
  const axis = delta.map(v => v/span);
  const projection = hint.reduce((n,v,i) => n + v*axis[i], 0);
  const bend = hint.map((v,i) => v - axis[i]*projection);
  const height = Math.sqrt(Math.max(0, length*length-span*span/4));
  const ratio = height/Math.max(.001, Math.hypot(...bend));
  return mix(a,b,.5).map((v,i) => v + ratio*bend[i]);
}

function hiker(look, { player=false, host=false } = {}) {
  const { avatar, tone, fabric, shirt, shoes:shoe, bag:pack, poles } = roomLook(look);
  const { female, cap } = avatar;
  function head(asleep) {
    const rig = !host && runnerHead(look, asleep);
    if (rig) return rig;
    const mesh = previewMesh({ ...avatar, cap:cap && !asleep })
      .filter(([a,b,c,col]) => !(asleep && col === "#192532") && [a,b,c].every(([x,y,z]) =>
        y >= 1.47 || (y >= 1.37 && z < -.06 && Math.abs(x) < .14)));
    const g = geometry(mesh);
    for (const side of sides) {
      const z = asleep ? 1.609 : 1.64;
      g.rod([.029*side,z,.109],[.058*side,z+.002,.094],.005,ink,5);
    }
    g.rod([-.021,1.551,.108],[.021,1.551,.108],.005,"#8a483b",5);
    return mesh;
  }
  const cloth = look.shorts ? gearColors(look.shorts).color : fabric;
  const jersey = shirt ? gearColors(shirt).color : tone;
  const torso = [], g = geometry(torso);
  g.body(0,.485,0,.068,.14,.069,tone);
  g.profile(0,0,0,[[-.03,.16,.1],[.12,.147,.102],[.38,.184,.122],[.47,female ? .185 : .207,.111],[.53,.1,.074],[.54,0,0]],jersey,12);
  g.body(0,-.085,0,.188,.18,.13,cloth);
  if (shirt || female) {
    if (!shirt) g.body(0,.31,0,.19,.162,.126,cloth);
    g.box(-.093,.393,.111,.028,.009,.006,linen);
  }
  g.profile(0,.5,0,[[0,.133,.095],[.063,.092,.078],[.071,.07,.07]],shirt ? brass : jersey,10);
  function bust(asleep) {
    const mesh = torso.slice();
    append(mesh,head(asleep),([x,y,z]) => [x,y-.91,z]);
    return mesh;
  }
  // The host has a bespoke apron, hat and waving hand fixed to this bust.
  if (host) return { torso:bust(false), tone, cloth, jersey };
  let awake, resting;
  const bag = [], b = geometry(bag);
  const belt = pack === "ceinture-trail-2" || product(pack)?.hydratation?.volume_ml === 2000;
  if (player && pack) {
    b.body(0,0,0,.173,.455,.12,ink);
    const fabric = gearColors(pack);
    b.body(0,.03,.046,.16,.39,.117,fabric.color);
    b.body(0,.062,.141,.129,.19,.052,fabric.accent);
    b.box(0,.2,.187,.085,.006,.003,linen);
    for (const side of sides) {
      b.body(side*.164,.08,.008,.042,.193,.084,"#356473");
      b.rod([side*.068,.406,0],[0,.49,0],.014,ink);
    }
  }
  const shoeMesh = [];
  if (player && shoe) {
    // Fit the pack's single shoe to the runner's ankle. The toes reach
    // 241 mm forward and the sole sits 104 mm below the joint.
    const boot = [];
    addGear(geometry(boot), { id:shoe, kind:"shoes", simpleLaces:true }, false);
    append(shoeMesh,boot,([x,y,z]) => [x*1.17,y*1.19-.091,z*1.13+.054]);
  }
  // Only the cap changes between the two meshes. Keep at most one rigged
  // body per person. The door, bench and crockery supply the same contacts
  // to the live skeleton and to the lightweight fallback.
  let model, sleeping, indices;
  function dispose() {
    model?.free();
    model = indices = undefined;
  }
  function dress(asleep) {
    if (model && sleeping !== asleep) dispose();
    if (!model) {
      model = globalThis.wasmBindings?.adventureRoomActor?.(JSON.stringify(look), asleep);
      indices = model?.indices();
      sleeping = asleep;
    }
    return model;
  }
  return { dress, dispose, tone, cloth, jersey, shoeMesh, bag, belt, poles:poles && gearColors(poles),
    get indices() { return indices; },
    get torso() { return awake ??= bust(false); },
    get resting() { return resting ??= bust(true); },
  };
}

const bootSpot = side => [-1.813+side*.079,-2.783,.118];

function drawHiker(faces, actor, { hip, yaw=0, lean=0, hands, feet, boots, lying=0, asleep=false,
  sip=0, bite=0, handles=[0,0] }) {
  // The runner's +X (left) maps to the room's negative lateral axis.
  // Never send the inventory or physiologic state to the room renderer.
  const vertices = actor.dress?.(asleep)?.frame(new Float32Array([
    ...hip, yaw, lean, lying, ...hands[0], ...hands[1], ...feet[0], ...feet[1],
    sip, bite, ...handles,
  ]));
  if (vertices) {
    actor.body = { vertices, indices: actor.indices };
    // These are independently moving props, not a second pair of feet.
    if (boots) sides.forEach((s,i) =>
      append(faces, actor.shoeMesh, frame(mix(feet[i],bootSpot(s),boots[i]),yaw)));
    return;
  }
  const g = geometry(faces), root = frame(hip,yaw), body = frame(hip,yaw,lean);
  append(faces,asleep ? actor.resting : actor.torso,body);
  sides.forEach((s,i) => {
    const shoulder = body([s*.19,.444,0]);
    const distance = Math.hypot(...hands[i].map((v,i) => v-shoulder[i]));
    const hand = mix(shoulder,hands[i],Math.min(1,.652/distance));
    const elbow = joint(shoulder,hand,[.44*s*cos(yaw)-sin(yaw),-.44*s*sin(yaw)-cos(yaw),-.8],.305);
    const cuff = mix(shoulder,elbow,.56);
    g.body(shoulder[0],shoulder[1]-.071,shoulder[2],.071,.142,.071,actor.jersey);
    g.rod(shoulder,cuff,.076,actor.jersey,9,.065);
    g.rod(cuff,elbow,.061,actor.tone,8,.048);
    g.rod(elbow,hand,.055,actor.tone,8,.036);
    g.body(elbow[0],elbow[1]-.049,elbow[2],.049,.098,.049,actor.tone);
    g.body(hand[0],hand[1]-.05,hand[2],.046,.10,.045,actor.tone);
    if (s < 0) g.rod(mix(elbow,hand,.69),mix(elbow,hand,.78),.049,ink);
    const thigh = root([s*.098,0,0]);
    const knee = joint(thigh,feet[i],[sin(yaw)*(1-lying),cos(yaw)*(1-lying),lying],.435);
    const hem = mix(thigh,knee,.55);
    g.rod(thigh,hem,.098,actor.cloth,10,.091);
    g.rod(hem,knee,.086,actor.tone,9,.063);
    g.rod(knee,feet[i],.069,actor.tone,9,.041);
    g.body(knee[0],knee[1]-.063,knee[2],.063,.126,.063,actor.tone);
    const foot = frame(feet[i],yaw,-lying*PI/2);
    const sock = [];
    geometry(sock).body(0,-.069,.048,.052,.11,.112,linen);
    append(faces,sock,foot);
    if (boots) append(faces, actor.shoeMesh, frame(mix(feet[i],bootSpot(s),boots[i]),yaw));
  });
}

function stow(faces, actor, hip, yaw, lean, poles, bag, side = 1) {
  const body = frame(hip,yaw,lean), g = geometry(faces);
  const handle = mix(body([side*.32,.19,.16]),[-1.28,-3.69,1.116],poles);
  if (actor.poles) {
    for (const side of sides) {
      g.model("pole", ([x,y,z]) => [handle[0]+x+side*.033,
        handle[1]+z-y*.18*poles,handle[2]+y*.92], actor.poles.color, actor.poles.accent);
    }
  }
  const position = mix(body([0,.045,-.208]),[-1.46,-3.25,.011],bag);
  position[0] += .2*sin(PI*bag);
  if (actor.bag.length) {
    const pose = frame(position,yaw+PI*(1-bag));
    append(faces,actor.bag,([x,y,z]) => pose(actor.belt ? [x,y*.3,z*.6] : [x,y,z]));
    if (bag < .12) {
      if (actor.belt) g.rod(body([0,.052,0]),body([0,.12,0]),.184,ink);
      else for (const side of sides)
        g.line([[.13*side,.426,-.16],[.125*side,.534,0],[.12*side,.378,.1],[.135*side,.09,.078]].map(body),.019,ink);
    }
  }
  return { handle, strap: [position[0],position[1],position[2]+(actor.belt ? .14 : .465)] };
}

function entrance(faces, actor, t, leaving) {
  const opening = ease(t,.12,1.31);
  const door = 1.49*opening*(1-ease(t,2.13,2.88));
  const progress = leaving ? ease(t,.99,2.55) : ease(t,.15,2.22);
  const stride = 4*PI*progress, step = sin(PI*progress);
  const y = leaving ? -3.247+.868*opening-2.27*progress : -4.27+1.94*progress;
  const hip = [-.21-.17*sin(PI*opening),y,.949+.016*step*Math.abs(sin(stride))];
  const yaw = leaving ? PI : 0;
  const grip = [.685-1.145*cos(door)-.049*sin(door),-3.84+1.145*sin(door)-.049*cos(door),1.04];
  const body = frame(hip,yaw), side = leaving ? -1 : 1;
  const { handle } = stow(faces,actor,hip,yaw,0,0,0,side);
  const hands = [mix(grip,body([-side*.22,-.11,.12]),ease(t,.51,.86)),
    actor.poles ? handle : body([side*.23,-.103,.14])];
  const handles = [t < .67 ? .017 : 0, actor.poles ? .025 : 0];
  drawHiker(faces,actor,{ hip,yaw,boots:[0,0],hands:leaving ? hands.reverse() : hands,
    handles: leaving ? handles.reverse() : handles,
    feet: sides.map(s => [hip[0]+side*.114*s,y+.17*s*step*sin(stride),
      (actor.shoeMesh.length ? .118 : .104)+.116*step*Math.max(0,s*cos(stride))]),
  });
  const a = [-5,-6,0], b = [5,-6,0], c = [5,-6,4], d = [-5,-6,4];
  faces.push([a,b,c,linen,4],[a,c,d,linen,4]);
  const g = geometry(faces);
  g.quad(a,b,[5,-4,0],[-5,-4,0],"#99937e");
  g.quad([-.67,-4.18,.023],[.67,-4.18,.023],[.67,-3.69,.023],[-.67,-3.69,.023],"#75634b");
  return { eye: [-1.34,-.67,1.38], target: [0,-3.24,.98], door };
}

function bench(faces, actor, t, nap) {
  const poles = ease(t,0,.78), bag = ease(t,.73,1.65), sit = ease(t,1.4,2.12);
  const bend = ease(t,1.98,2.66)-ease(t,3.54,4.24);
  const lean = .063+.34*sin(PI*bag)+1.08*bend+(nap ? .19 : 0);
  const sway = ease(t,.13,.69)-ease(t,1.68,2.1);
  const hip = [-2.08+.216*sway,-2.79-.266*sit-.113*sway,.938-.204*sit];
  const body = frame(hip,0,lean);
  const { handle, strap } = stow(faces,actor,hip,0,lean,poles,bag);
  const boots = sides.map((s,i) => ease(t,2.68+i*.52,3.06+i*.52));
  const feet = sides.map((s,i) => [hip[0]+s*.11,-2.79+.14*sit-.126*boots[i],
    .104+(actor.shoeMesh.length ? .014*(1-boots[i]) : 0)+.104*sin(PI*boots[i])]);
  const hands = sides.map((s,i) => {
    const rest = mix(body([.203*s,-.09,.122]),[hip[0]+s*.135,-2.692,.595],sit);
    if (i===1 && actor.poles && t<.79) return handle;
    if (i===1 && actor.bag.length && t<1.98)
      return mix(actor.poles ? handle : rest,strap,ease(t,.71,.99)-ease(t,1.66,1.98));
    const target = actor.shoeMesh.length ? mix([hip[0]+s*.11,-2.61,.177],bootSpot(s),boots[i]) : feet[i];
    return mix(rest,target,bend);
  });
  const holding = actor.poles && t < .79 || actor.bag.length && t >= .79 && t < 1.98;
  drawHiker(faces,actor,{ hip, lean, feet, hands, boots, asleep:nap, handles:[0,holding ? .023 : 0] });
  return { eye: [-.66,-1.15,1.28], target: [-1.96,-3.085,.92-.186*sit] };
}

const maia = () => hiker(npcLook([1,2,1,2,0,0,0],"arcteryx-beta-sl-jacket-homme"));
const seatedFeet = pose => sides.map(s => pose([s*.108,-.49,.352]));

function cup(faces, pose, mouth, yaw, lift) {
  const mug = [], g = geometry(mug);
  g.profile(0,0,0,[[0,0],[0,.058],[.135,.059],[.135,.052],[.01,.05],[.01,0]],[ink,"#37919a",linen,"#c3d7de",ink]);
  g.line([[.054,.116,0],[.093,.109,0],[.092,.047,0],[.057,.039,0]],.009,linen);
  const sip = [mouth[0]+sin(yaw)*.136,mouth[1]+cos(yaw)*.136,mouth[2]-.055];
  const vessel = frame(mix(pose([.062,.255,.434]),sip,lift),yaw,-.756*lift);
  append(faces,mug,vessel);
  return vessel([.092,.071,0]);
}

function table(faces, player, guest, kind, t) {
  const g = geometry(faces);
  const lift = ease(t,.28,1.34)-ease(t,2.07,3.02);
  for (const other of [false,true]) {
    const hip = [3.108,other ? -1.355 : .025,.587];
    const yaw = other ? 0 : PI, lean = .108+.044*sin(t*3+(other ? 1 : 0))+(other ? 0 : lift*.13);
    const pose = frame(hip,yaw), body = frame(hip,yaw,lean);
    const hand = pose([.158,.316,.366]);
    const mouth = body(!other && player.dress(false) ? [0,.682,.115] : [.008,.639,.14]);
    const gesture = .5+.5*sin(2.4*t);
    if (!other && kind === "meal") {
      const bowl = [];
      geometry(bowl).profile(0,0,0,[[0,.062],[.073,.115],[.081,.115],[.081,.104],[.071,.099],[.071,0]],
        [linen,"#287f83",linen,linen,"#f7a43a"]);
      append(faces,bowl,frame(pose([.01,.255,.431])));
      const spoon = mix(pose([.014,.343,.416]),mouth,lift);
      const grip = mix(hand,[spoon[0]-.102,spoon[1]-.114,spoon[2]-.028],lift);
      g.rod(spoon,grip,.009,"#c9dded");
      g.rod(spoon,mix(spoon,grip,.19),.024,"#f7a43a");
      hand.splice(0,3,...grip);
    } else if (!other && kind === "cup") {
      hand.splice(0,3,...cup(faces,pose,mouth,yaw,lift));
    } else hand[2] += .078+.15*gesture;
    const drink = !other && kind === "cup", eat = !other && kind === "meal";
    drawHiker(faces,other ? guest : player,{ hip,yaw,lean,
      sip:drink ? lift : 0, bite:eat ? lift : 0, handles:[0,drink ? .013 : eat ? .009 : 0],
      hands:[pose([-.169,.312,.385]),hand],
      feet:seatedFeet(pose) });
  }
  return { eye:[1.28,-.674,1.27], target:[3.125,-.664,1.049] };
}

function bunk(faces, actor, t) {
  const lying = ease(t,0,1.63);
  const hip = [2.77,-2.73-.619*ease(t,.54,1.61),.756+.028*lying];
  const yaw = -PI*.5*lying, lean = -PI*.5*lying;
  const body = frame(hip,yaw,lean);
  const feet = sides.map(s => mix([2.77+s*.107,-2.487,.105],[1.918,-3.35+s*.105,.765],lying));
  drawHiker(faces,actor,{ hip, yaw,lean,lying,feet,asleep:lying > .94,
    hands:sides.map(s => body(mix([s*.155,.209,.154],[s*.212,-.068,.002],lying))) });
  const pull = ease(t,1.13,2.08);
  if (pull) {
    const blanket = [];
    geometry(blanket).profile(0,0,0,[[0,0,0],[.018,.31,.238],[.111,.35,.304],[.302,.35,.216],
      [.645,.382,.20],[1.19,.347,.174],[1.249,.337,.165],[1.255,0,0]],
      ["#a94629","#a94629","#c65c39","#c65c39","#d97348",linen,linen],14);
    const pose = frame([1.819,-3.349,.757],PI/2,PI/2);
    append(faces,blanket,([x,y,z]) => pose([x,y*pull,z]));
  }
  return { eye:[2.98,-1.74,1.044], target:[2.96,-3.32,1.08-.147*lying] };
}

export function refugeActors(look) {
  const actor = hiker(look,{player:true});
  const guest = maia();
  const equipment = [];
  stow(equipment,actor,[-2.08,-3.056,.734],0,0,1,1);
  for (const side of sides) append(equipment,actor.shoeMesh,frame(bootSpot(side)));
  function shot(kind, time, width, height) {
    actor.body = guest.body = null;
    const faces = [];
    let view;
    if (kind === "arrival" || kind === "departure") {
      const leaving = kind === "departure";
      const t = leaving ? 4.4-time : time-2.88;
      view = t<0 ? entrance(faces,actor,leaving ? -t : time,leaving) : bench(faces,actor,t,false);
    } else if (kind === "sleep" || kind === "wake") {
      view = bunk(faces,actor,kind === "sleep" ? time : 2.16-time);
    } else if (kind === "nap") view = bench(faces,actor,5,true);
    else view = table(faces,actor,guest,kind,time);
    const { eye,target,door=0 } = view;
    const [dx,dy,dz] = target.map((v,i) => v-eye[i]);
    const yaw = Math.atan2(dx,dy), pitch = Math.atan2(dz,Math.hypot(dx,dy));
    const x = sin(yaw), y = cos(yaw), s = sin(pitch), c = cos(pitch);
    const camera = [y,-x,0, -x*s,-y*s,c, x*c,y*c,s];
    const bodies = [actor.body, guest.body].filter(Boolean);
    return { eye,camera,width,height,door,faces,bodies,focal: Math.min(width*.82,height*1.013) };
  }
  return { shot, equipment, dispose() { actor.dispose(); guest.dispose(); } };
}

function innkeeper() {
  const keeper = hiker({ style:[0,2,0,0,1,0,0], models:["keeper"] }, { host:true });
  const g = geometry(keeper.torso), apron = "#28615c", trim = "#d39a5a";
  g.line([[-.032,.653,.109],[-.016,.641,.115],[.016,.641,.115],[.032,.653,.109]],.005,"#a4513c");
  // Bib, leather shoulder straps and a folded cloth in the apron pocket.
  g.box(0,.154,.121,.137,.24,.009,apron);
  g.box(0,.144,.132,.093,.051,.003,"#1d4d4a");
  g.box(-.034,.168,.137,.038,.057,.003,linen);
  for (const s of sides) {
    g.line([[s*.11,.379,.135],[s*.121,.466,.102],[s*.108,.526,.043],[s*.106,.526,-.061]],.015,trim);
    g.rod([s*.11,.379,.14],[s*.11,.379,.151],.009,brass);
  }
  g.box(.045,.316,.134,.042,.016,.005,linen);
  g.box(.045,.316,.14,.026,.004,.002,ink);
  // Wool hat with a ribbed band.
  g.profile(0,.752,-.01,[[0,.121,.13],[.044,.123,.131],[.049,.115,.126],[.107,.091,.092],[.142,0,0]],
    ["#892f26",linen,"#b14629","#bb5032"],12);
  return keeper;
}

function welcome(keeper,t,glance) {
  const faces = [], hip = [-3.1,3.04,.94], yaw = PI-.07;
  const lift = ease(t,.18,.87)-ease(t,2.1,2.84);
  const turn = .24*sin((t-.97)*8.3)*lift;
  const lean = .045+.19*glance+.08*(ease(t,.25,.58)-ease(t,.58,1.08));
  const pose = frame(hip,yaw);
  const palm = pose([-.256-lift*.122+turn*.18,.157+.53*lift,.487-.299*lift]);
  drawHiker(faces,keeper,{ hip,yaw,lean, hands:[palm,pose([.235,.16,.51])],
    feet:sides.map(s => pose([s*.118,-.869,.04*s])) });
  // The wrist turns as the hand rises from the counter.
  const g = geometry(faces), hand = frame(palm,yaw,(1-lift)*PI/2);
  const finger = (x,h) => hand([x*cos(turn)+h*sin(turn),h*cos(turn)-x*sin(turn),0]);
  for (let i=0; i<4; i++) {
    const x = (i-1.5)*.021;
    g.rod(finger(x,.022),finger(x*1.28,[.092,.106,.114,.104][i]),.011,keeper.tone,6,.008);
  }
  g.rod(finger(.03,0),finger(.07,.052),.016,keeper.tone,6,.011);
  return faces;
}

function seated(faces, actor, x, yaw, lift) {
  const hip = [x,yaw ? .025 : -1.355,.587], pose = frame(hip,yaw);
  const lean = .11+(lift || 0)*.13;
  const mouth = actor.dress(false) ? [0,.682,.115] : [.008,.639,.14];
  const right = lift == null ? pose([.216,.304,.317])
    : cup(faces,pose,frame(hip,yaw,lean)(mouth),yaw,lift);
  drawHiker(faces,actor,{ hip,yaw,lean,hands:[pose([-.202,.313,.353]),right],
    sip:lift ?? 0, handles:[0,lift == null ? 0 : .013],
    feet:seatedFeet(pose) });
}

// Keep the ray picker and the renderer on the same interleaved vertices.
// Append the indexed bodies after the unindexed props, without expanding
// every triangle. One batch contains at most three seated visitors.
function batch(key) {
  return { key, revision:0, props:0, parts:[], vertices:new Int16Array(0), indices:new Uint16Array(0) };
}
function poseBatch(mesh, faces, bodies = []) {
  const props = faces.length*3;
  const count = bodies.reduce((n,b) => n + b.vertices.byteLength/10,props);
  if (count > 65535) throw new RangeError("Trop de sommets à la table du refuge");
  if (mesh.vertices.length !== count*5) mesh.vertices = new Int16Array(count*5);
  if (props !== mesh.props || bodies.length !== mesh.parts.length ||
      bodies.some((b,i) => mesh.parts[i] !== b.indices)) {
    mesh.props = props;
    mesh.parts = bodies.map(b => b.indices);
    mesh.indices = new Uint16Array(bodies.reduce((n,b) => n+b.indices.length,props));
    for (let i=0; i<props; i++) mesh.indices[i] = i;
    let base = props, offset = props;
    for (const body of bodies) {
      for (const index of body.indices) mesh.indices[offset++] = base+index;
      base += body.vertices.byteLength/10;
    }
  }
  const bytes = new DataView(mesh.vertices.buffer);
  let i = 0;
  for (const face of faces) {
    const paint = parseInt(face[3].slice(1),16)<<8;
    for (let j=0; j<3; j++) {
      const xyz = face[j];
      for (let k=0; k<3; k++) mesh.vertices[i+k] = Math.round(xyz[k]*1000);
      bytes.setUint32(2*i+6,paint);
      i += 5;
    }
  }
  const dest = new Uint8Array(mesh.vertices.buffer);
  let offset = props*10;
  for (const body of bodies) {
    dest.set(body.vertices,offset);
    offset += body.vertices.length;
  }
  mesh.revision++;
}

export function roomOccupants() {
  const host = batch("advice"), friend = batch("seat"), visitors = batch("people");
  const keeper = innkeeper(), guest = maia();
  let lastFrame, lastWave, lastGlance, lastLift;
  function update(time = 0) {
    // Sample gestures at most eight times a second. Between movements even
    // the vertex buffers stay untouched while the camera and fire animate.
    const frame = Math.floor(time*8);
    if (frame === lastFrame) return;
    lastFrame = frame;
    const t = frame/8;
    const wave = t < 2.84 ? t : 0;
    const glance = ease(t%17,8,9)-ease(t%17,10,11);
    if (wave !== lastWave || glance !== lastGlance) {
      lastWave = wave;
      lastGlance = glance;
      poseBatch(host,welcome(keeper,wave,glance));
    }
    const sip = t%13, lift = ease(sip,3,4.2)-ease(sip,4.96,6);
    if (lift !== lastLift) {
      lastLift = lift;
      const faces = [];
      seated(faces,guest,3.108,0,lift);
      poseBatch(friend,faces,guest.body ? [guest.body] : []);
    }
  }
  update(0);
  function guests(list) {
    // Keep roomGuests together at the left table and leave the right table
    // clear for the player's meal and conversation with Maïa.
    const places = [[-3.108,PI],[-4.672,0],[-4.672,PI]];
    const faces = [], bodies = [];
    for (const [i,{look}] of list.filter(g => g.look).slice(0,places.length).entries()) {
      // Visitors are still. The typed arrays are owned by JS after frame().
      const visitor = hiker(look);
      try {
        seated(faces,visitor,...places[i]);
        if (visitor.body) bodies.push(visitor.body);
      } finally {
        visitor.dispose();
      }
    }
    poseBatch(visitors,faces,bodies);
  }
  return { meshes:[host,friend,visitors], update, guests, dispose:guest.dispose };
}
