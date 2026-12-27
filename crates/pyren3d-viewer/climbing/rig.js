import * as THREE from "./three.js";
import { palette, parts } from "./rig-data.js";

// Blender and the solver share metres, +Y towards the wall and +Z up.
// Each mesh has an indexed surface with linear RGB vertex colours.
function unpack([count, encoded]) {
  const view = new DataView(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)).buffer);
  const position = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  let byte = 0;
  for (let i = 0; i < count; i++, byte += 7) {
    for (let j = 0; j < 3; j++) position[i * 3 + j] = view.getInt16(byte + j * 2, true) / 50000;
    color.set(palette[view.getUint8(byte + 6)], i * 3);
  }
  const index = new Uint16Array((view.byteLength - byte) / 2);
  for (let i = 0; i < index.length; i++) index[i] = view.getUint16(byte + i * 2, true);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  return geo;
}

// Bone centres lie on the undeformed limb's +Z axis. A third frame spans
// each hinge so the crook can fold without flattening the whole joint.
const pivots = {
  arm: [-.085, 0, .074, .114, .154, .194, .234, .27, .322, .355, .373, .392, .407, .424],
  leg: [-.098, 0, .098],
};

function skin(name, sign, material) {
  const geo = unpack(parts[name]);
  const vertices = geo.getAttribute("position");
  const controls = pivots[name];
  const weights = new Float32Array(4 * vertices.count);
  const indices = new Uint16Array(4 * vertices.count);
  for (let i = 0; i < vertices.count; i++) {
    if (sign < 0) vertices.setX(i, -vertices.getX(i));
    const distance = vertices.getZ(i);
    let joint = 0;
    while (joint + 2 < controls.length && distance > controls[joint + 1]) joint++;
    const blend = THREE.MathUtils.smoothstep(distance, controls[joint], controls[joint + 1]);
    indices[4 * i] = joint;
    indices[4 * i + 1] = joint + 1;
    weights[4 * i] = 1 - blend;
    weights[4 * i + 1] = blend;
  }
  if (sign < 0) {
    const index = geo.getIndex().array;
    for (let i = 0; i < index.length; i += 3) {
      const first = index[i];
      index[i] = index[i + 2];
      index[i + 2] = first;
    }
    geo.computeVertexNormals();
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = name + (sign < 0 ? ".L" : ".R");
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const bones = controls.map((_, i) => {
    const bone = new THREE.Bone();
    bone.name = mesh.name + "." + i;
    bone.matrixAutoUpdate = false;
    mesh.add(bone);
    return bone;
  });
  mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
  return mesh;
}

function articulation() {
  const u = new THREE.Vector3(), v = new THREE.Vector3(), axis = new THREE.Vector3();
  const x = new THREE.Vector3(), y = new THREE.Vector3();
  const origin = new THREE.Vector3(), palm = new THREE.Vector3(), knuckle = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const upper = new THREE.Quaternion(), lower = new THREE.Quaternion(), hinge = new THREE.Quaternion();
  const radius = new THREE.Quaternion(), wrist = new THREE.Quaternion(), hand = new THREE.Quaternion();
  const proximal = new THREE.Quaternion(), distal = new THREE.Quaternion(), roll = new THREE.Quaternion();
  const transverse = new THREE.Vector3(1, 0, 0);
  function frame(q, longitudinal, lateral) {
    y.crossVectors(longitudinal, lateral).normalize();
    return q.setFromRotationMatrix(basis.makeBasis(lateral, y, longitudinal));
  }
  function place(bone, q, pivot, distance = 0) {
    bone.matrix.makeRotationFromQuaternion(q);
    origin.set(0, 0, -distance).applyQuaternion(q).add(pivot);
    bone.matrix.setPosition(origin);
    bone.matrixWorldNeedsUpdate = true;
  }
  function bend(mesh, start, joint, end) {
    const bones = mesh.skeleton.bones;
    u.subVectors(joint, start);
    v.subVectors(end, joint);
    u.normalize();
    v.normalize();
    axis.crossVectors(v, u);
    if (axis.lengthSq() < 1e-10) {
      axis.set(u.z, 0, -u.x);
      if (axis.lengthSq() < 1e-10) axis.set(1, 0, 0);
    }
    axis.normalize();
    frame(upper, u, axis);
    frame(lower, v, axis);
    hinge.slerpQuaternions(upper, lower, .5);
    place(bones[0], upper, joint);
    place(bones[1], hinge, joint);
    place(bones[2], lower, joint);
  }

  return function poseSide(model, limb, pressure, load) {
    const { shoulder, elbow, knee, ankle, grip, wrist: joint } = limb;
    bend(model.leg, limb.root, knee, ankle);
    bend(model.arm, shoulder, elbow, joint);
    const bones = model.arm.skeleton.bones;
    // Radius/ulna roll into the palm progressively. The wrist splits the
    // change of direction, keeping skin continuous on both sides of the hand.
    palm.subVectors(grip, joint);
    palm.normalize();
    x.set(palm.z, 0, -palm.x);
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
    frame(hand, palm, x.normalize());
    radius.setFromUnitVectors(palm, v).multiply(hand);
    wrist.slerpQuaternions(radius, hand, .5);
    // Distribute pronation along the radius. A single weight interval
    // would collapse near a half-turn, pinching the forearm to a point.
    for (let i = 3; i <= 5; i++) {
      hinge.slerpQuaternions(lower, radius, (i - 2) / 4);
      place(bones[i], hinge, joint, .27);
    }
    place(bones[6], radius, joint, .27);
    place(bones[7], wrist, joint, .27);
    place(bones[8], hand, joint, .27);
    const hook = limb.hold.kind === "plat" ? .18 : .86;
    const curl = .35 - pressure * (.246 + .218 * hook + .04 * load);
    proximal.copy(hand).multiply(roll.setFromAxisAngle(transverse, curl));
    hinge.slerpQuaternions(hand, proximal, .5);
    place(bones[9], hinge, grip, .36);
    place(bones[10], proximal, grip, .36);
    knuckle.set(0, 0, .032).applyQuaternion(proximal).add(grip);
    const hookAngle = -.14 - pressure * hook * (.77 + .15 * load);
    distal.copy(proximal).multiply(roll.setFromAxisAngle(transverse, hookAngle));
    hinge.slerpQuaternions(proximal, distal, .5);
    place(bones[11], hinge, knuckle, .392);
    place(bones[12], distal, knuckle, .392);
    origin.set(0, 0, .017).applyQuaternion(distal).add(knuckle);
    knuckle.copy(origin);
    distal.multiply(roll.setFromAxisAngle(transverse, .54 * hookAngle));
    place(bones[13], distal, knuckle, .409);
  };
}

export function createRig() {
  const root = new THREE.Group();
  root.name = "Climber";
  const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .88 });
  const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .49, metalness: .28 });
  const geometry = new Map();
  function part(name, parent = root) {
    if (!geometry.has(name)) geometry.set(name, unpack(parts[name]));
    const mesh = new THREE.Mesh(geometry.get(name), name === "rack" ? metal : cloth);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  const poseSide = articulation();
  const torso = part("torso"), belt = part("harness"), rack = part("rack", belt);
  part("pelvis", belt);
  const head = part("head"), lamp = part("lamp", head), neck = part("neck");
  const pack = part("pack", torso), bed = part("bed", pack), straps = part("straps", torso);
  pack.position.set(0, -.089, .313);
  pack.scale.setScalar(.87);
  const sides = [-1, 1].map(s => {
    const arm = skin("arm", s, cloth), leg = skin("leg", s, cloth);
    root.add(arm, leg);
    const shoe = part("shoe");
    shoe.name += s < 0 ? ".L" : ".R";
    shoe.scale.x = s;
    return { arm, leg, shoe };
  });
  const shoe = geometry.get("shoe").getAttribute("color");
  const webbing = [];
  for (let i = 0; i < shoe.count; i++) {
    if (shoe.getX(i) > .79 && shoe.getZ(i) < .02) webbing.push(i);
  }
  let precise = false;
  const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
  const upright = new THREE.Vector3(0, 0, 1);

  torso.matrixAutoUpdate = false;

  function update(pose, state, input = {}) {
    const { hip } = pose.pose;
    const { limbs, head: skull, neck: collar, pelvis, look, pitch } = pose;
    // The shoulder line follows the two solved arm roots, including the
    // inward twist of a cross-body grip. The belt stays over the pelvis.
    z.subVectors(collar, hip).multiplyScalar(1 / .54);
    x.subVectors(limbs[1].shoulder, limbs[0].shoulder).normalize();
    y.crossVectors(z, x).normalize();
    torso.matrix.makeBasis(x, y, z).setPosition(hip.x, hip.y, hip.z);
    torso.matrixWorldNeedsUpdate = true;
    belt.position.copy(hip);
    belt.rotation.set(pose.swing?.x ?? 0, -pelvis, -.18 * state.shift + (pose.swing?.z ?? 0), "ZYX");
    let remaining = state.gear?.rack ?? 1;
    if (state.anchors) {
      for (const anchor of state.anchors) if (anchor.clipped && --remaining === 0) break;
    }
    rack.visible = remaining > 0;
    pack.visible = straps.visible = state.bag === null;
    bed.visible = pack.visible && state.gear?.sleep !== "none";
    const precision = state.gear?.shoes === "precision";
    if (precise !== precision) {
      const color = precision ? [.025, .49, .49] : [.81, .21, .009];
      for (const i of webbing) shoe.setXYZ(i, ...color);
      shoe.needsUpdate = true;
      precise = precision;
    }
    neck.visible = head.visible = !input.firstPerson;
    lamp.visible = head.visible && !!state.gear?.lamp;
    head.position.copy(skull);
    head.rotation.set(.28 * pitch, .075 * look, -.61 * look, "ZYX");
    neck.position.set(collar.x, collar.y, collar.z - .009);
    z.set(0, 0, -.041).applyQuaternion(head.quaternion).add(skull).sub(neck.position);
    neck.scale.z = z.length() / .14;
    neck.quaternion.setFromUnitVectors(upright, z.normalize());

    for (const limb of limbs) {
      const { s, toe, roll } = limb;
      const model = sides[s < 0 ? 0 : 1];
      const key = s < 0 ? "lh" : "rh";
      model.shoe.position.copy(toe);
      model.shoe.rotation.set(limb.shoePitch ?? 0, roll, limb.shoeYaw ?? 0, "ZYX");
      const load = Math.min(1, (input.balance?.forces?.[key]?.load ?? 0) / 395);
      const pressure = input.limb === key && input.grip != null ? input.grip : 1 - limb.handLift;
      poseSide(model, limb, pressure, load);
    }
  }

  return { root, update };
}
