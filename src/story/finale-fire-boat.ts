import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'
import { Batch, hex, place, pole, stripBasic, triangles } from './prop-geo'

/**
 * Somebody else's working night: a small fishing boat, fourteen metres, with
 * her lamps lit. She is only ever seen after dark and from a way off, so what
 * lights her (her own deck lamp, her windows, a little sky) is worked out once
 * and kept in her colours. No light in the scene, two draws and her wake.
 *
 * Her frame: x toward the bow, y up from the waterline, z to starboard. Metres.
 */
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const { smoothstep: smooth, lerp, clamp } = THREE.MathUtils

export const TRAWLER_HALF = 7
const HULL = hex('#2f6f86')
const HULL_LOW = hex('#8e3b2c')
const STRIPE = hex('#efe9da')
const INSIDE = hex('#7d8f8c')
const DECK = hex('#8d7657')
const HOUSE = hex('#efe9dc')
const ROOF = hex('#b9563a')
const TIMBER = hex('#8a6c4a')
const STEEL = hex('#7f8788')
const NET = hex('#5d8a6a')
const FLOAT = hex('#e2712f')
const TYRE = hex('#1d2021')

/** Half her width at the rail, the height of the rail, and how far in the waterline is, x metres along her. */
const beam = (x: number) => 2.12 * Math.pow(1 - Math.pow(clamp((x + 0.9) / 8.1, 0, 1), 2.6), 0.62) * (1 - 0.2 * smooth(-x, 4.4, 7))
const rail = (x: number) => 1.18 + 1.35 * Math.pow(clamp((x + 0.5) / 7.5, 0, 1), 2) + 0.28 * Math.pow(clamp(-(x + 1) / 6, 0, 1), 2)
const foot = (x: number) => beam(x - 0.95 * smooth(x, 1, 7)) * lerp(0.9, 0.5, smooth(x, 1.5, 7))

type Lamp = { at: THREE.Vector3; colour: THREE.Color; reach: number }
/** What hangs on her and shines: where, what colour, which way it may be seen from (cosine), how big it looks. */
type Shine = { at: THREE.Vector3; colour: [number, number, number]; toward: [number, number, number]; cut: number; size: number }

const MASTHEAD = v(0.35, 6.35, 0)
const DECK_LAMP = v(-1.9, 4.35, 0)
/** Where the searchlight sits, on the wheelhouse roof. */
export const SEARCHLIGHT = v(2.75, 4.12, 0)

