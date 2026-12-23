import * as T from './node_modules/three/build/three.module.js'
import { noise, mix, clamp, distances, surfaceY } from './path.mjs'

import { tuft, pine, needles, alpineSky } from './alpine.mjs'
import { pixel, origin } from './stream.mjs'
import { presets } from './quality.mjs'

const radius = 36
const level = { value: 0 }
const center = new T.Vector2()
const slopesCenter = new T.Vector2()
const detailCenter = new T.Vector2()
const nearMap = { value: null }
const shift = { value: new T.Vector2(-100, -100) }

function grain() {
  const size = 512,
    bytes = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) {
    for (let k = 0; k < 4; k++) bytes[i * 4 + k] = noise(i, k) * 256
  }
  const tex = new T.DataTexture(bytes, size, size)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

function material(kind, texture, detail) {
  const rock = kind === 'rock'
  const mat = new T.MeshLambertMaterial({
    map: texture,
    vertexColors: kind === 'close',
    flatShading: rock,
  })
  mat.customProgramCacheKey = () => kind
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.nearMap = nearMap
    shader.uniforms.shift = shift
    shader.uniforms.slopesCenter = { value: slopesCenter }
    shader.uniforms.detailCenter = { value: detailCenter }
    shader.vertexShader =
      'varying vec3 worldPos;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n worldPos=position;',
      )
    shader.uniforms.level = level
    shader.uniforms.grainMap = { value: detail }
    shader.uniforms.localCenter = { value: center }
    shader.fragmentShader =
      'varying vec3 worldPos; uniform vec2 shift, slopesCenter,detailCenter;uniform float level;uniform sampler2D grainMap, nearMap; uniform vec2 localCenter;\n' +
      shader.fragmentShader
        .replace('#include <color_fragment>', kind === 'close' ? '' : '#include <color_fragment>')
        .replace(
          '#include <map_fragment>',
          rock
            ? `
        vec2 st = vMapUv;
        vec4 n = texture2D(grainMap,st*.35);
        float flecks = texture2D(grainMap,st*.084).b;
        float seam = abs(sin(22.*st.y+9.*st.x+flecks*.6));
        diffuseColor.rgb *= (.58+n.r*.67+flecks*.34)*(.84+.16*smoothstep(.04,.12,seam));
        if(level>.5) {
          vec4 macro=texture2D(grainMap,st*.009);
          vec4 medium=texture2D(grainMap,st*.043);
          vec4 grit=texture2D(grainMap,st*.18);
          float seam=abs(sin(st.x*8.+st.y*13.+medium.g*.8+macro.g*1.6));
          float quartz=smoothstep(.72,.93,grit.r);
          float moss=smoothstep(.61,.84,macro.a*.67+medium.g*.3+grit.a*.09);
          float cleft=1.-smoothstep(.01,.13,seam);
          diffuseColor.rgb *= (.68+macro.g*.28+medium.b*.36+grit.r*.22+quartz*.5-cleft*.24);
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.162,.181,.076),moss*.87);
        }
      `
            : `
        vec2 p = worldPos.xz;
        ${kind === 'far' ? 'vec2 delta=abs(p-slopesCenter); if(max(delta.x,delta.y)<999.0) discard;' : ''}
        ${kind === 'medium' ? 'vec2 delta=abs(p-detailCenter); if(max(delta.x,delta.y)<99.8) discard;' : ''}
        ${kind === 'detail' ? 'vec2 delta=abs(p-localCenter); if(max(delta.x,delta.y)<35.9) discard;' : ''}
        vec3 photo = texture2D(map, vMapUv).rgb;
        vec2 nearby = shift+vMapUv*(17.*8./3.);
        vec2 dist=abs(nearby-.5);
        float blend=smoothstep(.35,.495,max(dist.x,dist.y));
        photo=mix(texture2D(nearMap,nearby).rgb,photo,blend);
        float grass = smoothstep(-.018,.054,photo.g-photo.b);
        vec3 base = photo * vec3(1.09,1.10,1.15) + vec3(.022,.027,.032);
        vec4 n = texture2D(grainMap,p*.115);
        vec4 m = texture2D(grainMap,p*.008);
        vec4 dust = texture2D(grainMap,p*.42);
        vec4 broad = texture2D(grainMap,p*.0016);
        float s = (broad.r-.5)*.8 + (m.g-.5)*.32;
        vec3 meadow = mix(vec3(.085,.102,.037),vec3(.35,.29,.12),clamp(.42+s,0.,1.));
        vec3 soil = mix(vec3(.135,.102,.067),vec3(.38,.303,.21),.55+s);
        vec3 ground = mix(mix(soil,meadow,grass*.8+.17),base,.34);
        ${
          kind === 'close'
            ? `
          float path = 1.-smoothstep(.59,.96, vColor.r+(m.b-.5)*.36+(n.g-.5)*.2);
          ground = mix(ground,soil*1.14,path);
          ground *= vColor.g;
`
            : ''
        }
        if(level>.5) {
          float cover=broad.r*.5+m.a*.2+broad.a*.3;
          vec3 turf=mix(vec3(.055,.108,.021),vec3(.34,.281,.067),smoothstep(.26,.77,cover));
          vec3 gravel=mix(vec3(.136,.082,.038),vec3(.46,.36,.225),broad.g*.56+m.b*.44);
          float chip=smoothstep(.61,.9,n.a*.56+dust.b*.19+m.g*.25);
          gravel=mix(gravel,vec3(.08,.063,.041),chip*.78);
          ground=mix(turf,base,.27);
          ${
            kind === 'close'
              ? `
            float wear = 1.-smoothstep(.47,.96, vColor.r+(m.b-.5)*.49+(n.g-.5)*.32+(broad.b-.5)*.41);
            ground = mix(ground,gravel*1.21,wear);
            ground *= vColor.g;
          `
              : ''
          }
          base *= vec3(1.,1.095,.91);
        }
        float rockiness=smoothstep(2200.,2580.,worldPos.y);
        vec3 rockFace=mix(vec3(.24,.22,.20),base,.62);
        ground=mix(ground,rockFace,rockiness*${kind === 'close' ? 'smoothstep(.42,.95,vColor.r)' : '1.'});
        ground *= max(.19,1.+(dust.r-.5)*.86+(n.r-.5)*.78+(m.r-.5)*.62+(broad.b-.5)*.4);
        base *= 1.0+(broad.a-.5)*.49+(m.b-.5)*.27;
        ${
          kind === 'close'
            ? `
          if(vColor.b>3.5) ground=mix(vec3(.016,.09,.11),base,.3);
          else if(vColor.b>2.5) ground=mix(vec3(.62,.67,.71),base,.45);
          else if(vColor.b>1.5) ground=mix(ground,rockFace,.64*smoothstep(.42,.95,vColor.r));
        `
            : ''
        }
        diffuseColor.rgb = mix(ground,base,smoothstep(8.,45.,length(vViewPosition)));
      `,
        )
  }
  return mat
}

