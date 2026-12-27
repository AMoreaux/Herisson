import * as THREE from "./three.js";
import { createRig } from "./rig.js";
import { createAnatomy, moveBelt, spatialGoals } from "./anatomy.js";
import { createOrbit } from "./orbit.js";
import { createWallMesh, depthAt } from "./wall-mesh.js";
import { approach } from "./approach.js";
import { ropeCurve, ropePass, ropeSteps } from "./climber.js";

const point = (p, gap) => ({ x: p.x, y: depthAt(p.x, p.z) - gap, z: p.z });

// In the head camera a palm can span more pixels than the entire
// hit area of a hold. Accept a grab anywhere along the visible glove
// or shoe, while retaining the fingertip for picking a new hold.
export function memberAt(pose, project, p, radius) {
  let best;
  function segment(key, start, end) {
    const a = project(start), b = project(end);
    if (!Number.isFinite(a.x + b.x)) return;
    const x = b.x - a.x, y = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x-a.x)*x + (p.y-a.y)*y) / (x*x + y*y || 1)));
    const d = Math.hypot(p.x - a.x - x*t, p.y - a.y - y*t);
    if (d < radius) { radius = d; best = key; }
  }
  for (const l of pose.limbs) {
    segment(l.prefix + "h", l.wrist, l.hand);
    segment(l.prefix + "f", l.ankle, pose.pose[l.prefix + "f"]);
  }
  return best;
}

// Keep the scan in the foreground at grazing angles. From within the
// boulder, dissolve it around the climber but retain the ledges beneath
// the shoes. The noise texture adds grain only, never pickable geometry.
function rockSurface(material, granite) {
  const reveal = { value: 0 };
  const feet = { value: new THREE.Vector4() };
  material.side = THREE.DoubleSide;
  material.forceSinglePass = true;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { reveal, feet, granite: { value: granite } });
    shader.vertexShader = "varying vec3 rockPosition;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\n rockPosition = position;");
    shader.fragmentShader = `
      varying vec3 rockPosition;
      uniform sampler2D granite;
      uniform float reveal;
      uniform vec4 feet;
    ` + shader.fragmentShader.replace("#include <map_fragment>", `
      #include <map_fragment>
      vec2 uvRock = rockPosition.xz + rockPosition.y * vec2(.37, -.33);
      float grain = texture2D(granite, uvRock * 1.24).g;
      float closeup = 1.0 - smoothstep(.3, 3.0, length(vViewPosition));
      diffuseColor.rgb *= clamp(.71 + 1.5 * grain, .45, 1.75);
      diffuseColor.rgb *= mix(1., .42 + 2.85 * texture2D(granite, uvRock * 4.93).g, closeup);
      float u = smoothstep(-.25, .25, rockPosition.x - .5 * (feet.x + feet.z));
      float ledge = mix(feet.y, feet.w, u) + .25 * (grain - .21);
      float above = smoothstep(-.12, .095, rockPosition.z - ledge);
      diffuseColor.a *= mix(1., .84 - .775 * above, reveal);
    `);
  };
  return (pose, cut) => {
    reveal.value = cut;
    const { lf, rf } = pose;
    feet.value.set(lf.x, lf.z, rf.x, rf.z);
  };
}

