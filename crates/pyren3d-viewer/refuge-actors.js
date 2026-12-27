import { berthX, multiLevel as upstairs } from "./refuge-layout.js";
// Coordinates in metres as in tools/huts.py. Body parts use the wardrobe's
// local axes (side, up, forward), then move into the hut's Z-up space.
import { addGear, geometry, gearColors } from "./gear-models.js";
import { npcLook, previewHead, roomLook, runnerHead } from "./adventure-avatar.js";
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

function hiker(look, { player=false } = {}) {
  const { avatar, tone, fabric, shirt, shoes:shoe, bag:pack, poles } = roomLook(look);
  const { female } = avatar;
  const cloth = look.shorts ? gearColors(look.shorts).color : fabric;
  const { color:jersey, trim:edging } = shirt ? gearColors(shirt) : {color:tone, trim:tone};
  const jacket = shirt && ["veste","veste_isolante","polaire"].includes(
    look.top ?? product(shirt)?.vetement?.type_iso9920);
  const torso = [], g = geometry(torso);
  g.body(0,.485,0,.068,.14,.069,tone);
  g.profile(0,0,0,[[-.03,.16,.1],[.12,.147,.102],[.38,.184,.122],[.47,female ? .185 : .207,.111],[.53,.1,.074],[.54,0,0]],jersey,12);
  g.body(0,-.085,0,.188,.18,.13,cloth);
  if (shirt || female) {
    if (!shirt) g.body(0,.31,0,.19,.162,.126,cloth);
    g.box(-.093,.393,.111,.028,.009,.006,linen);
  }
  if (jacket) {
    g.profile(0,.46,0,[[0,.152,.116],[.076,.125,.11],[.091,.122,.103],[.091,.071,.071]],
      [jersey,edging,ink],14);
    g.line([[0,.065,.105],[0,.37,.123],[0,.547,.114]],.006,edging);
    g.box(0,.467,.132,.007,.024,.004,brass);
    for (const s of sides) {
      g.rod([s*.108,.483,-.068],[s*.177,.407,-.041],.022,edging,6,.01);
    }
    g.profile(0,.31,-.092,[[0,.07,.019],[.056,.138,.047],[.144,.137,.063],[.19,.079,.031]],jersey,10);
  } else if (shirt) g.profile(0,.5,0,[[0,.12,.088],[.032,.073,.071]],edging,12);
  function bust(asleep) {
    const mesh = torso.slice();
    append(mesh,runnerHead(look,asleep) || previewHead(avatar,asleep),([x,y,z]) => [x,y-.91,z]);
    return mesh;
  }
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
  // The head is uncovered in bed. Keep at most one rigged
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
  return { dress, dispose, tone, cloth, jersey, jacket, edging, shoeMesh, bag, belt, poles:poles && gearColors(poles),
    get indices() { return indices; },
    get torso() { return awake ??= bust(false); },
    get resting() { return resting ??= bust(true); },
  };
}

const bootSpot = side => [-1.813+side*.079,-2.783,.118];

