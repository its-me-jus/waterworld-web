import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'
import type { Stage } from './finale'
import { TAU, hash } from './prop-geo'

/**
 * What the quiet scene needs of the night: a moon with a face on it that goes
 * where each shot wants it, and one lamp in a dead ship. Neither is a light.
 */

/** How far off the moon hangs, and how wide it is there: a little over two and a half degrees. */
const FAR = 4000
const WIDE = 188
const DEG = Math.PI / 180

function paintMoon(size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d') as CanvasRenderingContext2D
  g.scale(size / 256, size / 256)
  g.fillStyle = '#f4f1e6'
  g.fillRect(0, 0, 256, 256)
  // Soft edges are painted in: Safari has no canvas blur
  const soft = (x: number, y: number, rx: number, ry: number, turn: number, edge: number, rgb: string, alpha: number) => {
    const inner = Math.max(0, (rx - edge) / (rx + edge))
    const fade = g.createRadialGradient(0, 0, 0, 0, 0, 1)
    for (let i = 0; i <= 5; i++) {
      const u = i / 5
      fade.addColorStop(inner + (1 - inner) * u, `rgba(${rgb}, ${alpha * (1 - u * u * (3 - 2 * u))})`)
    }
    g.save()
    g.translate(x, y)
    g.rotate(turn)
    g.scale(rx + edge, ry + edge)
    g.fillStyle = fade
    g.fillRect(-1, -1, 2, 2)
    g.restore()
  }
  // The seas, more or less where they are: each a handful of soft patches, so none has an outline
  let n = 0
  for (const [x, y, r, many] of [[88, 80, 25, 9], [66, 112, 24, 8], [58, 148, 20, 6], [98, 160, 17, 5], [146, 78, 19, 7], [168, 104, 20, 7], [192, 138, 15, 5], [172, 142, 11, 3], [207, 92, 9, 3], [124, 104, 12, 3], [66, 176, 9, 2], [112, 50, 13, 4]]) {
    for (let i = 0; i < many; i++, n++) {
      const a = hash(n * 2.3) * TAU
      const d = r * 0.85 * hash(n * 4.1)
      soft(x + Math.cos(a) * d, y + Math.sin(a) * d, r * (0.5 + 0.5 * hash(n * 1.1)), r * (0.4 + 0.4 * hash(n * 3.3)), a, 8,
        '169, 173, 179', 0.26 + 0.2 * hash(n * 7.9))
    }
  }
  for (let i = 0; i < 90; i++) {
    const r = 1 + 6 * hash(i * 5.3) ** 2
    soft(hash(i * 1.7) * 256, hash(i * 3.1) * 256, r, r, 0, 1.6, i % 3 ? '255, 255, 255' : '159, 164, 170', 0.16)
  }
  // A young crater low down, with its rays
  soft(118, 212, 5, 5, 0, 1.6, '255, 255, 255', 0.5)
  g.strokeStyle = '#ffffff'
  g.lineCap = 'round'
  g.lineWidth = 2.6
  g.globalAlpha = 0.14
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7 + 0.3
    g.beginPath()
    g.moveTo(118, 212)
    g.lineTo(118 + Math.cos(a) * (40 + 40 * hash(i)), 212 + Math.sin(a) * (40 + 40 * hash(i)))
    g.stroke()
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  return map
}