// A single continuous tube for all clipped spans. The frame is transported
// along the line so vertical sections and the bottom of a bight never flip.
function climbingLine(scene) {
  const sides = 8, stride = sides + 1;
  // Allow for older saves with more clips than today's largest rack.
  function buffer(sections) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]]) {
      const attribute = new THREE.BufferAttribute(new Float32Array((sections + 1) * stride * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    const index = [];
    for (let i = 0; i < sections; i++) {
      for (let j = 0; j < sides; j++) {
        const k = i * stride + j;
        index.push(k, k + 1, k + stride, k + 1, k + 1 + stride, k + stride);
      }
    }
    geometry.setIndex(index);
    return geometry;
  }
  // Opposing diagonal yarns and the contrasting tracer repeat by metres,
  // independent of how many segments are currently in the camera frustum.
  const data = new Uint8Array(32 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
    const a = (x + y) % 16, b = (64 + x - y) % 8;
    const thread = a < 3 && b < 5 ? [95, 55, 39] : b < 2 ? [255, 215, 126] : [255, 112, 23];
    data.set([...thread, 255], 4 * (32 * y + x));
  }
  const weave = new THREE.DataTexture(data, 32, 64);
  weave.colorSpace = THREE.SRGBColorSpace;
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping;
  weave.magFilter = THREE.LinearFilter;
  weave.minFilter = THREE.LinearMipmapLinearFilter;
  weave.generateMipmaps = true;
  weave.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ map: weave, roughness: .86 });
  const line = new THREE.Mesh(buffer(4 * ropeSteps), material);
  line.name = "Corde";
  line.frustumCulled = false;
  line.castShadow = line.receiveShadow = true;
  // A short, doubled knot at the front of the harness.
  const turns = [[0,0,0],[.012,0,.012],[.009,.013,.028],[-.008,.012,.036],
    [-.013,-.006,.025],[.006,-.013,.018],[.014,.001,.031],[-.003,.009,.048],[-.01,.003,.075]];
  const eye = new THREE.CatmullRomCurve3(turns.map(p => new THREE.Vector3(...p)));
  const knot = new THREE.Mesh(new THREE.TubeGeometry(eye, 32, .0052, 6), material);
  knot.castShadow = true;
  // Loose overlapping coils lie on the approach, with the top turn at
  // the exact point where the first moving span starts.
  const turnsOnGround = Array.from({ length: 77 }, (_, i) => {
    const a = i * Math.PI / 6, r = .16 + .035 * Math.sin(.58 * a);
    return new THREE.Vector3(-.31 + r * Math.sin(a) * 1.24 + .043 * Math.sin(.31 * a),
      -1 + r * Math.cos(a), .02 - .00068 * i + .009 * Math.sin(1.43 * a));
  });
  const coils = new THREE.CatmullRomCurve3(turnsOnGround);
  const reserve = new THREE.Mesh(new THREE.TubeGeometry(coils, 168, .0058, 6), material);
  reserve.receiveShadow = reserve.castShadow = true;
  scene.add(line, knot, reserve);
  const tangent = new THREE.Vector3(), side = new THREE.Vector3(), across = new THREE.Vector3();
  const axis = new THREE.Vector3(0, 0, 1);
  return points => {
    reserve.visible = line.visible = knot.visible = points.length > 1;
    if (!line.visible) return;
    if (points.length * stride > line.geometry.attributes.position.count) {
      line.geometry.dispose();
      line.geometry = buffer(2 * (points.length - 1));
    }
    const { geometry } = line;
    const { position, normal, uv } = geometry.attributes;
    let length = 0;
    side.set(1, 0, 0);
    for (let i = 0; i < points.length; i++) {
      const p = points[i], prev = points[i - 1] ?? p, next = points[i + 1] ?? p;
      tangent.subVectors(next, prev);
      if (tangent.lengthSq() < 1e-12) tangent.subVectors(next, p);
      if (tangent.lengthSq() < 1e-12) tangent.copy(axis);
      tangent.normalize();
      if (Math.abs(side.dot(tangent)) > .999) {
        side.set(0, 1, 0);
        if (Math.abs(tangent.y) > .999) side.set(1, 0, 0);
      }
      across.crossVectors(tangent, side).normalize();
      side.crossVectors(across, tangent);
      length += Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      for (let j = 0; j <= sides; j++) {
        const a = j * Math.PI * 2 / sides, c = Math.cos(a), s = Math.sin(a);
        const x = c * side.x + s * across.x, y = c * side.y + s * across.y, z = c * side.z + s * across.z;
        const k = i * stride + j;
        position.setXYZ(k, p.x + .0058 * x, p.y + .0058 * y, p.z + .0058 * z);
        normal.setXYZ(k, x, y, z);
        uv.setXY(k, j / sides, length * 12);
      }
    }
    geometry.setDrawRange(0, (points.length - 1) * sides * 6);
    position.needsUpdate = normal.needsUpdate = uv.needsUpdate = true;
    knot.position.copy(points.at(-1));
    knot.quaternion.setFromUnitVectors(axis, tangent.negate());
  };
}