function buildTrawler(rich: boolean) {
  const b = new Batch()
  const n = rich ? 18 : 11
  const at = (i: number) => lerp(-TRAWLER_HALF, TRAWLER_HALF, i / n)
  const out = v(0, 0, 0)
  for (let i = 0; i < n; i++) {
    const x0 = at(i)
    const x1 = at(i + 1)
    // The stem rakes forward as it rises
    const rake = (x: number, y: number) => x + 0.85 * smooth(x, 3, 7) * clamp(y / 2.5, -0.3, 1)
    for (const s of [-1, 1]) {
      const strip = (yA: (x: number) => number, yB: (x: number) => number, zA: (x: number) => number, zB: (x: number) => number, colour: THREE.Color) => {
        const p = (x: number, y: number, z: number) => v(rake(x, y), y, s * Math.max(0.03, z))
        const a = p(x0, yA(x0), zA(x0))
        const c = p(x1, yA(x1), zA(x1))
        const d = p(x1, yB(x1), zB(x1))
        const e = p(x0, yB(x0), zB(x0))
        if (s > 0) b.quad(a, c, d, e, colour)
        else b.quad(c, a, e, d, colour)
      }
      const mid = (x: number) => rail(x) * 0.62
      const middle = (x: number) => lerp(foot(x), beam(x), 0.72)
      strip(() => -0.9, () => 0.16, x => foot(x) * 0.72, foot, HULL_LOW)
      strip(() => 0.16, mid, foot, middle, HULL)
      strip(mid, x => rail(x) - 0.2, middle, x => lerp(middle(x), beam(x), 0.8), HULL)
      strip(x => rail(x) - 0.2, rail, x => lerp(middle(x), beam(x), 0.8), beam, STRIPE)
      // The inside of the bulwark, and a rail along the top of it
      const p = (x: number, y: number, z: number) => v(rake(x, y), y, s * Math.max(0.02, z))
      const inner = [p(x0, rail(x0), beam(x0) - 0.07), p(x1, rail(x1), beam(x1) - 0.07), p(x1, rail(x1) - 0.72, beam(x1) - 0.1), p(x0, rail(x0) - 0.72, beam(x0) - 0.1)]
      if (s > 0) b.quad(inner[0], inner[1], inner[2], inner[3], INSIDE)
      else b.quad(inner[1], inner[0], inner[3], inner[2], INSIDE)
      b.add(pole(p(x0, rail(x0), beam(x0) - 0.03), p(x1, rail(x1), beam(x1) - 0.03), 0.06, 0.06, 4, TIMBER))
    }
    const deck = (x: number, s: number) => v(rake(x, rail(x) - 0.7), rail(x) - 0.7, s * (beam(x) - 0.08))
    b.quad(deck(x0, 1), deck(x1, 1), deck(x1, -1), deck(x0, -1), DECK)
  }
  // Her transom, square and a little hollow
  const x = -TRAWLER_HALF
  b.quad(v(x, -0.5, -foot(x) * 0.8), v(x, -0.5, foot(x) * 0.8), v(x, rail(x) - 0.2, beam(x) * 0.97), v(x, rail(x) - 0.2, -beam(x) * 0.97), HULL)
  b.quad(v(x, rail(x) - 0.2, -beam(x) * 0.97), v(x, rail(x) - 0.2, beam(x) * 0.97), v(x, rail(x), beam(x)), v(x, rail(x), -beam(x)), STRIPE)
  b.quad(v(x + 0.08, rail(x), -beam(x)), v(x + 0.08, rail(x), beam(x)), v(x + 0.08, 0.7, beam(x)), v(x + 0.08, 0.7, -beam(x)), INSIDE)

  // The wheelhouse, forward of the middle, with a brow over its windows
  const box = (cx: number, cy: number, cz: number, lx: number, ly: number, lz: number, colour: THREE.Color, cut = 1) =>
    b.add(place(stripBasic(new THREE.BoxGeometry(lx, ly, lz, cut, cut, cut)), cx, cy, cz), colour)
  box(1.75, 2.02, 0, 2.7, 2.5, 2.25, HOUSE, rich ? 4 : 2)
  box(1.85, 3.42, 0, 2.95, 0.34, 2.5, HOUSE, rich ? 3 : 1)
  box(1.9, 3.68, 0, 3.4, 0.16, 2.95, ROOF)
  // Foredeck hatch, winch, fish hold, a stack of crates, the net on its drum
  box(4.35, 1.85, 0, 1.0, 0.5, 1.1, HOUSE)
  box(-2.9, 0.82, 0, 1.5, 0.5, 1.7, TIMBER)
  for (let i = 0; i < 5; i++) box(-1.05, 0.68 + (i % 3) * 0.3, i < 3 ? 1.05 : -1.05, 0.72, 0.27, 0.5, i % 2 ? FLOAT : NET)
  b.add(place(stripBasic(new THREE.CylinderGeometry(0.62, 0.62, 2.1, rich ? 12 : 8).rotateX(Math.PI / 2)), -5.1, 1.32, 0), NET)
  for (const s of [-1, 1]) b.add(place(stripBasic(new THREE.CylinderGeometry(0.82, 0.82, 0.09, rich ? 14 : 8).rotateX(Math.PI / 2)), -5.1, 1.32, s * 1.1), STEEL)
  for (let i = 0; i < 6; i++) b.add(place(stripBasic(new THREE.SphereGeometry(0.13, 6, 4)), -5.1 + 0.55 * Math.cos(i * 1.7), 1.45 + 0.55 * Math.abs(Math.sin(i * 1.7)), -0.85 + i * 0.33), FLOAT)
  // Tyres over the side
  for (const s of [-1, 1]) for (const tx of rich ? [-4.6, -2.2, 0.4] : [-3.4, 0.2])
    b.add(place(stripBasic(new THREE.TorusGeometry(0.3, 0.11, 5, 9)), tx, 0.72, s * (beam(tx) + 0.06)), TYRE)

  // Mast and boom, the gantry over the stern, and the wires that hold them up
  const wire = (a: THREE.Vector3, c: THREE.Vector3, r = 0.022) => b.add(pole(a, c, r, r, 3, STEEL))
  b.add(pole(v(0.2, 0.6, 0), MASTHEAD, 0.12, 0.07, 6, TIMBER, true))
  b.add(pole(v(0.1, 2.5, 0), v(-4.5, 4.9, 0), 0.085, 0.06, 5, TIMBER, true))
  b.add(pole(v(0.25, 5.5, -0.75), v(0.25, 5.5, 0.75), 0.04, 0.04, 4, STEEL, true))
  for (const s of [-1, 1]) {
    b.add(pole(v(-6.3, 1, s * 1.45), v(-6.0, 3.5, s * 1.15), 0.085, 0.075, 5, STEEL))
    wire(v(0.3, 6.1, 0), v(-1.6, rail(-1.6), s * beam(-1.6)))
    wire(v(0.3, 6.1, 0), v(2.6, rail(2.6), s * beam(2.6)))
  }
  b.add(pole(v(-6.0, 3.5, -1.3), v(-6.0, 3.5, 1.3), 0.08, 0.08, 5, STEEL, true))
  wire(MASTHEAD, v(7.6, rail(7) + 0.1, 0))
  wire(v(0.3, 6.1, 0), v(-4.5, 4.9, 0))
  wire(v(-4.5, 4.9, 0), v(-6.0, 3.5, 0))
  wire(v(-4.5, 4.85, 0), v(-4.6, 2.05, 0))
  // Funnel, radar and the lamp on the roof
  b.add(pole(v(0.75, 3.7, 0.75), v(0.68, 4.75, 0.75), 0.15, 0.13, 7, ROOF, true))
  b.add(pole(v(1.7, 3.75, -0.5), v(1.7, 4.5, -0.5), 0.05, 0.05, 5, STEEL))
  box(1.7, 4.55, -0.5, 0.18, 0.13, 1.15, HOUSE)
  b.add(place(stripBasic(new THREE.CylinderGeometry(0.17, 0.2, 0.3, 8).rotateZ(Math.PI / 2)), SEARCHLIGHT.x, SEARCHLIGHT.y, 0), STEEL)
  b.add(pole(v(2.75, 3.7, 0), v(2.75, 4.05, 0), 0.05, 0.05, 5, STEEL))
  // One of the crew, out on deck in oilskins to see what on earth that is
  b.add(pole(v(-0.55, 0.62, -0.75), v(-0.55, 1.42, -0.75), 0.2, 0.23, 7, hex('#d9a62b'), true))
  b.add(place(stripBasic(new THREE.SphereGeometry(0.15, 7, 5)), -0.55, 1.63, -0.75), hex('#9a6f52'))
  b.add(place(stripBasic(new THREE.CylinderGeometry(0.17, 0.2, 0.1, 7)), -0.55, 1.74, -0.75), hex('#d9a62b'))

  // —— and now light her ——
  const lamps: Lamp[] = [
    { at: DECK_LAMP, colour: new THREE.Color(1, 0.8, 0.5).multiplyScalar(4.6), reach: 1 },
    { at: v(3.6, 3.0, 0), colour: new THREE.Color(1, 0.62, 0.3).multiplyScalar(0.8), reach: 1 },
    { at: v(-6.9, 2.6, 0), colour: new THREE.Color(1, 0.85, 0.62).multiplyScalar(0.5), reach: 1 },
  ]
  const g = b.build(false)
  const pos = g.attributes.position
  const nor = g.attributes.normal
  const col = g.attributes.color
  const p = v(0, 0, 0)
  const normal = v(0, 0, 0)
  const albedo = new THREE.Color()
  const lit = new THREE.Color()
  const sky = new THREE.Color(0.05, 0.07, 0.11)
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    normal.fromBufferAttribute(nor, i)
    albedo.fromBufferAttribute(col, i)
    lit.copy(sky).multiplyScalar(0.45 + 0.55 * (normal.y * 0.5 + 0.5))
    for (const lamp of lamps) {
      out.subVectors(lamp.at, p)
      const d2 = out.lengthSq()
      const face = Math.max(0, normal.dot(out) / Math.sqrt(d2))
      // The wheelhouse keeps the deck lamp off the foredeck
      const shut = lamp.at === DECK_LAMP ? 1 - smooth(p.x, -0.2, 1.2) * (p.y < 3.6 ? 0.92 : 0.2) : 1
      lit.r += (lamp.colour.r * face * shut) / (0.6 + d2 * 0.35)
      lit.g += (lamp.colour.g * face * shut) / (0.6 + d2 * 0.35)
      lit.b += (lamp.colour.b * face * shut) / (0.6 + d2 * 0.35)
    }
    col.setXYZ(i, albedo.r * lit.r, albedo.g * lit.g, albedo.b * lit.b)
  }

  // Windows go on last, already bright: warm glass, a dark frame between panes, someone standing in one
  const glass = new Batch()
  const pane = (a: THREE.Vector3, along: THREE.Vector3, wide: number, high: number, k: number) => {
    const c = a.clone().addScaledVector(along, wide)
    const up = v(0, high, 0)
    const low = new THREE.Color(2.4, 1.25, 0.42).multiplyScalar(k)
    glass.quad(a, c, c.clone().add(up), a.clone().add(up), low, undefined, low.clone().multiplyScalar(1.5))
  }
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const x0 = 0.62 + i * 0.82
      if (s > 0) pane(v(x0, 2.36, 1.135), v(1, 0, 0), 0.62, 0.66, i === 1 ? 0.8 : 1)
      else pane(v(x0 + 0.62, 2.36, -1.135), v(-1, 0, 0), 0.62, 0.66, i === 1 ? 0.8 : 1)
    }
    pane(v(s > 0 ? 3.7 : 4.3, 1.95, s * 0.56), v(s, 0, 0), 0.6, 0.12, 0.6)
  }
  for (let i = 0; i < 3; i++) {
    pane(v(3.11, 2.36, 0.98 - i * 0.7), v(0, 0, -1), 0.58, 0.68, 1)
    if (i !== 1) pane(v(0.39, 2.42, -0.98 + i * 0.7), v(0, 0, 1), 0.56, 0.6, 0.9)
  }
  // The door aft stands open, and the light falls out of it
  pane(v(0.39, 0.85, -0.3), v(0, 0, 1), 0.6, 2.1, 0.62)
  const lights = glass.build(false)
  const count = pos.count + lights.attributes.position.count
  const all = new THREE.BufferGeometry()
  for (const name of ['position', 'color'] as const) {
    const joined = new Float32Array(count * 3)
    joined.set(g.attributes[name].array as Float32Array, 0)
    joined.set(lights.attributes[name].array as Float32Array, pos.count * 3)
    all.setAttribute(name, new THREE.BufferAttribute(joined, 3))
  }
  all.computeBoundingSphere()
  g.dispose()
  lights.dispose()
  return all
}

