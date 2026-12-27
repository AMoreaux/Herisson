import * as THREE from "./three.js";
import { columns, rows, depths, coverage } from "./wall-mesh-data.js";

const width = columns.length;
const height = rows.length;
const mask = atob(coverage);

function decode() {
  const values = new Int16Array(width * height);
  const bytes = atob(depths);
  let mm = 0, cursor = 0;
  for (let k = 0; k < values.length; k++) {
    const delta = bytes.charCodeAt(cursor++);
    if (delta === 128) {
      mm = bytes.charCodeAt(cursor++) | (bytes.charCodeAt(cursor++) << 8);
      if (mm >= 32768) mm -= 65536;
    } else mm += delta < 128 ? delta : delta - 256;
    values[k] = mm;
  }
  return values;
}

const depth = decode();

// Use the shorter 3D diagonal to preserve sharp edges. Both geometry and
// depth queries must agree even on a twisted, non-planar quad.
function rising(k) {
  return Math.abs(depth[k] - depth[k + width + 1]) <= Math.abs(depth[k + 1] - depth[k + width]);
}

function interval(axis, value) {
  let a = 0, b = axis.length - 1;
  while (b > a + 1) {
    const mid = (a + b) >>> 1;
    if (axis[mid] <= value) a = mid;
    else b = mid;
  }
  return a;
}

// Local metres, +Y into the wall. Interpolate continuously on the actual
// triangles. Missing areas retain a bounded estimate for animation only.
// Placement of anchors still requires the separate survey coverage test.
export function depthAt(x, z) {
  const u = Math.min(450, Math.max(-450, 100 * x));
  const v = Math.min(920, Math.max(-120, 100 * z));
  const i = interval(columns, u), j = interval(rows, v);
  const s = (u - columns[i]) / (columns[i + 1] - columns[i]);
  const t = (v - rows[j]) / (rows[j + 1] - rows[j]);
  const k = j * width + i;
  const a = depth[k], b = depth[k + 1], c = depth[k + width], d = depth[k + width + 1];
  if (rising(k)) {
    return (s >= t ? a*(1-s) + b*(s-t) + d*t : a*(1-t) + c*(t-s) + d*s) / 1000;
  }
  return (s+t <= 1 ? a*(1-s-t) + b*s + c*t : b*(1-t) + c*(1-s) + d*(s+t-1)) / 1000;
}

export function createWallMesh(texture) {
  const positions = new Float32Array(depth.length * 3);
  const uvs = new Float32Array(depth.length * 2);
  const indices = new Uint32Array(6 * (width - 1) * (height - 1));
  // Skip vertices belonging solely to holes in the scan.
  const ids = new Int32Array(depth.length).fill(-1);
  let count = 0, end = 0;
  function vertex(k, i, j) {
    if (ids[k] >= 0) return ids[k];
    const x = columns[i], z = rows[j];
    positions[3 * count] = x / 100;
    positions[3 * count + 1] = depth[k] / 1000;
    positions[3 * count + 2] = z / 100;
    uvs[2 * count] = (x + 450) / 900;
    uvs[2 * count + 1] = (z + 120) / 1040;
    ids[k] = count;
    return count++;
  }

  for (let j = 0; j < height - 1; j++) {
    for (let i = 0; i < width - 1; i++) {
      const q = j * (width - 1) + i;
      if (!(mask.charCodeAt(q >> 3) & (128 >> (q & 7)))) continue;
      const k = j * width + i;
      const a = vertex(k, i, j), b = vertex(k + 1, i + 1, j);
      const c = vertex(k + width, i, j + 1), d = vertex(k + width + 1, i + 1, j + 1);
      // Counterclockwise in XZ, so the outward normal points towards -Y.
      const diagonal = rising(k);
      indices[end++] = a;
      indices[end++] = b;
      indices[end++] = diagonal ? d : c;
      indices[end++] = diagonal ? a : b;
      indices[end++] = d;
      indices[end++] = c;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions.subarray(0, 3 * count), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs.subarray(0, 2 * count), 2));
  geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0, end), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const material = new THREE.MeshStandardMaterial({
    map: texture, roughness: .88, metalness: 0, alphaTest: .5,
    side: THREE.FrontSide, shadowSide: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Zirbenwald · David";
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