export function createMoon(stage: Stage) {
  const real = stage.deps.moon
  const uniforms = { uMap: { value: paintMoon(stage.deps.lowPower ? 256 : 512) } }
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `
      uniform sampler2D uMap;
      varying vec2 vUv;
      void main(){
        vec2 p = vUv * 2. - 1.;
        float r = length(p);
        float edge = 1. - smoothstep(.985 - fwidth(r) * 1.5, .985, r);
        if (edge < .004) discard;
        vec3 c = texture2D(uMap, vUv).rgb;
        gl_FragColor = vec4(c * mix(.72, 1., sqrt(max(0., 1. - r * r))) * vec3(.93, .96, 1.), edge);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  disc.name = 'Finale moon'
  disc.frustumCulled = false
  disc.visible = false
  // After the cloud shell, so a bank on the horizon does not cut it in half
  disc.renderOrder = -7
  disc.layers.set(DETAIL_LAYER)
  disc.userData.noShadow = disc.userData.noCast = true
  stage.set.add(disc)

  const dir = new THREE.Vector3(0, 1, 0)
  const was = { dir: new THREE.Vector3(), ox: 0, oy: 0, oz: 0, scale: 1, held: false }
  /** The sky's own: a halo, then a plain disc, which ours stands in for. */
  const plain = real?.body.children[1]

  return {
    take() {
      if (!real || was.held) return
      was.dir.copy(real.dir)
      was.ox = real.body.userData.ox
      was.oy = real.body.userData.oy
      was.oz = real.body.userData.oz
      was.scale = real.body.scale.x
      was.held = true
    },
    /** Degrees up, and round on the ground from +x toward +z. */
    set(up: number, round: number, size: number, seen: boolean) {
      if (!real || !was.held) return
      dir.set(Math.cos(up * DEG) * Math.cos(round * DEG), Math.sin(up * DEG), Math.cos(up * DEG) * Math.sin(round * DEG))
      real.dir.copy(dir)
      Object.assign(real.body.userData, { ox: dir.x * 4200, oy: dir.y * 4200, oz: dir.z * 4200 })
      real.body.scale.setScalar(size * 1.25)
      if (plain) plain.visible = false
      disc.scale.setScalar(WIDE * size)
      disc.visible = seen
    },
    /** Keep it as far off as ever from wherever the picture is taken. */
    follow(eye: THREE.Vector3) {
      disc.position.copy(eye).addScaledVector(dir, FAR)
      disc.lookAt(eye)
    },
    release() {
      disc.visible = false
      if (!real || !was.held) return
      was.held = false
      real.dir.copy(was.dir)
      Object.assign(real.body.userData, { ox: was.ox, oy: was.oy, oz: was.oz })
      real.body.scale.setScalar(was.scale)
      if (plain) plain.visible = true
    },
  }
}

/** The lamp in the coaster's wheelhouse: her windows, the glow round them, and its long reflection. */
export function createLamp(stage: Stage) {
  const { set, deps } = stage
  const level = { value: 0 }
  const time = { value: 0 }
  const warm = new THREE.Color('#ffb861')
  // The wheelhouse, in the ship's own frame (reefwreck.ts): she lies over, so it does too
  const ship = set.parent?.getObjectByName('ReefWreck')?.children[0]
  const house = new THREE.Vector3(0, 4.3, -1.5)
  if (ship) {
    ship.updateWorldMatrix(true, false)
    house.applyMatrix4(ship.matrixWorld)
  } else house.set(deps.reefWreck.position.x, 9, deps.reefWreck.position.z)

  const flat = { transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }
  const panes: number[] = []
  const pane = (x: number, y: number, z: number, wx: number, wz: number, h: number) => {
    const p = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]
    for (const [a, b] of p) panes.push(x + a * wx, y + b * h, z + a * wz)
  }
  const sill = 4.23
  for (const s of [1, -1]) for (const z of [-2.08, -0.91]) pane(s * 2.15, sill, z, 0, 0.5, 0.4)
  for (const s of [1, -1]) for (const x of [-1.22, 0, 1.22]) pane(x, sill, -1.5 + s * 1.43, 0.51, 0, 0.4)
  const glass = new THREE.BufferGeometry()
  glass.setAttribute('position', new THREE.Float32BufferAttribute(panes, 3))
  if (ship) glass.applyMatrix4(ship.matrixWorld)
  const windows = new THREE.Mesh(glass, new THREE.ShaderMaterial({
    uniforms: { uLevel: level, uWarm: { value: warm } },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `
      uniform float uLevel; uniform vec3 uWarm;
      void main(){
        gl_FragColor = vec4(uWarm * 1.5, uLevel);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))

  // Round the lamp, a soft ball of lit air that always faces the eye
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    ...flat,
    uniforms: { uLevel: level, uWarm: { value: warm } },
    vertexShader: `
      varying vec2 vUv;
      void main(){
        vUv = uv * 2. - 1.;
        vec4 at = modelViewMatrix * vec4(0., 0., 0., 1.);
        at.xy += position.xy * 13.;
        // Drawn a little nearer than it is, so the wheelhouse does not cut it off
        at.xyz *= 1. - 3. / max(4., -at.z);
        gl_Position = projectionMatrix * at;
      }`,
    fragmentShader: `
      uniform float uLevel; uniform vec3 uWarm;
      varying vec2 vUv;
      void main(){
        float r = length(vUv);
        float a = exp(-r * r * 26.) * .5 + exp(-r * r * 5.) * .13;
        gl_FragColor = vec4(uWarm * a * (1. - smoothstep(.8, 1., r)) * uLevel, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  glow.position.copy(house)

  // Its reflection: a broken strip on the drawn sea, from under her toward the eye
  const ROWS = 40
  const pos = new THREE.BufferAttribute(new Float32Array(ROWS * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const at = new Float32Array(ROWS * 2 * 2)
  const index: number[] = []
  for (let i = 0; i < ROWS; i++) {
    at.set([-1, i / (ROWS - 1), 1, i / (ROWS - 1)], i * 4)
    if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1)
  }
  const strip = new THREE.BufferGeometry()
  strip.setAttribute('position', pos)
  strip.setAttribute('at', new THREE.BufferAttribute(at, 2))
  strip.setIndex(index)
  const streak = new THREE.Mesh(strip, new THREE.ShaderMaterial({
    ...flat,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms: { uLevel: level, uWarm: { value: warm }, uTime: time },
    vertexShader: `
      attribute vec2 at;
      varying vec2 vAt; varying vec2 vP;
      void main(){ vAt = at; vP = position.xz; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: `
      uniform float uLevel, uTime; uniform vec3 uWarm;
      varying vec2 vAt; varying vec2 vP;
      float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        float ripple = n(vP * vec2(1.3, 1.3) + vec2(uTime * .5, -uTime * .3)) * .6 + n(vP * 3.1 - uTime * .7) * .4;
        float across = abs(vAt.x + (ripple - .5) * .9);
        float a = (1. - smoothstep(.05, .75, across)) * smoothstep(.34, .72, ripple);
        a *= smoothstep(0., .06, vAt.y) * (1. - vAt.y) * (1. - vAt.y);
        gl_FragColor = vec4(uWarm * a * .5 * uLevel, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }))
  streak.renderOrder = 2
  const all = [windows, glow, streak]
  windows.renderOrder = 1
  glow.renderOrder = 3
  for (const mesh of all) {
    mesh.name = 'Finale lamp'
    mesh.frustumCulled = false
    mesh.visible = false
    mesh.layers.set(DETAIL_LAYER)
    mesh.userData.noShadow = mesh.userData.noCast = true
    set.add(mesh)
  }

  return {
    show(on: boolean) {
      for (const mesh of all) mesh.visible = on
    },
    /** `on` 0..1. The eye is where the camera was a frame ago, which is near enough for a reflection. */
    update(t: number, on: number, eye?: THREE.Vector3) {
      level.value = on
      time.value = t
      if (!eye) return
      const dx = eye.x - house.x
      const dz = eye.z - house.z
      const far = Math.hypot(dx, dz) || 1
      for (let i = 0; i < ROWS; i++) {
        const d = 5 + (far * 0.8 - 5) * (i / (ROWS - 1))
        const half = 0.5 + 0.5 * (1 - d / far)
        for (const s of [-1, 1]) {
          const x = house.x + (dx / far) * d - (dz / far) * half * s
          const z = house.z + (dz / far) * d + (dx / far) * half * s
          pos.setXYZ(i * 2 + (s > 0 ? 1 : 0), x, stage.sea(x, z, t) + 0.03, z)
        }
      }
      pos.needsUpdate = true
    },
  }
}

/**
 * The island's butterflies and gulls, given the night off. One of them in
 * front of a long lens is a bat the size of the moon. They keep flying; they
 * are only on no layer that the camera draws.
 */
export function createCurfew(stage: Stage) {
  const small: { layers: THREE.Layers; mask: number }[] = []
  let on = false
  return {
    start() {
      if (on) return
      on = true
      if (!small.length) {
        for (const child of stage.set.parent?.getObjectByName('Island')?.children ?? []) {
          if (!child.userData.left || !child.userData.right) continue
          child.traverse(o => small.push({ layers: o.layers, mask: 0 }))
        }
      }
      for (const one of small) {
        one.mask = one.layers.mask
        one.layers.mask = 0
      }
    },
    end() {
      if (on) for (const one of small) one.layers.mask = one.mask
      on = false
    },
  }
}