function drawHiker(faces, actor, { hip, yaw=0, lean=0, hands, feet, boots, lying=0, asleep=false,
  sip=0, bite=0, handles=[0,0], waving=false }) {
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
  if (actor.poseBust) actor.poseBust(hip,yaw,lean);
  else append(faces,asleep ? actor.resting : actor.torso,body);
  sides.forEach((s,i) => {
    const shoulder = body([s*.19,.444,0]);
    const distance = Math.hypot(...hands[i].map((v,i) => v-shoulder[i]));
    const hand = mix(shoulder,hands[i],Math.min(1,.652/distance));
    const elbow = joint(shoulder,hand,[.44*s*cos(yaw)-sin(yaw),-.44*s*sin(yaw)-cos(yaw),-.8],.305);
    const cuff = mix(shoulder,elbow,actor.poseBust ? .83 : .56);
    g.body(shoulder[0],shoulder[1]-.071,shoulder[2],.071,.142,.071,actor.jersey);
    g.rod(shoulder,cuff,.076,actor.jersey,9,.065);
    if (actor.poseBust) {
      // The keeper rolls both sleeves to the elbow, clear of the soup.
      g.rod(mix(shoulder,cuff,.79),cuff,.074,"#597e8a",10,.072);
      g.rod(mix(shoulder,cuff,.92),cuff,.074,ink,10,.072);
    }
    const sleeve = actor.jacket ? actor.jersey : actor.tone;
    const wrist = mix(elbow,hand,.84);
    g.rod(cuff,elbow,.065,sleeve,9,.055);
    g.rod(elbow,wrist,.059,sleeve,9,.04);
    g.rod(wrist,hand,.039,actor.tone,8,.036);
    g.body(elbow[0],elbow[1]-.055,elbow[2],.055,.11,.055,sleeve);
    if (actor.jacket || s < 0) g.rod(mix(elbow,hand,.73),wrist,.047,actor.jacket ? actor.edging : ink);
    if (!waving || s>0) {
      g.profile(...hand,[[-.045,0],[-.025,.04,.032],[.021,.042,.034],[.043,0]],actor.tone,9);
      const palm = frame(hand,yaw);
      for (let j=0;j<4;j++) {
        const finger = (j-1.5)*.018;
        g.rod(palm([finger,-.023,.024]),palm([finger,.012,.044]),.01,actor.tone,5,.008);
      }
      g.rod(palm([-s*.027,.013,-.012]),palm([-s*.029,.022,.035]),.016,actor.tone,6,.011);
    }
    const thigh = root([s*.098,0,0]);
    const knee = joint(thigh,feet[i],[sin(yaw)*(1-lying),cos(yaw)*(1-lying),lying],.435);
    const hem = mix(thigh,knee,.55);
    g.rod(thigh,hem,.098,actor.cloth,10,.091);
    const leg = actor.poseBust ? actor.cloth : actor.tone;
    g.rod(hem,knee,.086,leg,9,.063);
    g.rod(knee,feet[i],.069,leg,9,.041);
    g.body(knee[0],knee[1]-.063,knee[2],.063,.126,.063,leg);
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

function porch(faces,door) {
  const a = [-5,-6,0], b = [5,-6,0], c = [5,-6,4], d = [-5,-6,4];
  faces.push([a,b,c,linen,4],[a,c,d,linen,4]);
  const g = geometry(faces);
  g.quad(a,b,[5,-4,0],[-5,-4,0],"#99937e");
  g.quad([-.67,-4.18,.023],[.67,-4.18,.023],[.67,-3.69,.023],[-.67,-3.69,.023],"#75634b");
  for (const side of sides) g.box(side*.734,-4.03,1.14,.056,.153,1.14,"#704832");
  g.box(0,-4.03,2.31,.79,.153,.058,"#704832");
  // Handle on the outside of the same slab as the Blender lock.
  const hinge = frame([.685,-3.84,0],door);
  g.rod(hinge([-1.205,1.04,-.04]),hinge([-1.205,1.04,-.129]),.023,ink);
  g.rod(hinge([-1.205,1.04,-.129]),hinge([-1.074,1.04,-.129]),.022,brass);
  for (const z of [.24,.49,1.97]) g.rod(hinge([-1.35,z,-.038]),hinge([-.02,z,-.038]),.017,"#4c352a",6);
}

function walkingFeet(hip,yaw,stride,step,sole) {
  const foot = frame([hip[0],hip[1],sole],yaw);
  return sides.map(s => foot([.112*s,.104*step*Math.max(0,s*cos(stride)),.183*s*step*sin(stride)]));
}

function entrance(faces, actor, t, leaving) {
  // Follow the same path in both directions. The lens clears the threshold
  // before the door shuts and reaches exactly the bench framing at 2.88 s.
  const u = leaving ? 2.88-t : t;
  const door = 1.49*ease(t,.12,1.1)*(1-ease(t,2.13,2.88));
  const across = ease(u,.25,1.78), turn = ease(u,1.28,2.88);
  const stride = 4*PI*(across+turn)*(leaving ? -1 : 1);
  const step = ease(u,0,.4)*(1-ease(u,2.53,2.88));
  const hip = [-.21-1.87*turn,-4.38+2.01*across-.42*turn,.938+.019*step*Math.abs(sin(stride))];
  const yaw = (leaving ? PI : 0)-PI/2*ease(u,1.19,1.89)+(leaving ? -1 : 1)*PI/2*ease(u,2.31,2.88);
  const grip = frame([.685,-3.84,0],door)([-1.145,1.04,-.129]);
  const body = frame(hip,yaw), side = leaving ? -1 : 1;
  const { handle } = stow(faces,actor,hip,yaw,0,0,0,side);
  const hands = [mix(grip,body([-side*.22,-.11,.12]),ease(u,.47,.74)),
    actor.poles ? handle : body([side*.23,-.103,.14])];
  const handles = [u < .59 ? .017 : 0, actor.poles ? .025 : 0];
  drawHiker(faces,actor,{ hip,yaw,boots:[0,0],hands:leaving ? hands.reverse() : hands,
    handles: leaving ? handles.reverse() : handles,
    feet: walkingFeet(hip,yaw,stride,step,actor.shoeMesh.length ? .118 : .104),
  });
  porch(faces,door);
  const follow = ease(u,.78,2.88);
  return { eye:[.14-.8*ease(u,1.92,2.88),-5.86+4.71*follow,1.42-.14*follow],
    target:[hip[0]+.12*turn,hip[1]-.295*turn,1.12-.2*turn], door,
    zoom:.9+.1*turn-.397*(ease(u,1.32,1.98)-ease(u,2.01,2.73)) };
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

// Keep the contact points in world coordinates before either rig solves them.
// The first chair follows the table into the dining room, while the entry,
// the packs, the stove and the visitors remain on the ground floor.
export const maiaSeat = house => [upstairs(house) ? -8.892 : 3.108,-1.355,1.22];
const firstBerth = house => [berthX(house),upstairs(house) ? 2.9 : 0,house];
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

function soup(faces,place,filled = true) {
  const bowl = [];
  geometry(bowl).profile(0,0,0,[[0,.062],[.073,.115],[.081,.115],[.081,.104],[.071,.099],[.071,0]],
    [linen,"#287f83",linen,linen,filled ? "#f7a43a" : linen]);
  append(faces,bowl,frame(place));
}

function table(faces, player, guest, kind, t, seat) {
  const g = geometry(faces);
  const lift = ease(t,.28,1.34)-ease(t,2.07,3.02);
  for (const other of [false,true]) {
    const hip = [seat[0],other ? seat[1] : .025,.587];
    const yaw = other ? 0 : PI, lean = .108+.044*sin(t*3+(other ? 1 : 0))+(other ? 0 : lift*.13);
    const pose = frame(hip,yaw), body = frame(hip,yaw,lean);
    const hand = pose([.158,.316,.366]);
    const mouth = body(!other && player.dress(false) ? [0,.682,.115] : [.008,.639,.14]);
    const gesture = .5+.5*sin(2.4*t);
    if (!other && kind === "meal") {
      soup(faces,pose([.01,.255,.431]));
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
  return { eye:[seat[0]-1.828,-.674,1.27], target:[seat[0]+.017,-.664,1.049] };
}

function bunk(faces, actor, t, [x,level,house], upper = false) {
  // At Maupas the ten sleepers on each deck lie side by side, feet
  // towards the aisle. Turn the whole pose, including shoes and covers.
  const deck = house === "maupas";
  // On the top berth sit up against the pillow, inside the guardrail.
  const stretch = upper ? 1-ease(t,1.04,1.86) : 0;
  const lying = upper ? 1 : ease(t,0,1.63);
  const slide = upper ? 1 : ease(t,.54,1.61);
  const hip = [x,deck ? -1.96-1.026*slide : -2.73-.619*slide,.756+level+.028*lying];
  const yaw = deck ? 0 : -PI*.5*lying, lean = -PI*.5*lying+.91*stretch;
  const body = frame(hip,yaw,lean);
  const feet = sides.map(s => mix([x+s*.107,deck ? -1.68 : -2.487,.105+level],
    deck ? [x+s*.105,-2.134,.765+level] : [x-.852,-3.35+s*.105,.765+level],lying));
  drawHiker(faces,actor,{ hip, yaw,lean,lying,feet,asleep:lying > .94 && stretch < .12,
    hands:sides.map(s => body(mix([s*.155,.209,.154],[s*.212,-.068,.002],lying))) });
  const pull = ease(t,1.13,2.08);
  if (pull) {
    const blanket = [];
    geometry(blanket).profile(0,0,0,[[0,0,0],[.018,.31,.238],[.111,.35,.304],[.302,.35,.216],
      [.645,.382,.20],[1.19,.347,.174],[1.249,.337,.165],[1.255,0,0]],
      ["#a94629","#a94629","#c65c39","#c65c39","#d97348",linen,linen],14);
    const pose = deck ? frame([x,-2.035,level+.757],PI,PI/2)
      : frame([x-.951,-3.349,level+.757],PI/2,PI/2);
    append(faces,blanket,([x,y,z]) => pose([x,y*pull,z]));
  }
  if (deck) return {eye:[x+.55,-.33,1.2],target:[x,-2.7,.98],wide:true};
  if (house === "venasque") return {eye:[x+.28,-1.16,1.37],target:[x+.08,-3.32,1.27-.12*lying],wide:true};
  return { eye:[x+1.02,-1.16,level+1.46], target:[x+.95,-3.32,level+1.38-.12*lying], wide:true };
}

export function refugeActors(look, house, keeperMesh) {
  const seat = maiaSeat(house);
  const berth = firstBerth(house);
  const actor = hiker(look,{player:true});
  const guest = maia();
  let cook;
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
    } else if (kind === "service") {
      cook ??= innkeeper(keeperMesh);
      const lid = kitchen(faces,cook,time);
      const handover = ease(time,2.4,4);
      view = { eye:[-3.68+.54*handover,1.34,1.83], target:[-4.39+.65*handover,2.55,1.32-.12*handover], lid };
    } else if (kind === "sleep" || kind === "wake") {
      view = bunk(faces,actor,kind === "sleep" ? time : 2.16-time,berth);
    } else if (kind === "nap") view = bench(faces,actor,5,true);
    else view = table(faces,actor,guest,kind,time,seat);
    const { eye,target,door=0 } = view;
    const [dx,dy,dz] = target.map((v,i) => v-eye[i]);
    const yaw = Math.atan2(dx,dy), pitch = Math.atan2(dz,Math.hypot(dx,dy));
    const x = sin(yaw), y = cos(yaw), s = sin(pitch), c = cos(pitch);
    const camera = [y,-x,0, -x*s,-y*s,c, x*c,y*c,s];
    const bodies = (kind === "service" ? [cook.body] : [actor.body,guest.body]).filter(Boolean);
    const focal = view.wide ? Math.min(width*.427,height*.532)
      : Math.min(width*.82,height*1.013)*(view.zoom ?? 1);
    return { eye,camera,width,height,door,lid:view.lid,faces,bodies,focal };
  }
  return { shot, equipment, dispose() { actor.dispose(); guest.dispose(); } };
}

// The keeper's Blender bust uses the same indexed XYZ + paint records as
// the furniture, in local (side, up, forward) millimetres. Keep its baked
// shading and topology across gestures. Only the positions change.
function innkeeper(data) {
  const keeper = { tone:"#d6895e", jersey:"#365868", cloth:"#243b4c" };
  if (!data) {
    const model = hiker({ style:[0,2,0,0,1,0,0], models:["keeper"] });
    return { ...keeper, torso:model.torso };
  }
  const count = new DataView(data).getUint16(0,true);
  const local = new Int16Array(data,2,count*5);
  const world = local.slice();
  keeper.body = { vertices:new Uint8Array(world.buffer), indices:new Uint16Array(data,2+count*10) };
  keeper.poseBust = ([x,y,z],yaw,lean) => {
    const c = cos(yaw), s = sin(yaw), u = cos(lean), v = sin(lean);
    for (let i=0;i<local.length;i+=5) {
      const side = local[i], up = local[i+1], front = local[i+2];
      const d = front*u + up*v;
      world[i] = Math.round(x*1000 + c*side + s*d);
      world[i+1] = Math.round(y*1000 - s*side + c*d);
      world[i+2] = Math.round(z*1000 + up*u - front*v);
    }
  };
  return keeper;
}

// Short local scenes inspired by each refuge. They never decide which
// services are open or alter the player's inventory or reservation.
function routine(house, hour) {
  if (!upstairs(house)) return;
  if (["renclusa","llauset","portillon"].includes(house) && hour >= 5 && hour < 7) return "route";
  if (house === "hospice" && ((hour >= 7 && hour < 9) || (hour >= 12 && hour < 14))) return "meal";
  if (hour >= (house === "hospice" ? 15 : 16) && hour < 19) return "key";
  if (hour >= 19 && hour < 20) return "meal";
}

function serve(faces, pose, task, reach) {
  if (task === "meal") {
    // Carry a bowl from the centre of the desk towards the dining room.
    const hand = pose([.25+.41*reach,.196+.186*reach,.425-.179*reach]);
    soup(faces,[hand[0],hand[1],hand[2]+.045]);
    return hand;
  }
  if (task === "key") {
    const hand = pose([.29-.196*reach,.365+.113*reach,.35+.249*reach]);
    const [x,y,z] = hand, g = geometry(faces);
    g.rod(hand,[x,y,z-.147],.009,brass);
    g.box(x+.013,y,z-.135,.017,.007,.013,brass);
    g.box(x-.04,y-.009,z-.076,.036,.009,.057,"#bd4030");
    g.box(x-.04,y-.021,z-.076,.019,.003,.026,linen);
    return hand;
  }
  return pose([.235,.16,.51]);
}

function welcome(keeper,t,glance,task,reach) {
  const faces = [], hip = [-3.1,3.04,.94], yaw = PI-.07;
  const lift = ease(t,.18,.87)-ease(t,2.1,2.84);
  const turn = .24*sin((t-.97)*8.3)*lift;
  const lean = .045+.19*glance+.08*(ease(t,.25,.58)-ease(t,.58,1.08));
  const pose = frame(hip,yaw);
  const palm = pose([-.256-lift*.122+turn*.18,.157+.53*lift,.487-.299*lift]);
  drawHiker(faces,keeper,{ hip,yaw,lean,waving:true, hands:[palm,serve(faces,pose,task,reach)],
    feet:sides.map(s => pose([s*.118,-.869,.04*s])) });
  // The wrist turns as the hand rises from the counter.
  const hand = frame(palm,yaw,(1-lift)*PI/2);
  const fingers = [], g = geometry(fingers);
  g.profile(0,0,0,[[-.049,0],[-.033,.036,.025],[.004,.044,.021],[.033,.041,.016],[.045,0]],keeper.tone,10);
  for (let i=0; i<4; i++) {
    // Taper, splay and curl from the knuckle to a rounded fingertip.
    const x = (i-1.5)*.02, length = [.059,.077,.085,.077][i];
    const spread = x*(.14+.26*lift), curl = .007+.004*(3-i);
    g.profile(x,.022,0,[
      [0,.012,.014],[length*.48,.01,.011,spread*.56,.002],
      [length*.87,.009,.009,spread,curl*.65],
      [length-.003,.007,.007,spread,curl],[length,0,0,spread,curl],
    ],keeper.tone,7);
  }
  g.profile(.024,-.023,.008,[
    [0,.015,.013],[.028,.018,.016,.014,.006],[.057,.012,.013,.036,.011],
    [.071,.009,.01,.042,.015],[.075,0,0,.043,.017],
  ],keeper.tone,8);
  append(faces,fingers,([x,h,z]) => hand([x*cos(turn)+h*sin(turn),h*cos(turn)-x*sin(turn),z]));
  return faces;
}

// Before the Aneto departures, follow a red route by the light of a lamp
// held in the other hand. Keep the lamp on the wrist, clear of the face.
function prepareRoute(faces, actor, x, trace, talk) {
  const hip = [x,-1.355,.587], pose = frame(hip), g = geometry(faces);
  g.box(x,-.887,.806,.222,.16,.005,linen);
  for (const i of [-1,0,1]) {
    const y = -.887+i*.084;
    g.line([[x-.197,y,.814],[x-.086,y+.04,.814],[x+.043,y-.015,.814],[x+.19,y+.03,.814]],.006,"#75a582");
  }
  const route = [[x-.094,-.98,.821],[x-.027,-.895,.821],[x+.053,-.92,.821],
    [x+.087,-.84,.821],[x+.175,-.79,.821]];
  g.line(route,.007,"#cf442a");
  const leg = Math.min(3,Math.floor(trace*4));
  const finger = mix(route[leg],route[leg+1],trace*4-leg);
  finger[2] += .055 + .16*talk;
  const lamp = pose([-.209,.481,.376]);
  const [a,b,c] = lamp;
  g.box(a,b+.03,c,.064,.04,.031,ink);
  g.line([[a-.056,b,c],[a-.092,b-.05,c-.073],[a,b-.085,c-.093],[a+.058,b,c]],.012,"#f1a232");
  const lens = faces.length;
  g.rod([a,b+.051,c],[a+.041,b+.078,c-.051],.031,"#fff9c1");
  for (let i=lens; i<faces.length; i++) faces[i][4] = 5; // Emissive lamp, as on the ceiling.
  drawHiker(faces,actor,{ hip,lean:.29-.13*talk,hands:[lamp,finger],feet:seatedFeet(pose) });
}

// The lid belongs to the Blender kitchen. Its knob and the left hand
// follow the same displacement (also applied by the vertex shader).
function kitchen(faces,keeper,t) {
  const g = geometry(faces);
  const approach = ease(t,-1.7,0), serve = ease(t,2.75,4);
  const clean = ease(t,4.35,4.87)-ease(t,6.91,7.36);
  const lift = ease(t,0,.62)-ease(t,2.09,2.72);
  const scoop = ease(t,1.34,1.89)-ease(t,2.14,2.71);
  const lid = [.247*lift,.187*lift,.201*lift+.052*sin(PI*lift)];
  const hip = [-3.1-1.42*approach+.72*serve+.70*ease(t,4.36,5.17),3.04,.94];
  const pose = frame(hip,PI);
  const bowl = [-4.204+.45*serve,2.19+.03*serve,1.052+.133*sin(PI*serve)];
  const reach = ease(t,-.6,0)-ease(t,2.76,3.04);
  const left = mix(pose([-.23,.16,.51]),[-4.489+lid[0],2.39+lid[1],1.39+lid[2]],reach);
  const right = pose([.232,.16,.48]);
  if (t >= 0 && t < 2.82) {
    // Stir in a small circle, then pour into the waiting bowl.
    const stir = ease(t,.29,.62)-ease(t,1.39,1.66);
    const ladle = mix([-4.489+.106*cos(8*t)*stir,2.39+.106*sin(8*t)*stir,1.46-.133*stir],
      [bowl[0],bowl[1],1.22],scoop);
    ladle[2] += .11*sin(PI*scoop);
    const grip = [ladle[0]-.134,ladle[1]+.183,ladle[2]+.16];
    right.splice(0,3,...grip);
    g.rod(ladle,grip,.014,ink);
    g.rod(ladle,[ladle[0],ladle[1],ladle[2]+.034],.034,"#adc3ce",10,.059);
    if (t>1.3 && t<2.1) g.rod([ladle[0],ladle[1],ladle[2]+.034],
      [ladle[0],ladle[1],ladle[2]+.04],.052,"#f7a43a");
    if (lift) g.rod([-4.489,2.39,1.311],[-4.489,2.39,1.315],.173,"#f7a43a",16);
  }
  if (t<4.36) soup(faces,bowl,t>1.93);
  const offer = ease(t,2.57,2.95)-ease(t,4.06,4.48);
  const wipe = [-2.895+.205*cos(9*t),2.56+.083*sin(9*t),1.105];
  if (clean) g.box(wipe[0],wipe[1],1.061,.124,.078,.01,"#6ab0b3");
  drawHiker(faces,keeper,{ hip,yaw:PI,lean:.09+.27*Math.max(reach,offer,clean),
    hands:[mix(mix(left,[bowl[0]+.105,bowl[1],bowl[2]+.054],offer),wipe,clean),
      mix(right,[bowl[0]-.105,bowl[1],bowl[2]+.054],offer)],
    feet:walkingFeet(hip,PI,7*hip[0],Math.abs(sin(PI*(approach+serve))),.071) });
  return lid;
}

function seated(faces, actor, x, yaw, lift, talk = 0) {
  const hip = [x,yaw ? .025 : -1.355,.587], pose = frame(hip,yaw);
  const lean = .11+(lift || 0)*.13+talk*.097;
  const mouth = actor.dress(false) ? [0,.682,.115] : [.008,.639,.14];
  const right = lift == null ? pose([.216,.304,.317])
    : cup(faces,pose,frame(hip,yaw,lean)(mouth),yaw,lift);
  drawHiker(faces,actor,{ hip,yaw,lean,hands:[pose([-.202-talk*.07,.313+talk*.217,.353]),right],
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
  if (count > 65535) throw new RangeError("Trop de sommets dans un groupe du refuge");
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
    const paint = (parseInt(face[3].slice(1),16)<<8) | (face[4] ?? 0);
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

// A local walker uses the aisle and an unreserved place opposite Maïa.
// Actual visitors are still drawn only from the public presence list.
function visit(faces,actor,time,reply,chair,approach,house) {
  const u = Math.min(time,2*approach+11-time);
  if (u >= approach) {
    seated(faces,actor,chair,PI,null,reply);
    return 0;
  }
  const door = 1.49*ease(u,0,.91)*(1-ease(u,2.01,2.82));

  const aisle = ease(u,.22,4.35), sit = ease(u,approach-.63,approach);
  let x, y, yaw, stride;
  if (chair < 0) {
    // Cross behind the first table, then pass the north side of the
    // Hospice column at (-7.65, 1.15). Retrace the path on departure.
    const west = Math.max(0,Math.min(1,(u-3.77)/5.5));
    const south = ease(u,9.21,10.48);
    x = -.372 + (chair+.062)*west + .31*sit;
    y = -5.61 + 6.73*aisle + .93*ease(u,7.53,8.42) - 1.38*south - .645*sit;
    yaw = -PI/2*(ease(u,3.54,4.12)+ease(u,9.04,9.56)) + .66*(ease(u,7.51,7.94)-ease(u,8.05,8.46));
    stride = PI*(11*aisle+14*west+3*south);
  } else if (house === "venasque") {
    // Turn before the centre table, cross between the benches, then sit.
    const enter = ease(u,.22,2.2), turn = ease(u,1.94,3.76);
    const pass = ease(u,3.59,6.18), cross = ease(u,5.91,7.88);
    x = -.372+2.13*turn+2.132*cross;
    y = -5.61+3.095*enter+3.365*pass-.825*sit;
    yaw = PI/2*(ease(u,1.7,2.31)-ease(u,3.33,3.96)+ease(u,5.71,6.45)+ease(u,7.31,8.06));
    stride = PI*(5*enter+3*turn+5*pass+3*cross);
  } else {
    const cross = ease(u,3.62,6.53);
    x = -.372+.802*ease(u,2.02,2.83)+3.46*cross;
    y = -5.61+6.46*aisle-.825*sit;
    yaw = PI/2*(ease(u,3.51,4.51)+ease(u,5.89,6.57));
    stride = 11*PI*aisle+6*PI*cross;
  }
  const hip = [x,y,.94-.353*sit];
  if (time>approach) yaw += PI*(1-sit);
  const pose = frame(hip,yaw);
  const feet = walkingFeet(hip,yaw,stride,1-sit,.104);
  const finalFeet = seatedFeet(pose);
  drawHiker(faces,actor,{ hip,yaw,lean:.11*sit,
    hands:sides.map(s => pose([s*.22,-.09+.4*sit,.12+.193*sit+.149*s*sin(stride)])),
    feet: feet.map((p,i) => mix(p,finalFeet[i],sit)) });
  return door;
}

function laundry(wet) {
  const faces = [], g = geometry(faces), y = -3.48;
  const line = x => 2.384+.142*(x+2.17)**2;
  for (const x of [-3.24,-1.1]) g.rod([x,-4,line(x)],[x,y,line(x)],.017,brass);
  g.line(Array.from({length:17},(_,i) => [-3.24+i*.134,y,line(-3.24+i*.134)]),.009,linen,5);
  // Panels dry from the shoulders down. Leave the hem darker for longer.
  for (const [x,w,h,dry,damp] of [[-2.85,.13,.42,"#e28c36","#9b5128"],[-2.51,.13,.42,"#e28c36","#9b5128"],
    [-1.83,.24,.71,"#46b8c2","#24667a"]]) {
    const top = line(x);
    for (const s of sides) g.box(x+s*w*.72,y,line(x+s*w*.72),.015,.026,.057,"#deab72");
    const point = (i,j) => [x+w*(i/4-1),y+.033*cos(i*2.7),top-h*j/8+.013*sin(i*1.6)];
    for (let i=0;i<8;i++) for (let j=0;j<8;j++)
      g.quad(point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1),j===6 ? linen : j>=8-wet ? damp : dry);
    if (w>.2) for (const s of sides) {
      g.rod([x+s*.2,y,top-.072],[x+s*.36,y,top-.286],.089,dry,8,.069);
      g.rod([x+s*.354,y,top-.277],[x+s*.376,y,top-.309],.071,linen,8);
    }
  }
  return faces;
}

export function roomOccupants(house, keeperMesh) {
  const [seatX] = maiaSeat(house);
  const [bunkX,level] = firstBerth(house);
  const approach = upstairs(house) ? 11 : house === "venasque" ? 8.5 : 7;
  const host = batch("advice"), friend = batch("seat"), visitors = batch("people");
  const guestSeat = batch("seat"), dorm = batch("dorm"), line = batch("bench"), sill = batch("exit");
  const keeper = innkeeper(keeperMesh), guest = maia(), sleepers = [];
  let lastFrame, lastWave, lastGlance, lastLift, lastTalk, lastKitchen, lastBed, lastVisit;
  let task, lastTask, lastReach;
  let walker, door = 0, lid, wetSince, moisture, occupied = 0, atRest = 0, quiet = false, dialogue = "";
  function conditions(scene,hour,wet) {
    // Time and weather are read-only game signals. The hanging clothes
    // belong to the hut, never to the player's inventory.
    const count = hour>=22 || hour<6 ? 2 : hour>=20 || hour<7 ? 1 : 0;
    quiet = count === 2;
    if (wet && Number.isFinite(scene)) wetSince ??= scene;
    const damp = wetSince == null || !Number.isFinite(scene) ? 0
      : Math.max(0,8-Math.floor(Math.max(0,scene-wetSince)/180));
    const nextTask = routine(house,hour);
    if (damp === moisture && count === occupied && nextTask === task) return false;
    task = nextTask;
    if (moisture !== damp) poseBatch(line,laundry(damp));
    moisture = damp;
    occupied = count;
    lastFrame = undefined;
    return true;
  }
  function beds(kind,time) {
    // Keep companions present through the accelerated night, even if the
    // in-game clock already reads morning when the rest timer expires.
    atRest = kind === "sleep" ? Math.max(atRest,occupied) : kind === "wake" ? atRest : 0;
    const count = Math.max(occupied,atRest);
    const rise = kind === "wake" && count ? Math.floor(time*12)/12 : 0;
    const key = count+":"+rise;
    if (key === lastBed) return;
    lastBed = key;
    const faces = [], bodies = [];
    while (sleepers.length>count) sleepers.pop().dispose();
    for (let i=0;i<count;i++) {
      const person = sleepers[i] ??= hiker(npcLook([i,1,1,1,0,0,0],
        i ? "arcteryx-beta-sl-jacket-homme" : "kiprun-run-900-pluie-h"));
      const t = Math.max(i ? 1.04 : 0,2.16-rise*(i ? 1.06 : 1.36));
      bunk(faces,person,t,[bunkX+(house === "maupas" ? 1.64 : 2.07),level+i*1.17,house],i === 1);
      if (person.body) bodies.push(person.body);
    }
    poseBatch(dorm,faces,bodies);
  }
  function update(time = 0) {
    beds(null,0);
    const frame = Math.floor(time*8);
    if (frame === lastFrame) return;
    lastFrame = frame;
    const t = frame/8;
    const wave = t < 2.84 ? t : 0;
    const glance = ease(t%17,8,9)-ease(t%17,10,11);
    const prep = t%27-13;
    const cooking = prep>=-1.7 && prep<7.36 ? prep : null;
    const reach = task === "meal" || task === "key" ? ease(t%17,3,4)-ease(t%17,5.7,6.65) : 0;
    if (wave !== lastWave || glance !== lastGlance || cooking !== lastKitchen ||
        task !== lastTask || reach !== lastReach) {
      lastReach = reach;
      lastWave = wave;
      lastGlance = glance;
      lastKitchen = cooking;
      const faces = [];
      lid = cooking == null ? null : kitchen(faces,keeper,cooking);
      poseBatch(host,lid ? faces : welcome(keeper,wave,glance,task,reach),keeper.body ? [keeper.body] : []);
    }
    const visitTime = t%43-6;
    const stay = quiet || visitTime<0 || visitTime>=2*approach+11 ? null : visitTime;
    const chat = stay == null ? -1 : stay-approach;
    dialogue = chat>=0 && chat<3 ? "Noé · Tu repars par le col ?"
      : chat>=3 && chat<6 ? "Maïa · Oui, dès les premières lueurs."
      : chat>=6 && chat<9 ? "Noé · On prend le petit déjeuner ensemble ?"
      : chat>=9 && chat<11 ? "Maïa · D’accord. Je prépare le café !" : "";
    const gesture = dialogue ? .6+.4*sin(5*t) : 0;
    const replying = dialogue.startsWith("Noé");
    const visitPose = !replying && chat>=0 && chat<=11 ? "seated" : stay;
    if (visitPose !== lastVisit) {
      lastVisit = visitPose;
      const faces = [];
      if (stay == null) {
        walker?.dispose();
        walker = null;
        door = 0;
      } else {
        walker ??= hiker(npcLook([0,1,0,1,1,0,1],"kiprun-run-900-pluie-h"));
        door = visit(faces,walker,stay,replying ? gesture : 0,seatX+.782,approach,house);
      }
      poseBatch(guestSeat,faces,walker?.body ? [walker.body] : []);
      if (door || sill.indices.length) {
        const outdoor = [];
        if (door) porch(outdoor,door);
        poseBatch(sill,outdoor);
      }
    }
    const sip = t%13, talk = dialogue.startsWith("Maïa") ? gesture : 0;
    const lift = talk ? 0 : ease(sip,3,4.2)-ease(sip,4.96,6);
    if (lift !== lastLift || talk !== lastTalk || (task === "route") !== (lastTask === "route")) {
      lastLift = lift;
      lastTalk = talk;
      const faces = [];
      if (task === "route") prepareRoute(faces,guest,seatX,lift,talk);
      else seated(faces,guest,seatX,0,lift,talk);
      poseBatch(friend,faces,guest.body ? [guest.body] : []);
    }
    lastTask = task;
  }
  update(0);
  function guests(list) {
    // Keep roomGuests together at the first table on the left. The other
    // table stays free for the player's meal and conversation with Maïa.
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
  return { meshes:[host,friend,visitors], scenery:[line,dorm,guestSeat,sill], update, guests, conditions, beds,
    get door() { return door; }, get lid() { return lid; }, get dialogue() { return dialogue; },
    dispose() {
      guest.dispose();
      walker?.dispose();
      sleepers.forEach(actor => actor.dispose());
    } };
}
