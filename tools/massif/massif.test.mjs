import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { field, route, distances, surfaceY, noise } from './path.mjs'

test('distance follows switchbacks and stops at both ends', () => {
  const trail = route([
    [0, 0, 1800],
    [3, 4, 1810],
    [0, 4, 1812],
  ])
  assert.equal(trail.length, 8)
  assert.deepEqual(trail.at(-2), [0, 0, 1800])
  assert.deepEqual(trail.at(2.5), [1.5, 2, 1805])
  assert.deepEqual(trail.at(7), [1, 4, 1810 + 4 / 3])
  assert.deepEqual(trail.at(50), [0, 4, 1812])
})

test('height grid is north-first and encoded in decimetres', () => {
  const at = field(Uint16Array.from([0, 10, 20, 30, 40, 50, 60, 70, 80]).buffer, 2)
  assert.equal(at(-2, -2), 0)
  assert.equal(at(2, 2), 8)
  assert.equal(at(1, 1), 6)
  assert.throws(() => field(new ArrayBuffer(12), 2))
})

test('surface height follows the diagonal on a non-planar quad', () => {
  const coords = [0, 0, 0, 1, 4, 0, 0, 2, 1, 1, 12, 1]
  assert.equal(surfaceY(coords, 2, 0.25, 0.25), 1.5)
  assert.equal(surfaceY(coords, 2, 0.5, 0.5), 3)
  assert.equal(surfaceY(coords, 2, 0.75, 0.75), 7.5)
  assert.equal(surfaceY(coords, 2, 1, 1), 12)
})

test('rebuilding an adjacent patch preserves the shared path and seed', () => {
  const trail = [
    [0, 0],
    [1, 1],
    [2, 1],
  ]
  const a = distances(trail, 0, 0, 4, 1),
    b = distances(trail, 2, 0, 4, 1)
  assert.equal(a[4 * 9 + 4], 0)
  assert.equal(a[5 * 9 + 5], b[5 * 9 + 3])
  assert.equal(a[5 * 9 + 4], 1)
  assert.equal(noise(-42, 14, 2), noise(-42, 14, 2))
  assert.notEqual(noise(-42, 14, 2), noise(-42, 14, 3))
})

import { presets, resolution } from './quality.mjs'

test('quality rises within pixel and renderbuffer limits', () => {
  const sizes = presets.map((_, q) => resolution(q, 1400, 800, 2, 16384))
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2])
  for (const [i, preset] of presets.entries()) {
    for (const [x, y] of [
      [1920, 1080],
      [390, 844],
      [8000, 8000],
      [6000, 1200],
    ]) {
      const ratio = resolution(i, x, y, 3, 4096)
      assert.ok(x * y * ratio ** 2 <= preset.pixels + 0.01)
      assert.ok(Math.max(x, y) * ratio <= 4096)
    }
  }
})

import { network, smooth } from './path.mjs'
import { Layer, bounds, keyAt, streaming } from './stream.mjs'

test('find a nearby path across index boundaries without connecting disconnected paths', () => {
  const paths = network([
    [
      [-300, 10],
      [300, 10],
    ],
    [
      [180, 100],
      [180, 500],
    ],
  ])
  const found = paths.nearest(-128, 12, 10)
  assert.equal(found.id, 0)
  assert.ok(Math.abs(found.meters - 172) < 0.01)
  assert.equal(paths.nearest(0, 100, 25), undefined)
  const [x, z] = paths.local(180, 420)[0]
  assert.ok(Math.hypot(x - 180, z - 377.5) < 1e-8)
})

test('stale decodes cannot overwrite current area, LRU evicts and disposes resources', async (t) => {
  let done,
    requests = 0
  const freed = []
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    return { ok: true }
  })
  const layer = new Layer(
    'mid',
    async (_, x) => {
      if (!x) await new Promise((r) => (done = r))
      return { x, dispose: () => freed.push(x) }
    },
    () => {},
    2,
  )
  const slow = layer.request(0, 0)
  await Promise.resolve()
  await layer.request(100, 0)
  done()
  await slow
  assert.equal(layer.tile.x, 100)
  assert.deepEqual(freed, [0])
  await layer.request(200, 0)
  await layer.request(100, 0)
  await layer.request(300, 0)
  assert.equal(requests, 4)
  assert.deepEqual(freed, [0, 200])
  assert.equal(layer.cache.size, 2)
})

test('fallback, provenance and land cover stay local when jumping across the massif', async (t) => {
  const n = 513 ** 2,
    buf = new ArrayBuffer(3 * n)
  new Uint16Array(buf, 0, n).fill(20000)
  new Uint8Array(buf, 2 * n).fill(4 | (3 << 3))
  t.mock.method(globalThis, 'fetch', async (key) => {
    if (key.startsWith('hd/')) return { ok: true, arrayBuffer: async () => buf }
    if (key.startsWith('mid/'))
      return { ok: true, arrayBuffer: async () => new Uint16Array(401 ** 2).fill(18000).buffer }
    return new Promise(() => {})
  })
  const terrain = streaming(
    () => 1650,
    () => {},
  )
  terrain.request(1, 1)
  assert.equal(terrain.height(1, 1), 1650)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(terrain.status(1, 1).source, 4)
  assert.equal(terrain.cover(1, 1), 3)
  assert.equal(terrain.height(1, 1), 2000)
  assert.equal(terrain.height(128, 0), 1800)
  assert.equal(terrain.height(7000, 0), 1650)
  assert.equal(terrain.status(7000, 0).source, 0)
  assert.equal(terrain.cover(7000, 0), 0)
})

const file = new URL('./data/map.json', import.meta.url)
test('all generated paths and landmarks stay on the walkable map', { skip: !existsSync(file) }, () => {
  const { paths, places } = JSON.parse(readFileSync(file))
  const trail = route(smooth(paths[0]))
  assert.ok(trail.length > 2480 && trail.length < 2500)
  assert.ok(paths.length > 1700)
  const valid = ([x, z]) => Math.abs(x) <= bounds[0] && Math.abs(z) <= bounds[1]
  for (const line of paths) {
    assert.ok(line.every(valid))
    assert.ok(route(line).length > 0)
  }
  assert.ok(places.every(([, x, z]) => valid([x, z])))
  for (const kind of ['mid', 'hd']) {
    const [u, v] = keyAt(kind, ...bounds)
    assert.ok(u <= 9600 && v <= 10000)
  }
})

test('a pending retry cannot steal focus from the next destination', async (t) => {
  let retries = 0,
    callback
  t.mock.method(console, 'warn', () => {})
  t.mock.method(globalThis, 'setTimeout', (fn) => {
    callback = fn
  })
  t.mock.method(globalThis, 'fetch', async () => ({ ok: ++retries > 1 }))
  const layer = new Layer(
    'mid',
    (_, x) => ({ x }),
    () => {},
  )
  await layer.request(0, 0)
  assert.ok(layer.failed)
  await layer.request(100, 0)
  callback()
  assert.equal(layer.key, 'mid/100/0')
  assert.equal(retries, 2)
})
