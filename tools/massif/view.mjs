import * as T from './node_modules/three/build/three.module.js'
import { clamp, route, field, network } from './path.mjs'
import { presets, resolution } from './quality.mjs'
import { streaming, bounds } from './stream.mjs'
import { atlas, locationText } from './atlas.mjs'
import { build } from './world.mjs'

const $ = (id) => document.getElementById(id)
async function read(name) {
  const response = await fetch('./data/' + name)
  if (!response.ok) throw Error('Fichier absent ' + name)
  return name.endsWith('.json') ? response.json() : response.arrayBuffer()
}

async function start() {
  const [data, far, photo] = await Promise.all([
    read('map.json'),
    read('far.bin'),
    new T.TextureLoader().loadAsync('./data/map.jpg'),
  ])
  const paths = network(data.paths)
  const terrain = streaming(field(far, 25), (kind) => {
    world.invalidate(kind)
    dirty = true
  })
  let pathId = 0,
    trail = route(paths.get(0)),
    free = null,
    viewHeading = 0,
    name = ''
  const canvas = $('scene'),
    slider = $('progress')
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(67, 1, 0.08, 8500)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  scene.fog = new T.FogExp2(0xc7d7e3, 0.00032)
  const sun = new T.DirectionalLight(0xfff0d7, 3.35)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -27, right: 27, bottom: -27, top: 27, near: 1, far: 105 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.018
  sun.shadow.bias = -0.00004
  sun.shadow.autoUpdate = false
  const hemi = new T.HemisphereLight(0xd7e7ff, 0xa18262, 1.1)
  scene.add(sun, sun.target, hemi)
  const world = build(scene, sun, photo, terrain, paths)
  const sky = world.sky
  const params = new URLSearchParams(location.search)
  let mode = presets.findIndex((p) => p.id === params.get('mode'))
  if (mode < 0) mode = innerWidth < 700 ? 0 : 1
  const controls = Array.from(document.querySelectorAll('#quality button'))
  let comparing = false
  const limit = Math.min(
    renderer.capabilities.maxTextureSize,
    renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE),
  )
  function configure(q) {
    world.quality(q)
    const size = Math.min(limit, presets[q].shadow)
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.map?.dispose()
      sun.shadow.map = null
      sun.shadow.mapSize.set(size, size)
    }
    sun.color.setHex([0xfff0d7, 0xffefd2, 0xffd393][q])
    sun.intensity = [3.35, 3.55, 4.7][q]
    hemi.color.setHex([0xd7e7ff, 0xc3deff, 0xb7d2ff][q])
    hemi.groundColor.setHex([0xa18262, 0x927752, 0x9a6753][q])
    hemi.intensity = [1.1, 1.19, 1.17][q]
    scene.fog.color.setHex([0xc7d7e3, 0xbaccdf, 0xeccaaa][q])
    scene.fog.density = [0.00032, 0.00031, 0.00044][q]
  }
  function select(q) {
    stopCompare()
    mode = q
    configure(q)
    controls.forEach((b, i) => b.setAttribute('aria-pressed', String(i === q)))
    $('compare').disabled = q === 0

    resize()
    updateLink()
  }
  function updateLink() {
    const url = new URL(location.href)
    url.searchParams.delete('map')
    url.searchParams.set('mode', presets[mode].id)
    if (comparing) url.searchParams.set('compare', presets[Number($('reference').dataset.mode)].id)
    else url.searchParams.delete('compare')
    for (const key of ['m', 'x', 'z', 'path', 'name']) url.searchParams.delete(key)
    if (free) {
      url.searchParams.set('x', free[0].toFixed(2))
      url.searchParams.set('z', free[1].toFixed(2))
    } else {
      url.searchParams.set('m', distance.toFixed(1))
      if (pathId) url.searchParams.set('path', pathId)
    }
    if (name) url.searchParams.set('name', name)
    history.replaceState(null, '', url)
  }
  controls.forEach((button, q) => (button.onclick = () => select(q)))
  function stopCompare() {
    if (comparing) {
      $('still').width = 1
      $('still').height = 1
      comparing = false
      updateLink()
    }
    $('split').hidden = true
    $('compare').setAttribute('aria-pressed', 'false')
  }
  $('compare').onclick = () => {
    if (comparing) return stopCompare()
    play(false)
    key = 0
    showCompare(0)
  }
  $('reference').onclick = () => showCompare($('reference').dataset.mode === '0' ? 1 : 0)
  function showCompare(left) {
    $('reference').dataset.mode = left
    $('reference').textContent = presets[left].name + (mode === 2 ? ' ⇄' : '')
    $('reference').disabled = mode !== 2
    configure(left)
    draw()
    const still = $('still')
    still.width = canvas.width
    still.height = canvas.height
    still.getContext('2d').drawImage(canvas, 0, 0)
    configure(mode)
    draw()
    comparing = true
    updateLink()
    $('split').hidden = false
    $('which').textContent = presets[mode].name
    $('compare').setAttribute('aria-pressed', 'true')
  }
  $('wipe').oninput = (e) => $('split').style.setProperty('--divide', e.target.value + '%')
  let distance =
      params.has('m') && Number.isFinite(Number(params.get('m'))) ? Number(params.get('m')) : 1380,
    yaw = 0,
    pitch = 0,
    high = false,
    playing = false,
    speed = 1,
    key = 0,
    drag
  let dirty = true,
    last = performance.now()
  const km = (n) => (n / 1000).toFixed(2).replace('.', ',')
  function position() {
    return free || trail.at(distance)
  }
  function setPlace(point, label, match, save = true) {
    play(false)
    reset()
    key = 0
    name = label === 'Ma position' ? '' : label
    free = match ? null : point.slice()
    if (match) {
      pathId = match.id
      trail = route(paths.get(pathId))
      distance = clamp(match.meters, 0, trail.length)
      slider.max = trail.length
      const samples = Array.from({ length: 301 }, (_, i) =>
        terrain.far(...trail.at((i * trail.length) / 300)),
      )
      const low = Math.min(...samples),
        delta = Math.max(...samples) - low
      const d = samples
        .map(
          (v, i) =>
            (i ? 'L' : 'M') + 2 * i + ' ' + (39 - ((v - low) * 36) / Math.max(delta, 1)).toFixed(1),
        )
        .join(' ')
      $('area').setAttribute('d', d + ' L600 42 H0Z')
      $('line').setAttribute('d', d)
      $('start').textContent = pathId ? 'Départ' : 'La Besurta'
      $('end').textContent = pathId ? 'Arrivée' : 'La Renclusa'
    } else {
      distance = 0
      viewHeading = Math.atan2(-point[0], -point[1])
    }
    document.querySelector('section').classList.toggle('roam', Boolean(free))
    document.querySelector('h1').textContent = free
      ? name || 'Exploration libre'
      : pathId
        ? name || 'Sentier du massif'
        : 'La Besurta → La Renclusa'
    $('free').textContent = free ? 'Rejoindre un sentier' : 'Marche libre'
    if (save) updateLink()
  }
  const open = atlas(data, photo.image, paths, setPlace)
  $('openAtlas').onclick = () => {
    key = 0
    play(false)
    stopCompare()
    open(position())
  }
  $('free').onclick = () => {
    if (!free) {
      const theta = viewHeading + yaw
      setPlace(position(), '')
      viewHeading = theta
    } else {
      const nearest = paths.nearest(...free, 200)
      if (nearest) setPlace(null, '', nearest)
      else $('openAtlas').click()
    }
  }
  function resize() {
    stopCompare()
    renderer.setPixelRatio(resolution(mode, innerWidth, innerHeight, devicePixelRatio, limit))
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    dirty = true
  }
  function draw() {
    const [x, z] = position()
    terrain.request(x, z)
    const read = terrain.height
    const [u, v] = free ? [x, z] : trail.at(distance - 2)
    const [p, q] = free
      ? [x + Math.sin(viewHeading + yaw) * 5, z + Math.cos(viewHeading + yaw) * 5]
      : trail.at(distance + 5)
    world.update(x, z)
    const closest = data.places.reduce((a, b) =>
      Math.hypot(a[1] - x, a[2] - z) < Math.hypot(b[1] - x, b[2] - z) ? a : b,
    )
    const [place, sx, sz] = closest
    const turn = !free && pathId === 0 ? clamp(1 - (trail.length - distance) / 14, 0, 1) : 0
    if (!free) viewHeading = Math.atan2(p - u + (sx - p) * turn, q - v + (sz - q) * turn)
    const grade = Math.atan2(read(p, q) - read(u, v), Math.max(3, Math.hypot(p - u, q - v)))
    const y = high ? 14 : 1.64
    let eye = read(x, z)
    if (!free) {
      let average = 0
      for (let i = -2; i <= 2; i++)
        average += (read(...trail.at(distance + i * 0.38)) * (3 - Math.abs(i))) / 9
      eye = Math.max(eye - 0.18, average)
    }
    camera.position.set(x, eye + y, z)
    camera.rotation.set(
      clamp((high ? -0.83 : grade * 0.64 - 0.075) + pitch, -1.54, 1.46),
      Math.PI + viewHeading + yaw,
      0,
      'YXZ',
    )
    sky.position.copy(camera.position)
    renderer.render(scene, camera)
    const label = $('shelter')
    const gap = Math.hypot(sx - x, sz - z)
    label.hidden = gap > 75
    if (gap <= 75) {
      const pin = new T.Vector3(sx, read(sx, sz) + 2, sz).project(camera)
      label.hidden = pin.z > 1 || pin.z < 0 || Math.abs(pin.x) > 0.95 || Math.abs(pin.y) > 0.9
      label.style.left = clamp(((1 + pin.x) * innerWidth) / 2, 98, innerWidth - 98) + 'px'
      label.style.top = ((1 - pin.y) * innerHeight) / 2 + 'px'
      label.textContent = place + ' · ' + Math.round(gap) + ' m'
    }
    $('altitude').textContent = Math.round(eye).toLocaleString('fr-FR') + ' m'
    const status = terrain.status(x, z)
    $('source').textContent =
      status.label + (status.pending ? ' · chargement…' : status.failed ? ' · partiel' : '')
    $('source').title = 'Blocs 3D estimés · ' + locationText(x, z)
    $('position').textContent = free
      ? km(distance) + ' km parcourus'
      : km(distance) + ' / ' + km(trail.length) + ' km'
    slider.value = distance
    slider.setAttribute('aria-valuetext', Math.round(distance) + ' mètres')
    dirty = false
  }
  function play(run) {
    if (run) stopCompare()
    if (playing && !run) updateLink()
    playing = run
    $('icon').setAttribute('d', run ? 'M5 4H10V20H5Z M14 4H19V20H14Z' : 'M6 3 21 12 6 21Z')
    $('play').setAttribute('aria-label', run ? 'Pause' : 'Marcher')
  }
  function toggle() {
    if (!free && distance >= trail.length && !playing) distance = 0
    play(!playing)
  }
  function reset() {
    stopCompare()
    yaw = pitch = 0
    dirty = true
  }
  function seek(m) {
    play(false)
    distance = clamp(m, 0, trail.length)
    reset()
  }
  $('play').onclick = toggle
  $('start').onclick = () => {
    seek(0)
    updateLink()
  }
  $('end').onclick = () => {
    seek(trail.length)
    updateLink()
  }
  $('speed').onclick = () => {
    speed = speed === 1 ? 3 : speed === 3 ? 8 : 1
    $('speed').textContent = speed + '×'
  }
  slider.oninput = () => seek(+slider.value)
  slider.onchange = updateLink
  $('height').onclick = () => {
    high = !high
    $('height').setAttribute('aria-pressed', high)
    $('height').querySelector('span').textContent = high ? 'En hauteur' : 'Au sol'
    reset()
  }
  $('stones').onclick = () => {
    stopCompare()
    const show = $('stones').getAttribute('aria-pressed') !== 'true'
    $('stones').setAttribute('aria-pressed', show)
    world.stones(show)
    dirty = true
  }
  const dialog = $('help')
  $('info').onclick = () => {
    play(false)
    key = 0
    dialog.showModal()
  }
  $('close').onclick = () => dialog.close()
  canvas.onpointerdown = (e) => {
    stopCompare()
    canvas.setPointerCapture(e.pointerId)
    drag = e
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    yaw += (e.clientX - drag.clientX) * 0.005
    pitch = clamp(pitch + (e.clientY - drag.clientY) * 0.005, -1.35, 1.35)
    drag = e
    dirty = true
  }
  canvas.onlostpointercapture = () => {
    drag = null
  }
  canvas.ondblclick = reset
  window.onkeydown = (e) => {
    if (dialog.open || $('atlas').open || e.ctrlKey || e.metaKey || e.altKey) return
    if (['1', '2', '3'].includes(e.key) && !e.repeat) select(Number(e.key) - 1)
    if (e.code === 'KeyC' && !e.repeat) $('compare').click()
    if (e.key === 'Escape') stopCompare()
    if (e.code === 'Space' && (e.target.tagName !== 'BUTTON' || controls.includes(e.target))) {
      e.preventDefault()
      if (!e.repeat) toggle()
    }
    if (['ArrowUp', 'ArrowDown', 'KeyW', 'KeyZ', 'KeyS'].includes(e.code)) {
      e.preventDefault()
      play(false)
      stopCompare()
      key = ['KeyS', 'ArrowDown'].includes(e.code) ? -1 : 1
    }
  }
  window.onkeyup = () => {
    if (key) updateLink()
    key = 0
  }
  window.onblur = () => {
    key = 0
    play(false)
  }
  window.onresize = resize
  function frame(now) {
    const dt = Math.min(0.12, (now - last) / 1000)
    last = now
    if (playing || key) {
      const step = dt * 1.35 * speed * (key || 1)
      if (free) {
        const x = clamp(free[0] + step * Math.sin(viewHeading + yaw), -bounds[0], bounds[0])
        const z = clamp(free[1] + step * Math.cos(viewHeading + yaw), -bounds[1], bounds[1])
        const moved = Math.hypot(x - free[0], z - free[1])
        distance += moved
        free = [x, z]
        if (moved < Math.abs(step) * 0.01) play(false)
      } else {
        distance = clamp(distance + step, 0, trail.length)
        if (distance >= trail.length) play(false)
      }
      dirty = true
    }
    if (dirty && comparing) showCompare(Number($('reference').dataset.mode))
    else if (dirty) draw()
    requestAnimationFrame(frame)
  }
  const coords = ['x', 'z'].map((k) => Number(params.get(k)))
  const requested = Number(params.get('path'))
  const place = (params.get('name') || '').slice(0, 55)
  if (
    params.has('x') &&
    params.has('z') &&
    coords.every((n, i) => Number.isFinite(n) && Math.abs(n) <= bounds[i])
  )
    setPlace(coords, place, null, false)
  else
    setPlace(
      null,
      place,
      { id: Number.isInteger(requested) && data.paths[requested] ? requested : 0, meters: distance },
      false,
    )
  select(mode)
  draw()
  if (mode > 0 && params.has('compare'))
    showCompare(mode === 2 && params.get('compare') === 'ultra' ? 1 : 0)
  $('status').hidden = true
  if (params.get('map') === '1') $('openAtlas').click()
  requestAnimationFrame(frame)
}
start().catch((e) => {
  $('status').textContent = 'Chargement impossible. Vérifie les données locales et WebGL 2.'
  console.error(e)
})
