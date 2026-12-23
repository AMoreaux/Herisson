import * as T from './node_modules/three/build/three.module.js'
import { noise } from './path.mjs'

// Grass with tapered, arching blades. Vertex colours darken the base.
// The more detailed tufts have dry seed heads at the tips.
export function tuft(fine) {
  const vertices = [],
    colors = []
  function point(a, b, c, light) {
    vertices.push(a, b, c)
    colors.push(light, light, light)
  }
  for (let i = 0; i < (fine ? 22 : 14); i++) {
    const a = 2.4 * i,
      x = Math.cos(a),
      z = Math.sin(a)
    const w = 0.018 + noise(i, 3) * 0.016,
      h = 0.43 + 0.76 * noise(i, 13)
    const lean = 0.14 + noise(i, 31) * 0.72
    function blade(offset, width, height, light) {
      point(x * offset + z * width + height * 0.09, height, z * offset - x * width, light)
    }
    const root = lean * 0.49
    blade(root, -w, 0, 0.24)
    blade(root, w, 0, 0.24)
    blade(lean * 0.63, w * 0.6, h * 0.64, 1)
    blade(root, -w, 0, 0.24)
    blade(lean * 0.63, w * 0.6, h * 0.64, 1)
    blade(lean * 0.63, -w * 0.6, h * 0.64, 1)
    blade(lean * 0.63, -w * 0.6, h * 0.64, 1)
    blade(lean * 0.63, w * 0.6, h * 0.64, 1)
    blade(lean, 0, h, 1.58)
    if (fine && i % 5 === 1) {
      blade(lean, -w * 0.52, h * 0.99, 1.75)
      blade(lean, w * 0.52, h * 0.99, 1.75)
      blade(lean + 0.04, 0, h * 1.14, 2)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  return geo
}

// Wind-shaped conifers at classified canopy peaks. No tree is inferred from
// the simulated rocks. Positions and heights come from lidar.py.
// One generated alpha cutout for sprays of needles. Reused across every
// branch instead of storing millions of tiny needle triangles.
export function needles() {
  const image = document.createElement('canvas')
  image.width = image.height = 512
  const ctx = image.getContext('2d')
  ctx.lineCap = 'round'
  function twig(x, y, u, v, width, value) {
    ctx.strokeStyle = 'rgb(' + value + ',' + value + ',' + value + ')'
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(u, v)
    ctx.stroke()
  }
  twig(256, 0, 256, 494, 8, 105)
  for (let i = 0; i < 42; i++) {
    const s = i % 2 ? 1 : -1,
      y = 12 + i * 11
    const l = 196 * (1 - (i / 43) ** 1.5) * (0.57 + 0.43 * noise(i, 1))
    const dx = l * s,
      dy = l * (0.36 + 0.5 * noise(i, 3)) + 18
    twig(256, y, 256 + dx, y + dy, 4, 162)
    for (let k = 0; k < 32; k++) {
      const t = k / 32,
        x = 256 + dx * t,
        z = y + dy * t
      const length = (1 - t * 0.58) * (10 + 0.19 * l) * (0.5 + noise(k, i))
      const tilt = (k % 2 ? -0.7 : 0.7) + noise(i, k) * 0.68
      const ax = s * length * (1 - tilt),
        ay = length * (1 + tilt)
      const tone = Math.floor(143 + noise(k, i, 7) * 108)
      twig(x, z, x + ax, z + ay, 4, tone)
      for (let j = 0; j < 8; j++) {
        const a = x + (ax * j) / 8,
          b = z + (ay * j) / 8
        twig(a, b, a + (j % 2 ? 6 : -4), b + 9, 2, tone)
      }
    }
  }
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 10, 10)
  const texture = new T.CanvasTexture(image)
  texture.anisotropy = 4
  return texture
}

export function pine(seed) {
  const vertices = [],
    colors = [],
    uv = []
  function add(p, u, v, c) {
    vertices.push(...p)
    uv.push(u, v)
    colors.push(...c)
  }
  const ring = (a, r, y) => [Math.cos(a) * r + 0.032 * y, y, Math.sin(a) * r]
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4,
      b = a + Math.PI / 4
    const base = ring(a, 0.015, -0.08),
      next = ring(b, 0.015, -0.08),
      top = ring(a, 0.004, 0.97),
      cap = ring(b, 0.004, 0.97)
    for (const p of [base, next, top, next, cap, top]) add(p, 0.009, 0.991, [0.12, 0.071, 0.04])
  }
  for (let i = 0; i < 175; i++) {
    const t = i / 175,
      a = i * 2.399 + seed,
      y = 0.16 + t * 0.84
    const length = (0.105 + 0.185 * noise(i, seed)) * (1 - t) ** 0.65
    const shade = (0.48 + noise(i, seed, 7) * 0.53) * (0.8 + t * 0.6)
    const base = [0.043 * shade, 0.109 * shade, 0.054 * shade]
    const tip = [0.12 * shade, 0.23 * shade, 0.083 * shade]
    for (const tilt of [-0.65, 0.55]) {
      const root = ring(a, 0, y + 0.018)
      const branch = ring(a, length, y - length * (0.11 + noise(i, seed, 12) * 0.7) + 0.038)
      function corner(p, sign) {
        const w = length * sign * 0.285
        return [p[0] - Math.sin(a) * w, p[1] + w * tilt, p[2] + Math.cos(a) * w]
      }
      const l = corner(root, -1),
        r = corner(root, 1),
        u = corner(branch, -1),
        v = corner(branch, 1)
      add(l, 0, 1, base)
      add(r, 1, 1, base)
      add(u, 0, 0, tip)
      add(r, 1, 1, base)
      add(v, 1, 0, tip)
      add(u, 0, 0, tip)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.computeVertexNormals()
  return geometry
}

export function alpineSky(grain, mode) {
  return new T.Mesh(
    new T.SphereGeometry(6800, 48, 32),
    new T.ShaderMaterial({
      uniforms: { grain: { value: grain }, level: mode },
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 ray;
    void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 ray;
    uniform sampler2D grain;
    uniform float level;
    float perlin(vec2 p) {
      vec2 f=fract(p);
      return texture2D(grain,(floor(p)+f*f*(3.-2.*f)+.5)/512.,-10.).g;
    }
    float clouds(vec2 p) {
      mat2 rot=mat2(1.7,-1.23,1.23,1.7);
      float n=0.,amp=.54;
      for(int k=0;k<6;k++){n+=perlin(p)*amp;p=rot*p+vec2(.7,3.8);amp*=.5;}
      return n;
    }
    void main(){
      vec3 dir=normalize(ray);
      vec3 col=mix(vec3(.81,.88,.94),vec3(.09,.34,.68),smoothstep(-.05,.64,dir.y));
      float sun=max(0.,dot(dir,normalize(vec3(-28.,28.,-16.))));
      if(level>.5) {
        float film=step(1.5,level);
        vec3 horizon=mix(vec3(.8,.88,.99),vec3(1.,.763,.48),film);
        vec3 zenith=mix(vec3(.037,.229,.58),vec3(.041,.185,.38),film);
        col=mix(horizon,zenith,smoothstep(-.08,.65,dir.y));
        vec3 light=normalize(mix(vec3(-24.,27.,-10.),vec3(31.,14.,5.),film));
        sun=max(0.,dot(dir,light));
        if(dir.y>.035){
          vec2 uv=dir.xz/(dir.y+.08)*1.7;
          float cloud=clouds(uv);
          float alpha=smoothstep(.48,.73,cloud);
          float edge=clamp(2.*(cloud-clouds(uv+light.xz*.19)),0.,1.);
          vec3 cloudColor=mix(vec3(.92,.93,.95),vec3(1.,.805,.6),film)*(1.-alpha*.28+edge);
          col=mix(col,cloudColor,alpha*smoothstep(.03,.16,dir.y));
          if(film>.5) col+=vec3(.7,.44,.21)*pow(sun,15.);
        }
      }
      gl_FragColor=vec4(col+vec3(1.,.86,.64)*(.25*pow(sun,9.)+pow(sun,800.)),1.);
      #include <colorspace_fragment>
    }`,
    }),
  )
}