function plane(size, divisions) {
  return new T.PlaneGeometry(size, size, divisions, divisions).rotateX(-Math.PI / 2)
}

function writeGrid(geo, photo, sample, dx = 0, dz = 0) {
  const { position, uv } = geo.attributes

  const start = pixel(0, 0)[0] - origin[0],
    scale = pixel(1, 0)[0] - pixel(0, 0)[0]
  let rowUV
  const size = geo.parameters.width,
    segments = geo.parameters.widthSegments
  for (let k = 0; k < position.count; k++) {
    const x = dx - size / 2 + ((k % (segments + 1)) * size) / segments
    const z = dz - size / 2 + (Math.floor(k / (segments + 1)) * size) / segments
    position.setXYZ(k, x, sample(x, z, k), z)
    if (k % (segments + 1) === 0) rowUV = (pixel(0, z)[1] - origin[1]) / 4352
    uv.setXY(k, (start + x * scale) / 4352, rowUV)
  }
  position.needsUpdate = uv.needsUpdate = true
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
}

function granite(id, fine = false) {
  const geo = new T.IcosahedronGeometry(1, fine ? 3 : 1)
  const { position, uv } = geo.attributes
  for (let k = 0; k < position.count; k++) {
    let x = position.getX(k),
      y = position.getY(k),
      z = position.getZ(k)
    const rough = noise(Math.round(x * 100 + y * 1000), Math.round(z * 100), id)
    const f = fine
      ? 0.94 +
        0.12 * rough +
        0.11 * Math.sin(5 * x + id) * Math.cos(6 * y + z) +
        0.045 * Math.sin(z * 12 + x * 9)
      : 0.77 + 0.43 * rough
    x = x * f + y * 0.19
    z = z * f
    y = clamp(y * f, -0.72, 0.69) + x * 0.14 - z * 0.07
    position.setXYZ(k, x, y, z)
    uv.setXY(k, x + z * 0.37, y - z * 0.73)
  }
  geo.computeVertexNormals()
  return geo
}

