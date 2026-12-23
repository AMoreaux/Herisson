import { field, mix } from './path.mjs'
import * as T from './node_modules/three/build/three.module.js'

export const bounds = [9428.74, 9997.74]
export function pixel(x, z, zoom = 14) {
  const n = 128 * 2 ** zoom
  return [
    (1 + (0.615 + x / 81989.12019345455) / 180) * n,
    (1 - Math.asinh(Math.tan(((42.66 - z / 111086.1151497872) * Math.PI) / 180)) / Math.PI) * n,
  ]
}
export const origin = pixel(0, 0).map((v) => (Math.floor(v / 256) - 8) * 256)
export function keyAt(kind, x, z) {
  if (kind === 'photo') return pixel(x, z, 17).map((v) => Math.floor(v / 256))
  const size = kind === 'hd' ? 128 : 100
  return [x, z].map((v) => Math.round(v / size) * size)
}

// A late response from a previous destination must never replace a newer tile.
// Retain a small LRU so crossing back over a tile edge is cheap.
export class Layer {
  constructor(kind, decode, notify, limit = 5) {
    Object.assign(this, { kind, decode, notify, limit })
    this.cache = new Map()
    this.key = ''
  }
  async request(x, z) {
    const [u, v] = keyAt(this.kind, x, z)
    const key = this.kind + '/' + u + '/' + v
    if (key === this.key) return
    clearTimeout(this.retry)
    this.key = key
    this.abort?.abort()
    this.abort = new AbortController()
    this.failed = false
    this.loading = true
    const token = this.abort
    try {
      let tile = this.cache.get(key)
      if (!tile) {
        const r = await fetch(key + (this.kind === 'hd' ? '?v=2' : ''), { signal: token.signal })
        if (!r.ok) throw Error(key + ' ' + r.status)
        tile = await this.decode(r, u, v)
        if (token.signal.aborted) {
          tile.dispose?.()
          return
        }
      }
      this.cache.delete(key)
      this.cache.set(key, tile)
      if (this.cache.size > this.limit) {
        const first = this.cache.keys().next().value
        this.cache.get(first).dispose?.()
        this.cache.delete(first)
      }
      this.tile = tile
      this.notify(this.kind)
    } catch (e) {
      if (token.signal.aborted) return
      this.failed = true
      this.retry = setTimeout(() => {
        if (token.signal.aborted) return
        this.key = ''
        this.request(x, z)
      }, 15000)
      console.warn('Tuile indisponible', key, e)
    } finally {
      if (!token.signal.aborted) {
        this.loading = false
        this.notify('state')
      }
    }
  }
}

async function grid(response, x, z) {
  const b = await response.arrayBuffer()
  if (b.byteLength !== 401 ** 2 * 2) throw Error('Tuile de relief incomplète')
  return { x, z, read: field(b, 5) }
}
async function fine(response, x, z) {
  const b = await response.arrayBuffer()
  const n = 513 ** 2
  if (b.byteLength !== 3 * n) throw Error('Tuile LiDAR incomplète')
  return { x, z, read: field(b.slice(0, 2 * n), 0.5), mask: new Uint8Array(b, 2 * n) }
}

async function texture(response, x, z) {
  const image = await createImageBitmap(await response.blob())
  const map = new T.Texture(image)
  map.flipY = false
  map.anisotropy = 8
  map.colorSpace = T.SRGBColorSpace
  map.needsUpdate = true
  // Map photo pixels and vertex UVs share exactly the same Web Mercator origin.
  const shift = [x, z].map((v, i) => (origin[i] * 8 - (v - 1) * 256) / 768)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 768
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const rgb = ctx.getImageData(0, 0, 768, 768).data
  return {
    map,
    shift,
    at(u, v) {
      const [i, j] = pixel(u, v, 17)
      const a = Math.floor(i) - (x - 1) * 256,
        b = Math.floor(j) - (z - 1) * 256
      if (a < 0 || b < 0 || a >= 768 || b >= 768) return null
      const n = (b * 768 + a) * 4
      return [rgb[n], rgb[n + 1], rgb[n + 2]]
    },
    dispose() {
      map.dispose()
      image.close()
    },
  }
}

export function streaming(far, notify) {
  const mid = new Layer('mid', grid, notify),
    hd = new Layer('hd', fine, notify)
  const photo = new Layer('photo', texture, notify, 3)
  function medium(x, z) {
    const t = mid.tile
    if (!t) return far(x, z)
    const a = x - t.x,
      b = z - t.z
    const edge = Math.max(Math.abs(a), Math.abs(b))
    if (edge >= 1000) return far(x, z)
    if (edge <= 940) return t.read(a, b)
    return mix(t.read(a, b), far(x, z), (edge - 940) / 60)
  }
  function height(x, z) {
    const t = hd.tile
    if (!t) return medium(x, z)
    const a = x - t.x,
      b = z - t.z
    const edge = Math.max(Math.abs(a), Math.abs(b))
    if (edge >= 128) return medium(x, z)
    if (edge <= 101) return t.read(a, b)
    return mix(t.read(a, b), medium(x, z), (edge - 101) / 27)
  }
  function mask(x, z) {
    const t = hd.tile
    const i = t ? Math.round((x - t.x) * 2) + 256 : -1,
      j = t ? Math.round((z - t.z) * 2) + 256 : -1
    return i >= 0 && i <= 512 && j >= 0 && j <= 512 ? t.mask[j * 513 + i] : 0
  }
  function status(x, z) {
    const source = mask(x, z) & 7
    const label = [
      'Relief régional',
      'LiDAR · IGN Espagne',
      'LiDAR · PNOA',
      'LiDAR · IGN France',
      'LiDAR · ICGC',
    ][source]
    return {
      source,
      label,
      pending: [mid, hd, photo].some((l) => l.loading),
      failed: [mid, hd, photo].some((l) => l.failed),
    }
  }
  return {
    far,
    medium,
    height,
    photo,
    status,
    cover: (x, z) => mask(x, z) >> 3,
    request(x, z) {
      for (const layer of [mid, hd, photo]) layer.request(x, z)
    },
  }
}
