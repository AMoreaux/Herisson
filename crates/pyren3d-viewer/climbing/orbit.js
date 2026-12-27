import * as THREE from "./three.js";
import { depthAt } from "./wall-mesh.js";

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const radians = Math.PI / 180;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const distance = 5.1;
const presets = {
  back: [-28, 10],
  profile: [-82, 5],
  eyes: [6, -19],
  void: [175, -18],
};

// Coordinates in metres, +Z up. Camera state never mutates the stance.
export function createOrbit() {
  const camera = new THREE.PerspectiveCamera(45, 1, .018, 160);
  camera.up.set(0, 0, 1);
  const target = new THREE.Vector3(), dir = new THREE.Vector3(), v = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  let w, h, ppm, yaw = 0, pitch = 0, goal = 0, elevation = 0, factor = 1;
  let mode = "back", firstPerson = false, focus, frozen, frame;
  preset("back");

  function preset(name) {
    mode = name;
    firstPerson = name === "eyes" || name === "void";
    const [x, y] = presets[name];
    goal = x * radians;
    elevation = y * radians;
    factor = 1;
    // A cut between an external and a head camera avoids passing through
    // the helmet. Rotations around the same pivot can interpolate safely.
    if (firstPerson || frame?.firstPerson) { yaw = goal; pitch = elevation; }
    frozen = null;
  }
  function turn(dx, dy) {
    mode = firstPerson ? "eyes" : "orbit";
    const speed = (firstPerson ? 2.45 : 4.8) / Math.max(300, Math.min(800, w));
    goal = yaw = wrap(goal + dx * speed);
    elevation = pitch = clamp(elevation + dy * speed, -1.47, 1.47);
  }
  function zoomBy(ratio) {
    const desired = factor * ratio;
    if (desired < .39) return false;
    factor = clamp(desired, .4, 2.4);
    return true;
  }
  function update(view, rig) {
    const { width, height, zoom, eye, dt, reducedMotion, dragging } = view;
    w = width;
    h = height;
    ppm = zoom * factor;
    const amount = !dt || reducedMotion || dt > .3 ? 1 : 1 - Math.exp(-13 * dt);
    yaw = wrap(yaw + amount * wrap(goal - yaw));
    pitch += amount * (elevation - pitch);
    const hip = rig.pose.hip;
    if (!dragging || !frozen) frozen = { ...hip };
    const center = frozen;
    if (firstPerson) {
      camera.near = .018;
      camera.fov = clamp((w < h ? 128 : 88) / factor, 42, 134);
      if (!dragging || !frame?.firstPerson) {
        camera.position.set(rig.head.x, rig.head.y - .082, rig.head.z + .04);
      }
      dir.set(Math.sin(yaw) * Math.cos(pitch), Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch));
      target.copy(camera.position).add(dir);
    } else {
      const side = clamp((Math.abs(wrap(yaw)) - .49) * 1.45, 0, 1);
      const aim = depthAt(0, eye) - .08;
      const y = view.input?.rope ? hip.y : aim + (center.y - aim) * side;
      focus = focus == null || !dt || reducedMotion ? y : focus + (y - focus) * amount;
      const follow = view.input?.rope ? Math.sign(hip.x) * Math.max(0, Math.abs(hip.x) - .34) : 0;
      target.set(center.x * side + follow * (1-side), focus, eye);
      const radius = distance / factor;
      // The external camera can orbit below the sloping scree bed. Cut
      // away nearby foreground rocks while retaining the whole arm span.
      camera.near = Math.max(.018, radius - 1.65);
      const angle = Math.max(pitch, Math.asin(clamp((.12 - eye) / radius, -1, 0)));
      const horizontal = radius * Math.cos(angle);
      camera.position.set(Math.sin(yaw) * horizontal, -Math.cos(yaw) * horizontal, radius * Math.sin(angle)).add(target);
      camera.fov = 2 * Math.atan(h / (2 * zoom * distance)) / radians;
      dir.subVectors(target, camera.position).normalize();
    }
    camera.aspect = w / h;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // From inside the rock, show a cutaway instead of hiding the climber.
    const incidence = dir.y + .22 * dir.x + .21 * dir.z;
    const cut = firstPerson ? 0 : clamp((.38 - incidence) / .42, 0, 1);
    frame = { firstPerson, cut, dir, target, yaw, pitch };
    return frame;
  }
  function project(p) {
    v.set(p.x, p.y, p.z).project(camera);
    if (v.z > 1 || v.z < -1) return { x: Infinity, y: Infinity };
    return { x: (v.x + 1) * w / 2, y: (1 - v.y) * h / 2 };
  }
  // Find the crossing of the sight line and the measured surface. Ray
  // marching the height field avoids testing a quarter million triangles
  // at each pointer event. It also works from the back in cutaway view.
  function onWall(p) {
    ray.setFromCamera({ x: p.x / w * 2 - 1, y: 1 - p.y / h * 2 }, camera);
    const { origin, direction } = ray.ray;
    const mid = Math.max(0, v.subVectors(target, origin).dot(direction));
    const at = t => {
      ray.ray.at(t, v);
      return v.y - depthAt(v.x, v.z);
    };
    let a = Math.max(.01, mid - 2.6), left = at(a), nearest = a, gap = Infinity;
    for (let b = a + .04; b <= mid + 2.6; b += .04) {
      const right = at(b);
      if (Math.abs(right) < gap) { gap = Math.abs(right); nearest = b; }
      if (left * right <= 0) {
        for (let i = 0; i < 10; i++) {
          const m = (a + b) / 2;
          if (left * at(m) > 0) a = m;
          else b = m;
        }
        nearest = (a + b) / 2;
        gap = 0;
        break;
      }
      a = b;
      left = right;
    }
    ray.ray.at(nearest, v);
    return { x: v.x, y: -.05, z: v.z, miss: gap > .05 };
  }
  function shiftDelta(a, b) {
    const sign = Math.cos(yaw) < 0 ? -1 : 1;
    return { x: sign * (b.x - a.x) / ppm, z: (a.y - b.y) / ppm };
  }
  return { camera, preset, turn, update, project, onWall, shiftDelta, zoomBy,
    moving: () => Math.abs(wrap(goal - yaw)) + Math.abs(elevation - pitch) > .001,
    get firstPerson() { return firstPerson; }, get mode() { return mode; },
    get azimuth() { return (Math.round(yaw / radians) + 360) % 360; },
  };
}