function blades() {
  const verts = []
  for (let i = 0; i < 8; i++) {
    const a = 2.4 * i,
      x = Math.cos(a),
      z = Math.sin(a),
      w = 0.045
    verts.push(
      x * 0.21 + w * z,
      0,
      z * 0.21 - w * x,
      x * 0.21 - w * z,
      0,
      z * 0.21 + w * x,
      x * 0.68,
      0.5 + noise(i, 5) * 0.6,
      z * 0.68,
    )
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
  g.computeVertexNormals()
  return g
}

export function build(scene, sun, photo, terrain, network) {
  const valley = terrain.height,
    peaks = terrain.far
  const grainMap = grain()
  const sky = alpineSky(grainMap, level)
  scene.add(sky)
  photo.anisotropy = 8
  photo.flipY = false
  photo.colorSpace = T.SRGBColorSpace
  nearMap.value = photo
  // Each outer mesh has a square opening in its shader. At its rim, the inner
  // grid shares the exact samples and straight edges of the coarser one.
  function layer(kind, size, segments) {
    const geometry = plane(size, segments)
    scene.add(new T.Mesh(geometry, material(kind, photo, grainMap)))
    return geometry
  }
  const mountain = layer('far', 30000, 1200)
  writeGrid(mountain, photo, peaks)
  const slopes = layer('medium', 2000, 400)
  const detail = layer('detail', 200, 200)
  let regionDirty = true,
    detailDirty = true
  function redraw(x, z) {
    if (regionDirty || Math.max(Math.abs(x - slopesCenter.x), Math.abs(z - slopesCenter.y)) > 90) {
      slopesCenter.set(100 * Math.round(x / 100), 100 * Math.round(z / 100))
      writeGrid(
        slopes,
        photo,
        (u, v) => {
          const extent = Math.max(Math.abs(u - slopesCenter.x), Math.abs(v - slopesCenter.y))
          return extent <= 950
            ? terrain.medium(u, v)
            : mix(terrain.medium(u, v), peaks(u, v), (extent - 950) / 50)
        },
        slopesCenter.x,
        slopesCenter.y,
      )
      regionDirty = false
    }
    if (detailDirty || Math.max(Math.abs(x - detailCenter.x), Math.abs(z - detailCenter.y)) > 15) {
      const a = 20 * Math.round(x / 20),
        b = 20 * Math.round(z / 20)
      detailCenter.set(a, b)
      writeGrid(
        detail,
        photo,
        (u, v) => {
          const extent = Math.max(Math.abs(u - a), Math.abs(v - b))
          if (extent <= 70) return valley(u, v)
          const i = Math.floor(u / 5) * 5,
            j = Math.floor(v / 5) * 5
          const base = terrain.medium
          const rim = mix(
            mix(base(i, j), base(i + 5, j), (u - i) / 5),
            mix(base(i, j + 5), base(i + 5, j + 5), (u - i) / 5),
            (v - j) / 5,
          )
          return mix(valley(u, v), rim, (extent - 70) / 30)
        },
        a,
        b,
      )
      detailDirty = false
    }
  }
  let side, step, colors, occlusion
  let geo = new T.BufferGeometry()
  const ground = new T.Mesh(geo, material('close', photo, grainMap))
  ground.receiveShadow = true
  scene.add(ground)
  const dummy = new T.Object3D(),
    tint = new T.Color()
  const stoneMat = material('rock', grainMap, grainMap)
  const rocks = Array.from({ length: 4 }, (_, i) => new T.InstancedMesh(granite(i + 1), stoneMat, 2800))
  const closeRocks = Array.from(
    { length: 4 },
    (_, i) => new T.InstancedMesh(granite(i + 1, true), stoneMat, 480),
  )
  const allStones = rocks.concat(closeRocks)
  const grassMeshes = [blades(), tuft(false), tuft(true)].map(
    (g, i) =>
      new T.InstancedMesh(
        g,
        i === 0
          ? new T.MeshLambertMaterial({ side: T.DoubleSide })
          : new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true }),
        i === 0 ? 30000 : 19000,
      ),
  )
  const [grass, tufts, seedHeads] = grassMeshes
  const foliage = new T.MeshLambertMaterial({
    map: needles(),
    alphaTest: 0.33,
    side: T.DoubleSide,
    vertexColors: true,
  })
  const pines = [3, 9].map((n) => new T.InstancedMesh(pine(n), foliage, 160))
  const objects = [...allStones, ...grassMeshes, ...pines]
  let stonesVisible = true
  function shade() {
    for (let i = 0; i < occlusion.length; i++) colors.setY(i, stonesVisible ? occlusion[i] : 1)
    colors.needsUpdate = true
  }
  for (const mesh of objects) {
    mesh.castShadow = !grassMeshes.includes(mesh)
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    scene.add(mesh)
  }
  function place(mesh, x, y, z, w, h, d, yaw, roll) {
    if (mesh.count === mesh.instanceMatrix.count) return
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, yaw, roll, 'YXZ')
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    mesh.setMatrixAt(mesh.count, dummy.matrix)
    mesh.setColorAt(mesh.count++, tint)
  }
  function rebuild(cx, cz) {
    center.set(cx, cz)
    sun.target.position.set(cx, valley(cx, cz), cz)
    const q = level.value
    sun.position.copy(sun.target.position).add(
      new T.Vector3(
        ...[
          [-28, 28, -16],
          [-24, 27, -10],
          [31, 14, 5],
        ][q],
      ),
    )
    sun.shadow.needsUpdate = true
    const path = distances(network.local(cx, cz), cx, cz, radius, step)
    const height = (x, z, k) => {
      const rough = noise(x / step, z / step, 2) - 0.5
      const d = path[k]
      const cover = terrain.cover(x, z)
      colors.setXYZ(k, d, 1, cover)
      occlusion[k] = 1
      const edge = Math.max(Math.abs(x - cx), Math.abs(z - cz))

      const h =
        valley(x, z) + (cover === 4 ? 0 : rough) * (d < 0.8 ? 0.066 : 0.19) * (q === 2 ? 0.35 : 1)
      if (edge < radius - 4) return h
      const u = Math.floor(x),
        v = Math.floor(z)
      const rim = mix(
        mix(valley(u, v), valley(u + 1, v), x - u),
        mix(valley(u, v + 1), valley(u + 1, v + 1), x - u),
        z - v,
      )
      return mix(h, rim, (edge - radius + 4) / 4)
    }
    writeGrid(geo, photo, height, cx, cz)
    colors.needsUpdate = true
    for (const mesh of objects) mesh.count = 0
    const index = (x, z) =>
      Math.round((z - cz + radius) / step) * side + Math.round((x - cx + radius) / step)
    function stone(x, z, size, seed) {
      const centerX = (x - cx + radius) / step,
        centerZ = (z - cz + radius) / step
      // Avoid planting loose pebbles on nearly vertical banks.
      if (q && size < 0.22 && geo.attributes.normal.getY(index(x, z)) < 0.55) return
      const spread = (size * 1.45) / step
      for (
        let j = Math.max(0, Math.ceil(centerZ - spread));
        j <= Math.min(side - 1, centerZ + spread);
        j++
      ) {
        for (
          let i = Math.max(0, Math.ceil(centerX - spread));
          i <= Math.min(side - 1, centerX + spread);
          i++
        ) {
          const t = ((i - centerX) ** 2 + (j - centerZ) ** 2) / spread ** 2
          if (t < 1) occlusion[j * side + i] *= 0.18 + 0.82 * t
        }
      }
      const r = (n) => noise(Math.floor(x * 100), Math.floor(z * 100), n + seed)
      const y = surfaceY(geo.attributes.position.array, side, centerX, centerZ)
      const tone = 0.165 + r(1) * 0.31
      tint.setRGB(tone * 1.04, tone, tone * (0.84 + r(9) * 0.22))
      const h = size * (0.34 + r(2) * 0.7)
      place(
        (q && size > 0.095 && Math.hypot(x - cx, z - cz) < (q === 2 ? 18 : 12) ? closeRocks : rocks)[
          Math.floor(r(3) * 4)
        ],
        x,
        y + h * 0.07,
        z,
        size,
        h,
        size * (0.58 + r(4) * 0.48),
        r(5) * 6.28,
        r(6) * 0.6 - 0.3,
      )
    }
    // A positive relief anomaly is a candidate, not an identified rock.
    // The local texture supplies additional colour and canopy hints.
    const texture = terrain.photo.tile
    for (let x = cx - 33; x <= cx + 33; x++)
      for (let z = cz - 33; z <= cz + 33; z++) {
        const cover = terrain.cover(x, z)
        if (cover >= 3) continue
        const d = path[index(x, z)],
          y = valley(x, z)
        const relief =
          y - 0.25 * (valley(x - 1, z) + valley(x + 1, z) + valley(x, z - 1) + valley(x, z + 1))
        const rgb = texture?.at(x, z)
        const pale = rgb && rgb[0] > 156 && rgb[2] > 125
        const forest =
          cover === 1 ||
          (cover === 0 && rgb && rgb[1] < 83 && rgb[1] > rgb[2] * 1.12 && rgb[1] >= rgb[0] * 0.85)
        const r = noise(x, z, 111)
        if (relief > 0.14 || r < (pale || cover === 2 ? 0.28 : y > 2350 ? 0.18 : 0.047)) {
          const size = Math.min(
            0.1 + d * d * 0.29,
            clamp(0.19 + Math.max(0, relief) * 0.92 + noise(x, z, 8) ** 2 * 0.56, 0.18, 1.35),
          )
          stone(x + noise(x, z, 92) * 0.55 - 0.275, z + noise(x, z, 41) * 0.55 - 0.275, size, 11)
        } else if (
          q &&
          forest &&
          y < 2300 &&
          d > 2.6 &&
          r > 0.91 &&
          geo.attributes.normal.getY(index(x, z)) > 0.62
        ) {
          const h = 3 + noise(x, z, 15) * 7
          tint.setScalar(0.85 + noise(x, z, 97) * 0.4)
          place(pines[Math.abs(x) % 2], x, y - 0.35, z, h, h, h, x * z, 0)
        }
      }
    // Scatter from a fixed 25 cm lattice so changing tessellation cannot move stones.
    const scatterSteps = (radius * 2) / 0.25
    for (let j = 0; j <= scatterSteps; j++)
      for (let k = 0; k <= scatterSteps; k++) {
        const x = cx - radius + k * 0.25,
          z = cz - radius + j * 0.25
        const i = index(x, z),
          range = Math.hypot(x - cx, z - cz)
        const d = path[i],
          a = x * 4,
          b = z * 4
        const r = (n) => noise(a, b, n)
        const cover = colors.getZ(i)
        if (cover >= 3) continue
        if (r(1) < (d < 1.6 ? 0.34 : 0.055)) {
          const size = 0.039 + r(3) ** 3 * (d < 0.65 ? 0.12 : d < 1.5 ? 0.26 : 0.4)
          stone(x + r(4) * 0.22 - 0.11, z + r(5) * 0.22 - 0.11, size, 41)
        }
        if (q && d < 1.6 && range < 12 && r(18) < (q === 2 ? 0.79 : 0.38)) {
          stone(x - 0.08 + r(19) * 0.23, z + r(21) * 0.24 - 0.12, 0.014 + 0.054 * r(20) ** 2, 87)
        }
        if (cover === 2 || geo.attributes.position.getY(i) > 2220 + r(42) * 330) continue
        if (q && range < 24 && d > 0.68 && r(7) < 0.71 && geo.attributes.normal.getY(i) > 0.58) {
          const color = r(8),
            patch = Math.sin(x * 0.98 + z * 0.51) * Math.cos(z * 1.42 + x * 0.33)
          const h = (0.12 + r(10) * 0.29) * Math.min(1, d - 0.47) * (0.93 + patch * 0.46)
          const gold = (r(6) + patch * 0.32) * 0.84
          const lum = 0.45 + 0.8 * color
          tint.setRGB(
            (0.082 + gold * 0.18) * lum,
            (0.12 + gold * 0.126) * lum,
            (0.019 + gold * 0.026) * lum,
          )
          const style = q === 2 && range < 12 ? seedHeads : tufts
          place(style, x, geo.attributes.position.getY(i) - 0.03, z, h, h, h, r(10) * 6.28, 0)
        } else if (d > 0.77 && r(7) < 0.34 && range < 30 && (!q || range >= 24)) {
          const tone = 0.085 + 0.25 * r(8)
          tint.setRGB(tone * 0.93, tone, 0.028 + tone * 0.19)
          const h = (0.09 + 0.26 * r(9)) * Math.min(1, d - 0.45)
          place(grass, x, geo.attributes.position.getY(i) - 0.03, z, h, h, h, r(10) * 6.28, 0)
        }
      }
    shade()
    for (const m of objects) {
      m.visible = m.count > 0 && (!allStones.includes(m) || stonesVisible)
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }
  let ready = false
  return {
    sky,
    quality(q) {
      level.value = q
      if (step !== presets[q].grid) {
        step = presets[q].grid
        side = (radius * 2) / step + 1
        geo.dispose()
        geo = plane(radius * 2, side - 1)
        colors = new T.BufferAttribute(new Float32Array(side * side * 3), 3)
        occlusion = new Float32Array(side * side)
        geo.setAttribute('color', colors)
        ground.geometry = geo
      }
      ready = false
    },
    stones(show) {
      stonesVisible = show
      shade()
      for (const rock of allStones) rock.visible = show
      sun.shadow.needsUpdate = true
    },
    invalidate(kind) {
      if (kind === 'state') return
      if (kind === 'photo') {
        const t = terrain.photo.tile
        nearMap.value = t.map
        shift.value.set(...t.shift)
      }
      if (kind === 'mid') regionDirty = true
      if (kind !== 'photo') detailDirty = true
      ready = false
    },
    update(x, z) {
      redraw(x, z)
      if (!ready || Math.max(Math.abs(x - center.x), Math.abs(z - center.y)) > 8) {
        rebuild(Math.round(x / 8) * 8, Math.round(z / 8) * 8)
        ready = true
      }
    },
  }
}