function hardware(scene, rig) {
  const pack = rig.root.getObjectByName("pack").clone();
  const pins = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xb9c4c6, metalness: .48, roughness: .36 });
  const orange = new THREE.MeshStandardMaterial({ color: 0xff932d, metalness: .25 });
  const sling = new THREE.MeshStandardMaterial({ color: 0x174352 });
  const gate = new THREE.TorusGeometry(.025, .005, 6, 14);
  // Bent spine and broader lower basket. Leave room inside the curve
  // for both 11.6 mm strands to turn around the lower aluminium bar.
  const spine = [[.014,.021],[.005,.036],[-.013,.033],[-.018,.001],
    [-.021,-.021],[-.013,-.035],[.007,-.037],[.022,-.032],[.021,-.018]];
  const rail = new THREE.CatmullRomCurve3(spine.map(([x, z]) => new THREE.Vector3(x, 0, z)));
  const basket = new THREE.TubeGeometry(rail, 22, .0057, 6);
  const wire = new THREE.CylinderGeometry(.004, .004, .044, 6);
  const plate = new THREE.CylinderGeometry(.026, .029, .054, 10);
  const strap = new THREE.BoxGeometry(.019, .01, .098);
  const drawLine = climbingLine(scene);
  const belt = rig.root.getObjectByName("harness");
  function add(parent, shape, material, y, z) {
    const piece = new THREE.Mesh(shape, material);
    piece.castShadow = true;
    parent.add(piece);
    piece.position.set(0, y, z);
    return piece;
  }
  scene.add(pack, pins);
  return function update(state, pose, rope) {
    pack.visible = !!state.bag;
    if (pack.visible) {
      pack.position.copy(point(state.bag, .21));
      for (const child of pack.children) child.visible = state.gear.sleep !== "none";
    }
    const line = [{ x: -.31, y: -.84, z: .02 }];
    function connect(end, lead) {
      const path = ropeCurve(line.at(-1), end, { route: state.route, rope }, lead);
      for (let i = 1; i < path.length - 1; i++) {
        const p = path[i];
        // Keep the sheath outside convex rock lips, never move an endpoint.
        p.y = Math.min(p.y, depthAt(p.x, p.z) - .012);
        line.push(p);
      }
      line.push(end);
    }
    for (const [i, anchor] of state.anchors.entries()) {
      if (!pins.children[i]) {
        const pin = new THREE.Group();
        pins.add(pin);
        add(pin, plate, metal, -.019, 0);
        add(pin, gate, metal, -.054, -.022).rotation.x = Math.PI / 2;
        add(pin, strap, sling, -.058, -.073);
        add(pin, basket, orange, -.07, -.134);
        const latch = add(pin, wire, metal, -.07, -.133);
        latch.position.x = .0175;
        latch.rotation.set(Math.PI / 2, 0, .18);
      }
      const pin = pins.children[i];
      pin.position.copy(point(anchor, 0));
      if (anchor.clipped) {
        const gate = ropePass(anchor);
        gate.y += pin.position.y;
        connect(gate, false);
      }
    }
    if (line.length > 1) {
      const tie = pose.tieIn ?? new THREE.Vector3(0, .138, .071).applyQuaternion(belt.quaternion).add(belt.position);
      connect(tie, true);
    }
    pins.children.forEach((pin, i) => { pin.visible = i < state.anchors.length; });
    drawLine(line);
  };
}

