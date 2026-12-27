import * as THREE from "./three.js";
import { depthAt } from "./wall-mesh.js";

// Scenery outside the scanned rectangle is illustrative. No surfaces
// generated here take part in picking, hold selection or anchor placement.
export function approach(scene, texture) {
  let seed = 552;
  const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  const { sin, cos } = Math;
  const sky = new THREE.SphereGeometry(88, 64, 40);
  // Match Blender's panoramic camera. u=.5 looks down the valley (-Y).
  sky.rotateX(Math.PI / 2);
  sky.rotateZ(-Math.PI / 2);
  const horizon = new THREE.Mesh(sky, new THREE.MeshBasicMaterial({
    side: THREE.BackSide, map: texture("assets/climbing/sky-zirben.webp"), fog: false, depthWrite: false,
  }));
  horizon.renderOrder = -1;
  horizon.scale.x = -1;
  scene.add(horizon);
  const clamp = x => Math.min(1, Math.max(0, x));
  const path = (x, y) => Math.abs(x + .52 * sin(.83 * y) + .21 * sin(y * 1.77));
  const moss = (x, y) => clamp(.54 + .32 * sin(2 * x + 1.7 * y)
    + .34 * cos(4 * y - 1.315 * x) + .16 * sin(x * 6 + y * 5));

  function level(x, y) {
    // At the left edge the lowest LiDAR return is 1.1 m above the path.
    // The scree bed climbs underneath it, leaving the central route clear.
    const bank = clamp((-x - 2.31) * .68) * clamp(.84 + 1.12 * y - .06 * sin(3 * x));
    const apron = clamp(Math.abs(x) - .88) * clamp(.67 + .31 * y);
    const rocks = .12 * sin(x * 2.76 - y * .72) + .073 * cos(x * 4.1 + y * 4.5);
    const ruts = .024 * sin(8 * x + 1.26 * y) + .013 * sin(13 * y - 5 * x);
    const hollow = -.035 - .043 * Math.max(0, -y - 2.2) ** 1.77;
    return hollow + bank * (1.42 + rocks) + apron * (.128 + rocks)
      + ruts * (.23 + .77 * clamp(path(x, y))) + .02 * sin(y * 3);
  }

  // Concentrate vertices around the overhang and let the apron curl down
  // towards the forest. Coordinates are also used for contact occlusion.
  const extent = n => n ** 3 * Math.abs(n);
  const xs = Array.from({ length: 197 }, (_, i) => {
    const t = i / 98 - 1;
    return 3.8 * t + 15 * extent(t);
  });
  const ys = Array.from({ length: 135 }, (_, i) => {
    const t = (i - 86) / 86;
    return 5.4 * t + 15 * extent(t);
  });
  const ground = new THREE.PlaneGeometry(1, 1, xs.length - 1, ys.length - 1);
  const { position, uv } = ground.attributes;
  const tints = new Float32Array(3 * position.count);
  const shadow = new Float32Array(position.count).fill(1);
  xs.forEach((x, i) => {
    const foot = depthAt(x, 0);
    ys.forEach((y, j) => {
      const k = (ys.length - j - 1) * xs.length + i;
      const wear = clamp(1.43 * path(x, y) - .81 + .25 * rand());
      const hue = 1.12 - wear * (.19 + .27 * moss(x, y)) + .18 * rand();
      const grit = (rand() - .5) * (.009 + .037 * wear);
      position.setXYZ(k, x, y, level(x, y) + grit);
      uv.setXY(k, x / 1.8 + .044 * sin(1.81 * y), y / 1.8 + .061 * sin(2.42 * x));
      const lichen = wear * moss(x, y);
      tints.set([hue * (1 - .27 * lichen), hue * (1 + .11 * lichen), hue * (1 - .39 * lichen)], k * 3);
      shadow[k] -= .68 * clamp(5 - Math.abs(x)) * clamp(1 - Math.abs(y - foot) / .56) ** 2;
    });
  });
  function occlude(x, y, width, length, strength) {
    for (let i = 0; i < xs.length && xs[i] < x + width; i++) {
      if (xs[i] < x - width) continue;
      for (let j = 0; j < ys.length && ys[j] < y + length; j++) {
        if (ys[j] < y - length) continue;
        const k = (ys.length - j - 1) * xs.length + i;
        const d = ((xs[i] - x) / width) ** 2 + ((ys[j] - y) / length) ** 2;
        shadow[k] = Math.min(shadow[k], 1 - strength * clamp(1 - d) ** 2);
      }
    }
  }

  const granite = texture("assets/climbing/granite.webp");
  granite.wrapS = THREE.MirroredRepeatWrapping;
  granite.wrapT = THREE.RepeatWrapping;
  horizon.backing = bedrock(granite);
  scene.add(horizon.backing);
  const mineral = new THREE.MeshLambertMaterial({ map: granite, vertexColors: true });
  const piece = new THREE.Object3D();
  const color = new THREE.Color();
  // One draw call per shape. Each form has different fracture planes and
  // a darker underside, with its own patch of the stone texture.
  for (let kind = 0; kind < 6; kind++) {
    const large = kind < 3;
    const shape = new THREE.SphereGeometry(1, large ? 14 : 7, large ? 9 : 5);
    shape.rotateX(Math.PI / 2);
    const p = shape.attributes.position;
    const base = [];
    for (let j = 0; j < p.count; j++) {
      const x = p.getX(j), y = p.getY(j), z = p.getZ(j);
      const plane = Math.max(.84, .93 * x + .62 * y + .33 * z, -.71 * x - .24 * y - z,
        .96 * z - .39 * x, .34 * x - y - .45 * z);
      const norm = (x ** 4 + y ** 4 + z ** 4) ** .25;
      const r = (.93 + .088 * sin(4 * x + 2 * y + 3 * z + kind) + .046 * sin(6 * y - 7 * z)) / (plane * norm);
      p.setXYZ(j, r * x + z * (.19 + .19 * sin(kind)), r * y, r * z);
      const tex = shape.attributes.uv;
      tex.setXY(j, tex.getX(j) * .96, .41 + .17 * sin(kind) + .194 * tex.getY(j));
      const light = (.27 + .84 * clamp(.47 + .96 * z)) * (.84 + .18 * sin(5 * x - 6 * z + kind));
      base.push(light, light, light);
    }
    shape.setAttribute("color", new THREE.Float32BufferAttribute(base, 3));
    shape.computeVertexNormals();
    const stones = new THREE.InstancedMesh(shape, mineral, large ? 54 : 175);
    for (let j = 0; j < stones.count; j++) {
      const near = j % 3 === 0;
      const x = (rand() - .5) * (near ? 10 : 24);
      const y = near ? depthAt(x, 0) - .19 - rand() * .94 : 2.1 - rand() * 14;
      const verge = clamp((path(x, y) - .53) * 1.77);
      const clearance = clamp((Math.abs(x) - .91) * 1.32);
      const side = clamp(.68 + .52 * y) + .24 * clamp(Math.abs(x) - 5);
      const size = large ? (.15 + (.23 + .51 * side) * rand() ** 2)
        * (.1 + .9 * clearance * verge) : .018 + .083 * rand();
      const h = size * (.39 + .49 * rand());
      piece.position.set(x, y, level(x, y) - .29 * h);
      piece.rotation.set(.37 * (rand() - .5), .43 * (rand() - .5), rand() * 6.28);
      piece.scale.set(size, size * (.49 + .47 * rand()), h);
      piece.updateMatrix();
      stones.setMatrixAt(j, piece.matrix);
      const tint = .46 + rand() * .7;
      stones.setColorAt(j, color.setRGB(tint, tint * (.88 + .17 * rand()), tint * (.8 + .27 * rand())));
      occlude(x, y, 1.76 * size, 1.45 * size, .87);
    }
    stones.instanceColor.needsUpdate = stones.instanceMatrix.needsUpdate = true;
    stones.receiveShadow = true;
    stones.castShadow = large;
    scene.add(stones);
  }

  // Tufts of dry alpine sedge with bent blades and shaded bases.
  const blades = [], colors = [], indices = [];
  for (let i = 0; i < 2700; i++) {
    const x = (rand() - .5) * 20, y = 1.4 - rand() * 14;
    const patch = moss(x, y);
    if (path(x, y) < .68 + .52 * rand() || patch < .32 * rand()) continue;
    const z = level(x, y) - .021;
    const stem = .06 + (.052 + .093 * rand()) * patch;
    const dry = clamp(.81 - .59 * patch + .42 * (rand() - .5));
    occlude(x, y, stem, stem, .43);
    for (let j = 0; j < 8; j++) {
      const a = rand() * 6.28, dx = sin(a), dy = cos(a);
      const w = .003 + .005 * rand();
      const r = (.26 + .84 * rand()) * stem;
      const h = stem * (.46 + .74 * rand());
      const k = blades.length / 3;
      const light = .71 + .53 * rand();
      for (const [t, side, tint] of [[0,-1,.16], [0,1,.16], [.51,-.62,.73], [.51,.62,.73], [1,0,1.3]]) {
        const d = (.13 + t ** 1.6) * r;
        blades.push(x + dx * d + dy * w * side, y + dy * d - dx * w * side, z + h * t * (1.44 - .55 * t));
        const l = tint * light;
        colors.push(l * (.084 + .35 * dry), l * (.118 + .17 * dry), l * (.047 + .075 * dry));
      }
      indices.push(k, k+1, k+2, k+1, k+3, k+2, k+2, k+3, k+4);
    }
  }
  const grass = new THREE.BufferGeometry();
  grass.setAttribute("position", new THREE.Float32BufferAttribute(blades, 3));
  grass.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  grass.setIndex(indices);
  grass.computeVertexNormals();
  const sedge = new THREE.Mesh(grass, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  sedge.receiveShadow = true;
  scene.add(sedge);

  for (let i = 0; i < tints.length; i++) tints[i] *= shadow[Math.floor(i / 3)];
  ground.setAttribute("color", new THREE.BufferAttribute(tints, 3));
  ground.computeVertexNormals();
  const grit = texture("assets/climbing/scree.webp");
  grit.wrapS = grit.wrapT = THREE.RepeatWrapping;
  const floor = new THREE.Mesh(ground, new THREE.MeshLambertMaterial({ map: grit, vertexColors: true }));
  floor.receiveShadow = true;
  scene.add(floor);
  return horizon;
}

// Sides and back of the outcrop. The camera can section this closed mesh
// independently of the surveyed triangles. No interaction samples it.
function bedrock(granite) {
  const shape = new THREE.BoxGeometry(11.9, 1, 10.6, 108, 32, 96);
  const { position, uv, normal } = shape.attributes;
  const colors = new Float32Array(3 * position.count);
  const { sin, cos, abs, max, min } = Math;
  const clamp = x => min(1, max(0, x));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), t = position.getY(i) + .5;
    const edge = clamp((abs(x) - 4.5) / 1.45);
    const influence = max(edge, clamp(t * 3));
    const h = position.getZ(i) + 4.1;
    const ridge = .23 * cos(1.47 * x + 3 * t) + .082 * sin(x * 4.38 + 2.24 * t);
    const z = h + clamp((h - 8.7) * 1.36) * (ridge - influence * (.41 + .78 * edge));
    // Keep behind the scan even at breaks where the sampled height field
    // turns abruptly. The bevel around the perimeter follows the same datum.
    // The upper left shoulder has a sharp offset above the dihedral.
    const inset = .096 + .39 * clamp(-x - 3.06) * clamp(z - 5.94);
    const near = max(depthAt(x, z), depthAt(x - .06, z), depthAt(x + .06, z),
      depthAt(x, z - .06), depthAt(x, z + .06)) + inset;
    const folds = .214 * sin(1.98 * z + 1.41 * x - 5 * t) + .11 * sin(2 * x - 5.38 * z + 3 * t)
      + .058 * cos(8.76 * x + z * 3.1 + 4 * t) + .033 * sin(z * 17 + 3.9 * x - 6 * t);
    const joint = abs(sin(1.53 * z + .35 * sin(3 * x + 4.4 * t) + .28 * x));
    const relief = folds + .174 * clamp(1 - 4.1 * joint);
    const far = 4.83 - edge * edge * 1.93 + .48 * cos(x + z * .68) - relief;
    const y = near + (far - near) * t + edge * (1 - t) * (edge * .92 + relief);
    const wing = x + edge * Math.sign(x) * (.36 * sin(t * Math.PI) - relief - .32 * t);
    position.setXYZ(i, wing, y, z);
    const side = abs(normal.getX(i));
    const cap = abs(normal.getZ(i));
    uv.setXY(i, uv.getX(i) * (2.79 - 1.47 * side), uv.getY(i) * (.87 - .48 * cap));
    const light = (.42 + .41 * clamp(influence * 2)) * (.68 + .34 * clamp(4 * joint) - .29 * folds);
    colors.set([.95 * light, .93 * light, light], 3 * i);
  }
  shape.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  shape.computeVertexNormals();
  const rock = new THREE.Mesh(shape, new THREE.MeshLambertMaterial({
    map: granite, vertexColors: true, side: THREE.DoubleSide,
  }));
  rock.name = "Zirbenwald · contours";
  rock.receiveShadow = true;
  return rock;
}
