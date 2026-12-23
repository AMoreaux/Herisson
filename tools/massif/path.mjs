export const clamp = (x, min, max) => Math.min(max, Math.max(min, x))
export const mix = (a, b, t) => a + (b - a) * t

export function route(points) {
  const d = [0]
  for (let i = 1; i < points.length; i++) {
    const [x, z] = points[i],
      [u, v] = points[i - 1]
    d.push(d[i - 1] + Math.hypot(x - u, z - v))
  }
  const length = d.at(-1)
  function at(m) {
    m = clamp(m, 0, length)
    let lo = 0,
      hi = d.length - 1
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (d[mid] <= m) lo = mid
      else hi = mid
    }
    const t = (m - d[lo]) / (d[hi] - d[lo])
    return points[lo].map((p, k) => mix(p, points[hi][k], t))
  }
  return { length, at }
}

export function field(buffer, step) {
  const data = new Uint16Array(buffer),
    n = Math.sqrt(data.length)
  if (!Number.isInteger(n) || n % 2 !== 1) throw Error('Grille de terrain invalide')
  return (x, z) => {
    const u = clamp(x / step + (n - 1) / 2, 0, n - 1),
      v = clamp(z / step + (n - 1) / 2, 0, n - 1)
    const i = Math.min(n - 2, Math.floor(u)),
      j = Math.min(n - 2, Math.floor(v)),
      k = j * n + i
    return 0.1 * mix(mix(data[k], data[k + 1], u - i), mix(data[k + n], data[k + n + 1], u - i), v - j)
  }
}

// A fixed world-space hash keeps detail in place on both forward and reverse walks.
export function noise(x, z, seed = 0) {
  let n = Math.imul(x, 1597334677) ^ Math.imul(z, 3812015801) ^ Math.imul(seed, 1103515245)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

export function distances(points, cx, cz, radius, step) {
  const side = (radius * 2) / step + 1
  const grid = new Float32Array(side * side).fill(4)
  for (const [x, z] of points) {
    if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) > radius + 4) continue
    const u = (x - cx + radius) / step,
      v = (z - cz + radius) / step
    for (let j = Math.max(0, Math.ceil(v - 4 / step)); j <= Math.min(side - 1, v + 4 / step); j++) {
      for (let i = Math.max(0, Math.ceil(u - 4 / step)); i <= Math.min(side - 1, u + 4 / step); i++) {
        const k = j * side + i
        grid[k] = Math.min(grid[k], Math.sqrt((i - u) ** 2 + (j - v) ** 2) * step)
      }
    }
  }
  return grid
}

// PlaneGeometry splits each quad along its bottom-left to top-right diagonal.
// Use the actual triangle under the rock, including the small surface relief.
export function surfaceY(positions, side, u, v) {
  const x = clamp(u, 0, side - 1),
    z = clamp(v, 0, side - 1)
  const i = Math.min(Math.floor(x), side - 2),
    j = Math.min(Math.floor(z), side - 2)
  const dx = x - i,
    dz = z - j,
    k = 3 * (j * side + i) + 1
  const a = positions[k],
    b = positions[k + 3 * side]
  const c = positions[k + 3 * side + 3],
    d = positions[k + 3]
  if (dx + dz <= 1) return a + (b - a) * dz + (d - a) * dx
  return c + (d - c) * (1 - dz) + (b - c) * (1 - dx)
}

// Resample only the chosen line or the local neighbourhood, not the whole map.
export function smooth(line) {
  const path = route(line)
  const count = Math.max(1, Math.floor(path.length * 2))
  const result = Array.from({ length: count + 1 }, (_, i) => path.at((i * path.length) / count))
  // Match the corridor preview's one-metre Gaussian filter. Retain junctions.
  const weights = Array.from({ length: 17 }, (_, i) => Math.exp(-((i - 8) ** 2) / 8))
  const sum = weights.reduce((a, b) => a + b)
  return result.map(([x, z], i) => {
    if (!i || i === count) return [x, z]
    let sx = 0,
      sz = 0
    for (let k = -8; k <= 8; k++) {
      const p = result[clamp(i + k, 0, count)]
      sx += p[0] * weights[k + 8]
      sz += p[1] * weights[k + 8]
    }
    return [sx / sum, sz / sum]
  })
}

export function network(paths) {
  const index = new Map(),
    cell = 128
  const key = (a, b) => a * 1000 + b
  paths.forEach((line, id) => {
    for (let i = 1; i < line.length; i++) {
      const [x, z] = line[i - 1],
        [u, v] = line[i]
      for (let a = Math.floor(Math.min(x, u) / cell); a <= Math.floor(Math.max(x, u) / cell); a++)
        for (let b = Math.floor(Math.min(z, v) / cell); b <= Math.floor(Math.max(z, v) / cell); b++) {
          const k = key(a, b)
          if (!index.has(k)) index.set(k, new Set())
          index.get(k).add(id)
        }
    }
  })
  const cache = new Map()
  function get(id) {
    if (!cache.has(id)) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value)
      cache.set(id, smooth(paths[id]))
    }
    return cache.get(id)
  }
  function around(x, z, radius = 45) {
    const ids = new Set()
    for (let a = Math.floor((x - radius) / cell); a <= Math.floor((x + radius) / cell); a++)
      for (let b = Math.floor((z - radius) / cell); b <= Math.floor((z + radius) / cell); b++)
        for (const id of index.get(key(a, b)) || []) ids.add(id)
    return [...ids]
  }
  function nearest(x, z, radius) {
    let best
    for (const id of around(x, z, radius)) {
      let meters = 0
      const points = get(id)
      for (let i = 0; i < points.length; i++) {
        const [u, v] = points[i]
        if (i) meters += Math.hypot(points[i - 1][0] - u, points[i - 1][1] - v)
        const gap = Math.hypot(x - u, z - v)
        if (gap <= radius && (!best || gap < best.gap)) best = { id, meters, gap, point: points[i] }
      }
    }
    return best
  }
  return {
    get,
    nearest,
    local(x, z) {
      const list = []
      for (const id of around(x, z))
        for (const p of get(id)) if (Math.abs(x - p[0]) < 43 && Math.abs(z - p[1]) < 43) list.push(p)
      return list
    },
  }
}