const SHINES: Shine[] = [
  // Red to port, green to starboard, white over the stern: each only from its own side
  { at: v(2.9, 3.35, -1.52), colour: [1, 0.05, 0.03], toward: [0.35, 0, -0.94], cut: 0.02, size: 1.25 },
  { at: v(2.9, 3.35, 1.52), colour: [0.06, 1, 0.34], toward: [0.35, 0, 0.94], cut: 0.02, size: 1.25 },
  { at: MASTHEAD, colour: [1, 0.88, 0.7], toward: [0, 1, 0], cut: -2, size: 1.3 },
  { at: v(-6.05, 3.7, 0), colour: [1, 0.9, 0.74], toward: [-1, 0, 0], cut: 0.1, size: 1.5 },
  { at: DECK_LAMP, colour: [1, 0.76, 0.44], toward: [-0.6, 0.2, 0], cut: -0.35, size: 2.0 },
  { at: v(1.75, 2.7, 0), colour: [0.4, 0.2, 0.06], toward: [0, 1, 0], cut: -2, size: 3.6 },
]

export function createTrawler(lowPower: boolean) {
  const group = new THREE.Group()
  group.name = 'Finale trawler'
  const geometry = buildTrawler(!lowPower)
  const hull = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }))
  hull.name = 'Finale trawler hull'

  // Her lamps, and the searchlight's beam: soft cards in one draw
  const corner: number[] = []
  const at: number[] = []
  const tint: number[] = []
  const toward: number[] = []
  const index: number[] = []
  const push = (p: THREE.Vector3, colour: readonly number[], dir: readonly number[], cut: number, size: number, kind: number) => {
    const base = corner.length / 3
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      corner.push(x, y, kind)
      at.push(p.x, p.y, p.z)
      tint.push(colour[0], colour[1], colour[2], size)
      toward.push(dir[0], dir[1], dir[2], cut)
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  for (const s of SHINES) push(s.at, s.colour, s.toward, s.cut, s.size, 0)
  push(SEARCHLIGHT, [1, 0.9, 0.72], [1, 0, 0], 0, 1, 1)
  push(SEARCHLIGHT, [1, 0.94, 0.82], [0, 1, 0], -2, 2.4, 2)
  const cards = new THREE.BufferGeometry()
  cards.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  cards.setAttribute('aCorner', new THREE.Float32BufferAttribute(corner, 3))
  cards.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 4))
  cards.setAttribute('aToward', new THREE.Float32BufferAttribute(toward, 4))
  cards.setIndex(index)
  const uniforms = { uBeam: { value: 0 }, uBeamTo: { value: new THREE.Vector3(60, 0, 0) }, uEyeIn: { value: new THREE.Vector3() }, uGlow: { value: 1 } }
  const lampMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 aCorner;
      attribute vec4 aTint;
      attribute vec4 aToward;
      uniform vec3 uBeamTo, uEyeIn;
      uniform float uBeam;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vKind;
      void main() {
        vUv = aCorner.xy;
        vKind = aCorner.z;
        vTint = aTint.rgb;
        vec3 at = (modelMatrix * vec4(position, 1.0)).xyz;
        if (vKind > 0.5 && vKind < 1.5) {
          // The beam: a long card from the lamp to where it points, turned to face the eye
          vec3 to = uBeamTo - at;
          float u = aCorner.y * 0.5 + 0.5;
          vec3 mid = at + to * u;
          vec3 side = normalize(cross(to, cameraPosition - mid));
          vec3 world = mid + side * aCorner.x * (0.16 + 3.4 * u);
          vTint *= uBeam;
          vUv = vec2(aCorner.x, u);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
          return;
        }
        // Seen from its own side only, and fading over a few degrees either way
        vec3 eye = normalize(uEyeIn - position);
        float seen = smoothstep(aToward.w - 0.1, aToward.w + 0.1, dot(eye, aToward.xyz));
        if (vKind > 1.5) seen = uBeam * (0.35 + 0.65 * max(0.0, eye.x));
        vec3 toEye = cameraPosition - at;
        float far = length(toEye);
        vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x));
        vec3 up = normalize(cross(toEye, right));
        // A lamp a long way off is a point with a little bloom round it, not nothing
        float size = aTint.w * (0.75 + far * 0.0045);
        vTint *= seen;
        vec3 world = at + (right * aCorner.x + up * aCorner.y) * size * step(0.01, seen) + toEye / far * 0.7;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uGlow;
      varying vec2 vUv;
      varying vec3 vTint;
      varying float vKind;
      void main() {
        float k;
        if (vKind > 0.5 && vKind < 1.5) {
          float side = 1.0 - abs(vUv.x);
          k = side * side * (1.0 - vUv.y) * (1.0 - vUv.y) * smoothstep(0.0, 0.015, vUv.y) * 0.34;
        } else {
          float d = length(vUv);
          k = pow(max(0.0, 1.0 - d), 3.0) * 0.42 + exp(-d * d * 190.0) * 11.0;
        }
        if (k < 0.002) discard;
        gl_FragColor = vec4(vTint * k * uGlow, 0.0);
      }`,
  })
  lampMaterial.forceSinglePass = true
  const lamps = new THREE.Mesh(cards, lampMaterial)
  lamps.name = 'Finale trawler lamps'
  lamps.renderOrder = 7
  lamps.frustumCulled = false
  for (const mesh of [hull, lamps]) {
    mesh.visible = false
    mesh.layers.set(DETAIL_LAYER)
    mesh.userData.noShadow = mesh.userData.noCast = true
    group.add(mesh)
  }

  const inverse = new THREE.Matrix4()
  return {
    group,
    hull,
    lamps,
    uniforms,
    triangles: triangles(geometry) + index.length / 3,
    show(on: boolean) {
      hull.visible = lamps.visible = on
    },
    /** Which of her lamps can be seen depends on where they are seen from. */
    seenFrom(eye: THREE.Vector3) {
      group.updateMatrixWorld(true)
      uniforms.uEyeIn.value.copy(eye).applyMatrix4(inverse.copy(group.matrixWorld).invert())
    },
  }
}
export type Trawler = ReturnType<typeof createTrawler>

type Spot = { x: number; z: number; heading: number }

/** The water she turns over: a bow wave down each side and the broad track she leaves, bent where she turned. */
export function createTrack(sea: (x: number, z: number, t: number) => number, lowPower: boolean) {
  const ROWS = lowPower ? 26 : 40
  const COLS = 7
  const pos = new THREE.BufferAttribute(new Float32Array(ROWS * COLS * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const wash = new THREE.BufferAttribute(new Float32Array(ROWS * COLS * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const index: number[] = []
  for (let r = 0; r + 1 < ROWS; r++) for (let c = 0; c + 1 < COLS; c++) {
    const a = r * COLS + c
    index.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', pos)
  geometry.setAttribute('wash', wash)
  geometry.setIndex(index)
  const uniforms = { uTime: { value: 0 }, uTint: { value: new THREE.Color(0.1, 0.13, 0.19) }, uPower: { value: 1 } }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -10,
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec3 wash;
      varying vec3 vWash;
      varying vec2 vAt;
      void main() {
        vWash = wash;
        vAt = position.xz;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uPower;
      uniform vec3 uTint;
      varying vec3 vWash;
      varying vec2 vAt;
      float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        float side = abs(vWash.x), age = vWash.y;
        float lace = 1.0 - abs(n(vAt * 1.1 + vec2(uTime * 0.2, 0.0)) * 0.6 + n(vAt * 2.7 - vec2(0.0, uTime * 0.3)) * 0.4 - 0.5) * 2.0;
        float arms = smoothstep(0.62, 0.86, side) * (1.0 - smoothstep(0.88, 1.0, side)) * exp(-age * 0.028);
        float middle = (1.0 - smoothstep(0.1, 0.5, side)) * exp(-age * 0.03);
        float foam = (arms + middle) * smoothstep(0.35, 0.95, lace + 0.32 * (arms + middle)) + (arms * 0.28 + middle * 0.34);
        gl_FragColor = vec4(uTint, clamp(foam * vWash.z * uPower, 0.0, 0.9));
      }`,
  })
  material.forceSinglePass = true
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Finale trawler track'
  mesh.visible = false
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true
  const at: Spot = { x: 0, z: 0, heading: 0 }
  return {
    mesh,
    uniforms,
    triangles: index.length / 3,
    update(s: number, t: number, track: (back: number, out: Spot) => void, long: number, speed: number) {
      uniforms.uTime.value = s
      for (let r = 0, i = 0; r < ROWS; r++) {
        const k = r / (ROWS - 1)
        const back = long * Math.pow(k, 1.5)
        track(back - TRAWLER_HALF * 0.92, at)
        const half = 0.5 + 2.2 * smooth(back, 0, 5) + 0.12 * back
        const rx = -Math.sin(at.heading)
        const rz = Math.cos(at.heading)
        const fade = (1 - k) * smooth(back, 0, 1.2) * clamp(speed / 4, 0, 1)
        for (let c = 0; c < COLS; c++, i++) {
          const across = (c / (COLS - 1)) * 2 - 1
          const x = at.x + rx * across * half
          const z = at.z + rz * across * half
          pos.setXYZ(i, x, sea(x, z, t) + 0.05, z)
          wash.setXYZ(i, across, back, fade)
        }
      }
      pos.needsUpdate = true
      wash.needsUpdate = true
    },
  }
}