export function createCrag(owner, source, onLoss) {
  const canvas = owner.ownerDocument.createElement("canvas");
  canvas.className = "bw-webgl";
  canvas.setAttribute("aria-hidden", "true");
  canvas.hidden = true;
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (!context) return null;
  // Full-resolution PCF on a CPU rasterizer can stall input for seconds.
  // Limit only the render targets. Picking and IK still use CSS pixels
  // and the unmodified scan in every camera view.
  const info = context.getExtension("WEBGL_debug_renderer_info");
  const software = info && /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(
    context.getParameter(info.UNMASKED_RENDERER_WEBGL));
  const pixelBudget = software ? 180000 : 1700000;
  const renderer = new THREE.WebGLRenderer({ canvas, context });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = software ? THREE.BasicShadowMap : THREE.PCFShadowMap;
  renderer.localClippingEnabled = true;
  renderer.setClearColor(0xa6c8d3);
  const scene = new THREE.Scene();
  const loader = new THREE.TextureLoader();
  let idleFrame;
  const texture = url => {
    const image = loader.load(url, () => { idleFrame = undefined; });
    image.colorSpace = THREE.SRGBColorSpace;
    if (!software) image.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return image;
  };
  const wall = createWallMesh(texture(source.src));
  const slice = new THREE.Plane(new THREE.Vector3(0, 0, 1), 20);
  wall.material.transparent = true;
  wall.material.alphaTest = .01;
  wall.castShadow = false; // The scan already contains the cliff's own baked shadows.
  const orbit = createOrbit();
  const rig = createRig();
  const sky = approach(scene, texture);
  const rock = rockSurface(wall.material, sky.backing.material.map);
  sky.backing.material.clippingPlanes = [slice];
  sky.backing.material.transparent = true;
  sky.backing.material.alphaTest = .01;
  const kit = hardware(scene, rig);
  const sun = new THREE.DirectionalLight(0xffe6c6, 2.4);
  sun.castShadow = true;
  const shadowSize = software ? 256 : 1024;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(sun.shadow.camera, { left: -1.65, right: 1.65, top: 1.65, bottom: -1.65, near: .4, far: 11 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00024;
  sun.shadow.normalBias = .008;
  const fill = new THREE.HemisphereLight(0xe4f0ff, 0xe7c2a8, 1.82);
  fill.position.set(0, -.1, 1);
  const rim = new THREE.DirectionalLight(0xbde4ff, .78);
  rim.position.set(3, 1, 2);
  const torch = new THREE.SpotLight(0xffedcd, 0, 6, .84, .63, 1.65);
  scene.add(wall, rig.root, sun, sun.target, fill, rim, torch, torch.target);
  const sample = createAnatomy();
  let state, pose, loose, endpoint;

  function project(p) {
    if (state?.rope && Object.values(pose.pose).includes(p)) return orbit.project(p);
    if (loose && (p === endpoint || p === pose.pose[loose])) return orbit.project(pose.pose[loose]);
    if (p === state?.hip || p.y < -.18 && !p.id) return orbit.project(pose.pose.hip);
    return orbit.project(point(p, p === state?.bag ? .21 : p.id ? 0 : .045));
  }
  function gateAt(anchors, p, radius) {
    return anchors.find(anchor => {
      const gate = ropePass(anchor);
      gate.y += depthAt(anchor.x, anchor.z);
      const pos = orbit.project(gate);
      return Math.hypot(pos.x - p.x, pos.y - p.y) < radius;
    });
  }
  function draw(view) {
    const { goals, model, input, dt, time, width, height, light } = view;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(pixelBudget / (width * height)));
    if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
      renderer.setSize(Math.floor(width * ratio), Math.floor(height * ratio), false);
    }
    state = model;
    loose = input.loose;
    endpoint = goals[loose];
    const spatial = spatialGoals(goals, loose, input.dynamics?.reach, input.rope);
    const grip = loose && loose === input.limb ? 0 : input.balance?.grip;
    const params = { ...input, firstPerson: orbit.firstPerson, grip };
    pose = sample(spatial, model, params, dt, time);
    const { cut, dir, target } = orbit.update({ ...view, reducedMotion: input.reducedMotion,
      dragging: input.dragging }, pose);
    // With animations reduced, the camera and skeleton can stay still
    // for minutes. Keep sampling physics and picking, but don't queue
    // identical draws of the scan behind an expensive software frame.
    const fixed = software && input.reducedMotion && !input.dragging && !input.loose && !input.rope;
    const frame = fixed ? JSON.stringify([canvas.width, canvas.height, orbit.camera.matrixWorld.elements,
      orbit.camera.fov, orbit.firstPerson, pose, model.gear, model.bag, model.anchors, light]) : undefined;
    const points = { ...pose.pose, hip: goals.hip };
    if (fixed && !view.reset && frame === idleFrame) return points;
    idleFrame = frame;
    rig.update(pose, model, params);
    kit(model, pose, input.rope);
    rock(pose.pose, cut);
    sky.backing.visible = cut < 1;
    sky.backing.material.opacity = 1 - cut;
    slice.normal.copy(dir);
    slice.constant = -dir.dot(target) + (orbit.firstPerson ? 3 : .22 + 2.5 * (1 - cut) ** 4);
    const hip = pose.pose.hip;
    sun.target.position.set(hip.x, hip.y, hip.z + .12);
    sun.position.copy(sun.target.position).add(new THREE.Vector3(-3 * light.x, -3.4, 3 * light.y));
    sun.intensity = 2.55 * light.density;
    fill.intensity = 1.92 - 1.65 * light.darkness;
    rim.intensity = .75 * light.density;
    sky.material.color.setScalar(1 - .964 * light.darkness);
    sky.position.copy(orbit.camera.position);
    torch.intensity = state.gear.lamp ? .73 * light.darkness : 0;
    torch.position.copy(pose.head);
    torch.target.position.copy(pose.head).add(new THREE.Vector3(.2 * pose.look, 1, .2 * pose.pitch));
    renderer.render(scene, orbit.camera);
    return points;
  }
  function destroy() {
    canvas.removeEventListener("webglcontextlost", onLoss);
    const used = new Set([sun.shadow]);
    scene.traverse(item => {
      if (item.geometry) used.add(item.geometry);
      if (item.skeleton) used.add(item.skeleton);
      if (item.material) used.add(item.material);
      if (item.material?.map) used.add(item.material.map);
    });
    for (const resource of used) resource.dispose();
    renderer.dispose();
    canvas.remove();
  }
  canvas.addEventListener("webglcontextlost", onLoss);
  owner.after(canvas);
  return { canvas, draw, project, orbit, gateAt, moveBelt, destroy,
    memberAt: (p, radius) => pose && memberAt(pose, orbit.project, p, radius),
  };
}
