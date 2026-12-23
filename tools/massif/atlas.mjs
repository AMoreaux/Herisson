import { bounds, origin, pixel } from './stream.mjs'
import { clamp } from './path.mjs'
const $ = (id) => document.getElementById(id)
export function locationText(x, z) {
  return (
    (42.66 - z / 111086.1151497872).toFixed(4) +
    '° N · ' +
    (0.615 + x / 81989.12019345455).toFixed(4) +
    '° E'
  )
}

export function atlas(data, image, network, go) {
  const dialog = $('atlas'),
    canvas = $('map'),
    ctx = canvas.getContext('2d')
  const [w, h] = bounds
  let scale = 1,
    zoom = 1,
    cx = 0,
    cz = 0,
    drag,
    point,
    current,
    selected,
    near
  const lines = new Path2D()
  for (const path of data.paths) {
    lines.moveTo(...path[0])
    for (const p of path.slice(1)) lines.lineTo(...p)
  }
  const places = [...data.places]
  const names = { "Tuca d'Aneto": 'Pic d’Aneto', 'Tuca de la Maladeta': 'Maladeta' }
  const featured = [
    'Pic d’Aneto',
    'Maladeta',
    'Hospice de France',
    'Refugio de la Renclusa',
    'Refuge de Vénasque',
  ]
  const rank = ([name]) => (featured.includes(name) ? featured.indexOf(name) : featured.length)
  for (const place of places) place[0] = names[place[0]] || place[0]
  places.sort((a, b) => rank(a) - rank(b))
  for (const place of places) {
    const [name] = place
    const b = document.createElement('button')
    b.textContent = name
    b.onclick = () => {
      if (zoom > 1) {
        cx = place[1]
        cz = place[2]
      }
      choose(place)
    }
    $('destinations').append(b)
  }
  function choose([name, x, z]) {
    point = [x, z]
    near = network.nearest(x, z, 150)
    selected = name
    $('selection').textContent = name || 'Point libre'
    $('coords').textContent = locationText(x, z)
    $('follow').disabled = !near
    $('follow').textContent = near ? 'Sentier à ' + Math.round(near.gap) + ' m' : 'Aucun sentier à 150 m'
    paint()
  }
  function paint() {
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      r = Math.min(devicePixelRatio, 2)
    if (!width || !height) return
    canvas.width = width * r
    canvas.height = height * r
    ctx.scale(r, r)
    scale = Math.min(width / (2 * w), height / (2 * h)) * zoom
    const x0 = width / 2 - cx * scale,
      z0 = height / 2 - cz * scale
    ctx.save()
    ctx.translate(x0, z0)
    ctx.scale(scale, scale)
    ctx.beginPath()
    ctx.rect(-w, -h, 2 * w, 2 * h)
    ctx.clip()
    const [u, v] = pixel(-w, -h),
      [u1, v1] = pixel(w, h)
    ctx.drawImage(image, u - origin[0], v - origin[1], u1 - u, v1 - v, -w, -h, 2 * w, 2 * h)
    ctx.fillStyle = '#061e2a35'
    ctx.fillRect(-w, -h, 2 * w, 2 * h)
    ctx.lineWidth = 1.1 / scale
    ctx.strokeStyle = '#ffebaeaa'
    ctx.stroke(lines)
    if (near) {
      ctx.beginPath()
      for (const [x, z] of data.paths[near.id]) ctx.lineTo(x, z)
      ctx.strokeStyle = '#e2fda0'
      ctx.lineWidth = 3.5 / scale
      ctx.stroke()
    }
    ctx.restore()
    const dot = ([x, z], color, radius) => {
      ctx.beginPath()
      ctx.arc(x0 + x * scale, z0 + z * scale, radius, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
      ctx.strokeStyle = '#0c2431'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    for (const [name, x, z] of places) {
      dot([x, z], '#fff', 4)
      if ((width > 480 && featured.includes(name)) || zoom >= 3) {
        ctx.font = '600 12px system-ui'
        ctx.lineWidth = 3
        ctx.strokeStyle = '#142125'
        ctx.fillStyle = 'white'
        const textWidth = ctx.measureText(name).width
        let a = x0 + x * scale + 12
        if (a + textWidth > width - 4) a -= 24 + textWidth
        const b = z0 + z * scale + (name === 'Refugio de la Renclusa' ? 13 : -9)
        ctx.strokeText(name, a, b)
        ctx.fillText(name, a, b)
      }
    }
    dot(current, '#5bc5ff', 7)
    dot(point, '#e2fda0', 8)
    $('zoomOut').disabled = zoom <= 1
    $('zoomIn').disabled = zoom >= 16
  }
  function magnify(ratio, x = 0, z = 0) {
    const next = clamp(zoom * ratio, 1, 16)
    cx = clamp(cx + (x / scale) * (1 - zoom / next), -w, w)
    cz = clamp(cz + (z / scale) * (1 - zoom / next), -h, h)
    zoom = next
    if (zoom === 1) cx = cz = 0
    paint()
  }
  const planar = (e) => {
    const rect = canvas.getBoundingClientRect()
    return [e.clientX - rect.x - rect.width / 2, e.clientY - rect.y - rect.height / 2]
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    magnify(e.deltaY < 0 ? 1.38 : 0.725, ...planar(e))
  }
  $('zoomIn').onclick = () => magnify(2, (point[0] - cx) * scale, (point[1] - cz) * scale)
  $('zoomOut').onclick = () => magnify(0.5)
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, cx, cz }
  }
  canvas.onpointermove = (e) => {
    if (!drag || zoom === 1) return
    cx = clamp(drag.cx - (e.clientX - drag.x) / scale, -w, w)
    cz = clamp(drag.cz - (e.clientY - drag.y) / scale, -h, h)
    paint()
  }
  canvas.onpointerup = (e) => {
    if (!drag) return
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) {
      const [a, b] = planar(e)
      const x = cx + a / scale,
        z = cz + b / scale
      const place = places.find(([, u, v]) => Math.hypot(x - u, z - v) * scale < 9)
      if (Math.abs(x) <= w && Math.abs(z) <= h) choose(place || ['', x, z])
    }
    drag = null
  }
  canvas.onpointercancel = () => {
    drag = null
  }
  $('explore').onclick = () => {
    dialog.close()
    go(point, selected)
  }
  $('follow').onclick = () => {
    if (near) {
      dialog.close()
      go(near.point, selected, near)
    }
  }
  $('classic').onclick = () => {
    dialog.close()
    go(null, '', { id: 0, meters: 1380 })
  }
  $('back').onclick = () => dialog.close()
  new ResizeObserver(() => {
    if (dialog.open) paint()
  }).observe(canvas)
  return (position) => {
    current = position
    zoom = 1
    cx = cz = 0
    dialog.showModal()
    choose(['Ma position', ...current])
  }
}
