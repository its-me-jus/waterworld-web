import * as THREE from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { DETAIL_LAYER } from '../quality'
import { skyFill } from '../skyfill'
import { Batch, TAU, UP, hash, hex, merge, paintVerts, place, pole, stripBasic, triangles } from './prop-geo'

/**
 * The quiet boat. A swan pedalo off a seaside boating lake: moulded in white
 * glass fibre, two seats, a paddle wheel under the tail, and a number.
 *
 * Her frame: x toward the beak, y up from the water with one man aboard,
 * z to starboard. Metres.
 */
export const SEAT = { x: -0.34, y: 0.27, z: 0.33, floor: -0.07 }
/** The pedals' axle, and how far a foot travels round it. */
export const CRANK = { x: 0.42, y: 0.1, r: 0.105, foot: 0.13 }
/** The knob of the steering lever, between the seats. */
export const TILLER = new THREE.Vector3(0.3, 0.52, 0)
/** Where a bag goes: on the after deck, under the tail feathers. */
export const BAG_SPOT = new THREE.Vector3(-0.98, 0.42, 0)
/** Half her length and half her width where the water is. */
export const SWAN_HALF = 1.36
export const SWAN_BEAM = 0.74

const WHITE = hex('#e9ebe6')
const WORN = hex('#c9ccc4')
const SHADE = hex('#8f9da6')
const WEED = hex('#5f7a5c')
const INSIDE = hex('#8fb6bd')
const FLOOR = hex('#5f7f88')
const SEAT_BLUE = hex('#4f8796')
const BEAK = hex('#ee7722')
const BLACK = hex('#17191b')
const STEEL = hex('#8b9296')
const RED = hex('#b9402e')

const { lerp, clamp } = THREE.MathUtils
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** 0..1 from `a` to `b`, whichever way round they are. */
const smooth = (x: number, a: number, b: number) => {
  const k = clamp((x - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}

/** A value between the stations of a table, eased so the skin runs fair. */
type Run = readonly (readonly [number, number])[]
function along(run: Run, x: number) {
  if (x <= run[0][0]) return run[0][1]
  for (let i = 1; i < run.length; i++) if (x <= run[i][0]) {
    // Catmull-Rom through the four stations round it
    const [x1, b] = run[i - 1]
    const [x2, c] = run[i]
    const a = run[Math.max(0, i - 2)][1]
    const d = run[Math.min(run.length - 1, i + 1)][1]
    const k = (x - x1) / (x2 - x1)
    return b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)))
  }
  return run[run.length - 1][1]
}
const WIDE: Run = [[-1.5, 0.1], [-1.3, 0.36], [-1, 0.6], [-0.5, 0.75], [0.1, 0.77], [0.6, 0.7], [0.95, 0.54], [1.2, 0.34], [1.36, 0.1]]
const KEEL: Run = [[-1.5, 0.3], [-1.3, 0.08], [-1, -0.12], [-0.5, -0.22], [0.1, -0.23], [0.6, -0.21], [0.95, -0.14], [1.2, 0], [1.36, 0.2]]
const SHEER: Run = [[-1.5, 0.5], [-1.3, 0.45], [-1, 0.4], [-0.5, 0.37], [0.1, 0.37], [0.6, 0.42], [0.95, 0.5], [1.2, 0.52], [1.36, 0.42]]
const WELL = { aft: -0.74, fore: 0.66, half: 0.62 }

/** Rows of points, skinned. `flip` turns it to face the other way. */
function skin(rows: THREE.Vector3[][], flip = false) {
  const pos: number[] = []
  for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < rows[r].length; c++) {
    const a = rows[r][c]
    const b = rows[r + 1][c]
    const d = rows[r][c + 1]
    const e = rows[r + 1][c + 1]
    for (const p of flip ? [a, d, b, b, d, e] : [a, b, d, d, b, e]) pos.push(p.x, p.y, p.z)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** Old gelcoat: chalky on top, green where the lake was, and a season's knocks. */
const gelcoat = (p: THREE.Vector3, _n: THREE.Vector3, c: THREE.Color) => {
  c.copy(WHITE).lerp(WORN, 0.35 * hash(Math.round(p.x * 9) + Math.round(p.y * 7) * 3.1 + Math.round(p.z * 8) * 7.7))
  c.lerp(WEED, 0.75 * (1 - smooth(p.y + 0.05 * Math.sin(p.x * 7) + 0.03 * Math.sin(p.x * 19), -0.06, 0.09)))
}

/** A tube through some points, its girth given at each: [x, y, tall, wide]. */
function tube(path: readonly (readonly [number, number, number, number])[], rings: number, sides: number) {
  const line = new THREE.CatmullRomCurve3(path.map(([x, y]) => v(x, y, 0)), false, 'centripetal')
  const tall: Run = path.map((p, i) => [i, p[2]])
  const wide: Run = path.map((p, i) => [i, p[3]])
  const rows: THREE.Vector3[][] = []
  for (let r = 0; r <= rings; r++) {
    const u = r / rings
    const at = line.getPoint(u)
    const go = line.getTangent(u)
    const k = u * (path.length - 1)
    const a = along(tall, k)
    const b = along(wide, k)
    const row: THREE.Vector3[] = []
    for (let s = 0; s <= sides; s++) {
      const w = (s / sides) * TAU
      row.push(v(at.x - go.y * Math.cos(w) * a, at.y + go.x * Math.cos(w) * a, Math.sin(w) * b))
    }
    rows.push(row)
  }
  return skin(rows)
}

/** The S: breast, the long recurve, and over at the top to a bowed head. */
const NECK = [
  [0.5, 0.16, 0.3, 0.5], [0.86, 0.26, 0.36, 0.47], [1.16, 0.46, 0.315, 0.37], [1.315, 0.78, 0.22, 0.25], [1.27, 1.12, 0.165, 0.178],
  [1.12, 1.45, 0.138, 0.142], [1.04, 1.78, 0.124, 0.122], [1.1, 2.08, 0.118, 0.112], [1.27, 2.29, 0.122, 0.112], [1.44, 2.35, 0.128, 0.116],
] as const
const HEAD = v(1.47, 2.33, 0)

/** One wing, folded: a shell over the flank with its feathers moulded in three rows. */
function buildWing(side: 1 | -1, rich: boolean) {
  const top: Run = [[-1.86, 0.83], [-1.5, 0.92], [-1.05, 0.93], [-0.55, 0.83], [-0.1, 0.74], [0.2, 0.62], [0.42, 0.44], [0.5, 0.33]]
  const low: Run = [[-1.86, 0.74], [-1.5, 0.46], [-1.05, 0.3], [-0.55, 0.2], [-0.1, 0.16], [0.2, 0.17], [0.42, 0.24], [0.5, 0.31]]
  const out: Run = [[-1.86, 0.2], [-1.5, 0.4], [-1.05, 0.62], [-0.55, 0.76], [-0.1, 0.79], [0.2, 0.76], [0.42, 0.7], [0.5, 0.66]]
  const N = rich ? 64 : 34
  const M = rich ? 16 : 10
  const colours: number[] = []
  const shade = new THREE.Color()
  const outer: THREE.Vector3[][] = []
  const inner: THREE.Vector3[][] = []
  const tone: number[][] = []
  for (let i = 0; i <= N; i++) {
    const x = lerp(-1.86, 0.5, i / N)
    const hi = along(top, x)
    const lo = along(low, x)
    const z = along(out, x)
    const rowOut: THREE.Vector3[] = []
    const rowIn: THREE.Vector3[] = []
    const rowTone: number[] = []
    for (let j = 0; j <= M; j++) {
      const w = j / M
      const y = lerp(lo, hi, w)
      // Fullest a third of the way up, leaning in to the top edge
      const belly = 0.075 * Math.sin(Math.PI * Math.min(1, 0.12 + w * 0.88)) * smooth(x, -1.86, -1.3)
      // Three rows of feathers. Each lies over the one below and ends in a scallop
      const lean = (y - 0.2) * 0.32
      let lift = 0
      let dark = 0
      for (const [edge, count, deep] of [[0.7, 11, 0.17], [0.4, 9, 0.2]] as const) {
        const f = ((x - lean) * count) / 2.36
        const scallop = Math.pow(Math.abs(Math.sin(Math.PI * f)), 0.7)
        const line = edge - deep * (scallop - 0.5)
        lift += 0.02 * smooth(w, line - 0.03, line + 0.03)
        dark = Math.max(dark, smooth(w, line - 0.16, line) * (1 - smooth(w, line, line + 0.05)))
      }
      // The long ones at the back part from each other
      const f = ((x - lean) * 7) / 2.36
      const split = Math.pow(1 - Math.abs(Math.sin(Math.PI * f)), 5) * (1 - smooth(w, 0.2, 0.36))
      dark = Math.max(dark, split)
      rowOut.push(v(x, y, side * (z + belly + lift - 0.02 * split)))
      rowIn.push(v(x, y, side * (z + belly - 0.05)))
      rowTone.push(dark)
    }
    outer.push(rowOut)
    inner.push(rowIn)
    tone.push(rowTone)
  }
  const face = skin(outer, side > 0)
  for (let r = 0; r < N; r++) for (let c = 0; c < M; c++) {
    const a = tone[r][c]
    const b = tone[r + 1][c]
    const d = tone[r][c + 1]
    const e = tone[r + 1][c + 1]
    for (const k of side > 0 ? [a, d, b, b, d, e] : [a, b, d, d, b, e]) {
      shade.copy(WHITE).lerp(SHADE, 0.72 * k)
      colours.push(shade.r, shade.g, shade.b)
    }
  }
  face.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3))
  const back = paintVerts(skin(inner, side < 0), (_p, _n, c) => { c.copy(WORN) })
  // The rolled edge that joins the two, all the way round
  const rim: THREE.Vector3[][] = []
  const edge = (i: number, j: number) => {
    const a = outer[i][j]
    const b = inner[i][j]
    const lift = j === M ? 0.022 : j === 0 ? -0.012 : 0
    rim.push([a, v((a.x + b.x) / 2, (a.y + b.y) / 2 + lift, (a.z + b.z) / 2), b])
  }
  for (let i = 0; i <= N; i++) edge(i, M)
  for (let j = M - 1; j >= 0; j--) edge(N, j)
  for (let i = N - 1; i >= 0; i--) edge(i, 0)
  for (let j = 1; j <= M; j++) edge(0, j)
  return [face, back, paintVerts(skin(rim, side < 0), (_p, _n, c) => { c.copy(WHITE) })]
}

function buildBody(rich: boolean) {
  const parts: THREE.BufferGeometry[] = []
  const N = rich ? 34 : 20
  const M = rich ? 18 : 12
  // —— the hull, keel to rail ——
  const under: THREE.Vector3[][] = []
  for (let i = 0; i <= N; i++) {
    const x = lerp(-1.5, 1.36, i / N)
    const row: THREE.Vector3[] = []
    for (let j = 0; j <= M; j++) {
      const a = Math.PI * (j / M)
      const c = Math.cos(a)
      const s = Math.sin(a)
      const w = along(WIDE, x)
      row.push(v(x, along(SHEER, x) - (along(SHEER, x) - along(KEEL, x)) * Math.pow(s, 0.62), w * Math.sign(c) * Math.pow(Math.abs(c), 0.72)))
    }
    under.push(row)
  }
  // Closed at the stern, behind the wheel
  under.unshift(under[0].map(() => v(-1.5, 0.5, 0)))
  parts.push(paintVerts(skin(under, true), gelcoat))
  // —— the decks, and the well between them ——
  const deck = (from: number, to: number, steps: number, dome: (x: number) => number) => {
    const rows: THREE.Vector3[][] = []
    for (let i = 0; i <= steps; i++) {
      const x = lerp(from, to, i / steps)
      const row: THREE.Vector3[] = []
      for (let j = 0; j <= 10; j++) {
        const k = (j / 10) * 2 - 1
        row.push(v(x, along(SHEER, x) + dome(x) * (1 - k * k), -k * along(WIDE, x)))
      }
      rows.push(row)
    }
    parts.push(paintVerts(skin(rows, true), gelcoat))
  }
  deck(-1.5, WELL.aft, 6, x => 0.03 + 0.05 * smooth(x, -1.1, -1.5))
  deck(WELL.fore, 1.3, 5, () => 0.12)
  // Side decks, from the rail in to the edge of the well
  for (const s of [1, -1]) {
    const rows: THREE.Vector3[][] = []
    for (let i = 0; i <= 8; i++) {
      const x = lerp(WELL.aft, WELL.fore, i / 8)
      rows.push([v(x, along(SHEER, x), s * along(WIDE, x)), v(x, along(SHEER, x) + 0.012, s * WELL.half), v(x, SEAT.floor, s * (WELL.half - 0.05)), v(x, SEAT.floor, 0)])
    }
    parts.push(paintVerts(skin(rows, s > 0), (p, _n, c) => {
      c.copy(p.y > 0.3 ? WHITE : p.y > 0 ? INSIDE : FLOOR)
    }))
  }
  // The bulkheads at each end of the well
  for (const [x, turn] of [[WELL.aft, false], [WELL.fore, true]] as const) {
    const high = along(SHEER, x) + (turn ? 0.12 : 0.03)
    const rows = [
      [v(x, SEAT.floor, -WELL.half), v(x, SEAT.floor, 0), v(x, SEAT.floor, WELL.half)],
      [v(x, along(SHEER, x), -WELL.half), v(x, high, 0), v(x, along(SHEER, x), WELL.half)],
    ]
    parts.push(paintVerts(skin(rows, !turn), (_p, _n, c) => { c.copy(INSIDE) }))
  }

  // —— neck, head, tail ——
  parts.push(paintVerts(tube(NECK, rich ? 40 : 24, rich ? 20 : 13), (p, n, c) => {
    gelcoat(p, n, c)
    // A century of hire hands on the back of the neck
    c.lerp(SHADE, 0.3 * smooth(p.y, 1.9, 1.1) * smooth(p.y, 0.6, 1.1) * smooth(-n.x, 0.5, 1))
  }))
  const turnedUp = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), -0.24)
  const bow = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), -0.2)
  parts.push(paintVerts(place(stripBasic(new THREE.SphereGeometry(1, rich ? 22 : 14, rich ? 16 : 10)), HEAD.x, HEAD.y, HEAD.z, bow, 0.215, 0.146, 0.128), (_p, _n, c) => { c.copy(WHITE) }))
  // Bill: flat and broad at the tip, a black edge along the gape, a black nail, the knob
  const bill: THREE.Vector3[][] = []
  const B = rich ? 9 : 6
  const S = rich ? 14 : 9
  const forward = v(1, -0.36, 0).normalize()
  const up = v(0.36, 1, 0).normalize()
  for (let i = 0; i <= B; i++) {
    const k = i / B
    const at = v(1.585, 2.325, 0).addScaledVector(forward, 0.4 * k)
    const high = lerp(0.082, 0.026, Math.pow(k, 0.7)) * (k > 0.99 ? 0.25 : 1)
    const wide = lerp(0.078, 0.058, Math.sin(k * 1.5)) * (k > 0.99 ? 0.3 : 1)
    const row: THREE.Vector3[] = []
    for (let j = 0; j <= S; j++) {
      const a = (j / S) * TAU
      row.push(at.clone().addScaledVector(up, Math.cos(a) * high).add(v(0, 0, Math.sin(a) * wide)))
    }
    bill.push(row)
  }
  parts.push(paintVerts(skin(bill), (p, _n, c) => {
    const k = p.clone().sub(v(1.585, 2.325, 0)).dot(forward) / 0.4
    c.copy(BEAK)
    if (k > 0.9) c.copy(BLACK)
  }))
  parts.push(paintVerts(place(stripBasic(new THREE.SphereGeometry(1, rich ? 12 : 8, rich ? 9 : 6)), 1.648, 2.378, 0, bow, 0.05, 0.043, 0.038), (_p, _n, c) => { c.copy(BLACK) }))
  for (const s of [1, -1]) parts.push(pole(v(1.6, 2.29, s * 0.077), v(1.9, 2.19, s * 0.06), 0.006, 0.004, 4, BLACK))
  // The rump, that the wings close over
  parts.push(paintVerts(place(stripBasic(new THREE.SphereGeometry(1, rich ? 18 : 11, rich ? 11 : 7)), -1.42, 0.5, 0, turnedUp, 0.4, 0.25, 0.37), (p, n, c) => {
    c.copy(WHITE).lerp(SHADE, 0.45 * smooth(n.y, 0.1, -0.7) + 0.2 * smooth(p.x, -1.6, -1.2))
  }))
  // Tail: a short upswept point of overlapping feathers
  for (let i = 0; i < (rich ? 7 : 5); i++) {
    const k = i / (rich ? 6 : 4) * 2 - 1
    const g = stripBasic(new THREE.SphereGeometry(1, 8, 6))
    const q = new THREE.Quaternion().setFromAxisAngle(UP, k * 0.36).multiply(new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), -0.62 + 0.16 * Math.abs(k)))
    parts.push(paintVerts(place(g, -1.7 + 0.1 * Math.abs(k), 0.78 - 0.09 * Math.abs(k), k * 0.15, q, 0.34, 0.032, 0.085), (p, _n, c) => { c.copy(WHITE).lerp(SHADE, 0.4 * smooth(p.x, -1.7, -1.4)) }))
  }
  parts.push(...buildWing(1, rich), ...buildWing(-1, rich))

  // —— what a paying customer gets ——
  const b = new Batch()
  const box = (x: number, y: number, z: number, lx: number, ly: number, lz: number, colour: THREE.Color, tilt = 0) =>
    b.add(place(stripBasic(new THREE.BoxGeometry(lx, ly, lz)), x, y, z, new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), tilt)), colour)
  for (const s of [1, -1]) {
    box(SEAT.x + 0.02, SEAT.y - 0.05, s * SEAT.z, 0.46, 0.1, 0.5, SEAT_BLUE, 0.06)
    box(SEAT.x - 0.27, SEAT.y + 0.22, s * SEAT.z, 0.07, 0.52, 0.5, SEAT_BLUE, 0.2)
    box(SEAT.x - 0.27, SEAT.y + 0.44, s * SEAT.z, 0.085, 0.06, 0.4, WHITE, 0.2)
  }
  b.add(pole(v(0.2, SEAT.floor, 0), v(TILLER.x, TILLER.y - 0.02, 0), 0.016, 0.012, 7, STEEL, true))
  b.add(place(stripBasic(new THREE.SphereGeometry(1, 10, 8)), TILLER.x, TILLER.y, 0, undefined, 0.034), RED)
  b.add(pole(v(CRANK.x, CRANK.y, -0.6), v(CRANK.x, CRANK.y, 0.6), 0.016, 0.016, 6, STEEL))
  // A cleat and the end of the rope she was tied up with
  b.add(pole(v(1.02, 0.66, -0.07), v(1.02, 0.66, 0.07), 0.013, 0.013, 5, STEEL, true))
  parts.push(b.build(false))
  const whole = merge(parts)
  const g = toCreasedNormals(whole, 0.75)
  whole.dispose()
  return g
}

/** Both pairs of pedals on their one axle, turning about its own z. */
function buildCranks(rich: boolean) {
  const b = new Batch()
  const n = rich ? 6 : 5
  for (const s of [1, -1]) for (const f of [1, -1]) {
    const z = s * SEAT.z + f * CRANK.foot * 0.62
    const y = f * CRANK.r
    b.add(pole(v(0, 0, z - f * 0.04), v(0, y, z - f * 0.04), 0.013, 0.013, n, STEEL, true))
    b.add(pole(v(0, y, z - 0.055), v(0, y, z + 0.055), 0.028, 0.028, n, BLACK, true))
  }
  return b.build(false)
}

/** The wheel that does the work, under the tail. */
function buildWheel(rich: boolean) {
  const b = new Batch()
  const blades = rich ? 8 : 6
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * TAU
    const q = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), a)
    b.add(place(stripBasic(new THREE.BoxGeometry(0.018, 0.15, 0.36)), -Math.sin(a) * 0.19, Math.cos(a) * 0.19, 0, q), i % 2 ? WORN : RED)
  }
  for (const s of [1, -1]) b.add(place(stripBasic(new THREE.TorusGeometry(0.2, 0.014, 4, rich ? 18 : 12)), 0, 0, s * 0.18), STEEL)
  b.add(pole(v(0, 0, -0.24), v(0, 0, 0.24), 0.02, 0.02, 6, STEEL, true))
  return b.build(false)
}

/**
 * The number, the notice and the painted eyes, each a patch laid on the shell.
 * One small picture for all of them.
 */
function buildPaint(body: THREE.BufferGeometry) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const g = canvas.getContext('2d') as CanvasRenderingContext2D
  // Her number, repainted once and sun-bleached since
  g.fillStyle = '#22548c'
  g.font = '900 214px "Arial Black", Impact, Arial, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('9', 104, 134)
  g.font = '700 25px Arial, sans-serif'
  g.textAlign = 'left'
  g.fillText('MAX. 2 PERSONS', 8, 243)
  // Worn through in flecks
  g.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 260; i++) {
    g.globalAlpha = 0.35 + 0.6 * hash(i * 3.7)
    g.beginPath()
    g.ellipse(hash(i * 1.3) * 250, hash(i * 2.9) * 256, 1 + 5 * hash(i * 5.1) ** 3 * 2, 1 + 2 * hash(i * 6.3), hash(i) * 3, 0, TAU)
    g.fill()
  }
  g.globalCompositeOperation = 'source-over'
  g.globalAlpha = 1
  // The eye. Forward is to the right: a black lore from the bill, and a calm, half-closed look
  g.fillStyle = '#15171a'
  g.beginPath()
  g.moveTo(512, 92)
  g.quadraticCurveTo(440, 96, 396, 74)
  g.quadraticCurveTo(352, 58, 326, 92)
  g.quadraticCurveTo(318, 128, 362, 144)
  g.quadraticCurveTo(430, 150, 512, 198)
  g.fill()
  g.fillStyle = '#f3f1e8'
  g.beginPath()
  g.ellipse(368, 108, 25, 19, 0.1, 0, TAU)
  g.fill()
  g.fillStyle = '#1d3f63'
  g.beginPath()
  g.arc(373, 109, 16, 0, TAU)
  g.fill()
  g.fillStyle = '#07090b'
  g.beginPath()
  g.arc(374, 109, 9.5, 0, TAU)
  g.fill()
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.arc(380, 103, 4.5, 0, TAU)
  g.fill()
  // The lid, painted down over a third of it, and three lashes somebody was proud of
  g.fillStyle = '#9fb9c9'
  g.beginPath()
  g.ellipse(367, 95, 30, 12, 0.08, 0, TAU)
  g.fill()
  g.strokeStyle = '#0b0d0f'
  g.lineWidth = 5
  g.beginPath()
  g.ellipse(367, 101, 30, 11, 0.08, Math.PI * 1.02, TAU * 0.99, true)
  g.stroke()
  g.lineWidth = 4
  for (const [x, y, dx, dy] of [[340, 98, -16, -10], [347, 90, -13, -16], [358, 85, -7, -19]]) {
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + dx * 0.8, y + dy * 0.4, x + dx, y + dy)
    g.stroke()
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4

  const solid = new THREE.Mesh(body)
  const ray = new THREE.Raycaster()
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  /** A picture `w` by `h` metres round (x, y), pressed onto her side. `box` is where it is in the atlas: left, top, right, bottom. */
  const press = (side: 1 | -1, x: number, y: number, w: number, h: number, box: readonly [number, number, number, number], n: number, m: number, turn = 0) => {
    const points: THREE.Vector3[][] = []
    const normals: THREE.Vector3[][] = []
    for (let i = 0; i <= n; i++) {
      points.push([])
      normals.push([])
      for (let j = 0; j <= m; j++) {
        const a = (i / n - 0.5) * w
        const b = (0.5 - j / m) * h
        const px = x + a * Math.cos(turn) - b * Math.sin(turn)
        const py = y + a * Math.sin(turn) + b * Math.cos(turn)
        ray.set(v(px, py, side * 2), v(0, 0, -side))
        const hit = ray.intersectObject(solid)[0]
        const normal = hit?.face?.normal ?? v(0, 0, side)
        points[i].push((hit?.point ?? v(px, py, side * 0.6)).clone().addScaledVector(normal, 0.005))
        normals[i].push(normal.clone())
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const quad = [[i, j], [i, j + 1], [i + 1, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]
      if (side < 0) quad.reverse()
      for (const [a, b] of quad) {
        pos.push(...points[a][b].toArray())
        nor.push(...normals[a][b].toArray())
        // Written to be read from outside, whichever side it is on
        const k = box[0] < 256 && side < 0 ? 1 - a / n : a / n
        uv.push(lerp(box[0], box[2], k) / 512, 1 - lerp(box[1], box[3], b / m) / 256)
      }
    }
  }
  for (const side of [1, -1] as const) {
    press(side, 0.79, 0.29, 0.34, 0.36, [6, 18, 202, 226], 8, 8)
    press(side, 0.79, 0.072, 0.38, 0.046, [4, 228, 226, 256], 8, 1)
    press(side, 1.525, 2.34, 0.27, 0.2, [306, 40, 512, 200], 10, 7, -0.2)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  return { geometry, map }
}

/** Depth and no colour, over the well: the sea stays out of it (see the canoe's lid). */
function buildLid() {
  const g = new THREE.PlaneGeometry(WELL.fore - WELL.aft, WELL.half * 2).rotateX(-Math.PI / 2)
  g.translate((WELL.fore + WELL.aft) / 2, 0.34, 0)
  g.deleteAttribute('uv')
  g.deleteAttribute('normal')
  return g
}

export function createSwan(lowPower: boolean) {
  const rich = !lowPower
  const group = new THREE.Group()
  group.name = 'Finale swan'
  /** How much of the sky's light she shows in the shade: none of it when she is to be an outline. */
  const fill = { value: 1 }
  const sheen = (key: string, albedo: string) => (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uFill = fill
    shader.fragmentShader = `uniform float uFill; // ${key}\n` + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        vec3 fillN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        float graze = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
        totalEmissiveRadiance *= ${albedo} * uFill * (0.55 + 0.9 * (fillN.y * 0.5 + 0.5) + 0.5 * graze);
      }`,
    )
  }
  const shell = skyFill(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, emissive: '#7d8ea6', emissiveIntensity: 1.5, side: THREE.DoubleSide }))
  shell.onBeforeCompile = sheen('shell', 'vColor.rgb')
  shell.customProgramCacheKey = () => 'finale-swan-1'

  let count = 0
  const part = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, onto: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(geometry, material)
    // The moon is moved for each shot, and white on white shows every seam of a shadow map
    mesh.userData.noShadow = true
    mesh.name = `Finale swan ${name}`
    mesh.layers.set(DETAIL_LAYER)
    mesh.visible = false
    count += triangles(geometry)
    onto.add(mesh)
    return mesh
  }
  const bodyGeometry = buildBody(rich)
  const body = part('body', bodyGeometry, shell)
  const cranks = part('pedals', buildCranks(rich), shell)
  cranks.position.set(CRANK.x, CRANK.y, 0)
  const wheel = part('wheel', buildWheel(rich), shell)
  wheel.position.set(-1.3, -0.07, 0)
  const { geometry, map } = buildPaint(bodyGeometry)
  const enamel = skyFill(new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.5, emissive: '#7d8ea6', emissiveIntensity: 1.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }))
  enamel.onBeforeCompile = sheen('enamel', 'diffuseColor.rgb')
  enamel.customProgramCacheKey = () => 'finale-swan-paint-1'
  const paint = part('paint', geometry, enamel)
  const lid = part('lid', buildLid(), new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, side: THREE.DoubleSide }))
  lid.renderOrder = -5
  const meshes = [body, cranks, wheel, paint, lid]
  return {
    group,
    cranks,
    wheel,
    fill,
    triangles: count,
    show(visible: boolean) {
      for (const mesh of meshes) mesh.visible = visible
    },
    /** `turns` of the pedals since the start. */
    drive(turns: number) {
      cranks.rotation.z = -turns * TAU
      wheel.rotation.z = -turns * TAU * 1.6
    },
  }
}
export type Swan = ReturnType<typeof createSwan>

/**
 * How she lies on the drawn sea: like a cork. She follows the swell at four
 * points, leans toward whoever is in her, and sits as deep as she is loaded.
 */
export function createBobbing(sea: (x: number, z: number, t: number) => number) {
  const q = new THREE.Quaternion()
  const tip = new THREE.Quaternion()
  const X = v(1, 0, 0)
  const Z = v(0, 0, 1)
  const now = { y: 0, pitch: 0, roll: 0 }
  let fresh = true
  return {
    snap() {
      fresh = true
    },
    update(dt: number, t: number, x: number, z: number, heading: number, load: { down: number; pitch: number; roll: number }, onto: THREE.Object3D) {
      const cx = Math.cos(heading)
      const cz = Math.sin(heading)
      const bow = sea(x + cx * 1.1, z + cz * 1.1, t)
      const stern = sea(x - cx * 1.1, z - cz * 1.1, t)
      const star = sea(x - cz * 0.6, z + cx * 0.6, t)
      const port = sea(x + cz * 0.6, z - cx * 0.6, t)
      const y = (bow + stern + star + port) / 4
      const pitch = Math.atan2(bow - stern, 2.2) * 0.85
      const roll = Math.atan2(port - star, 1.2) * 0.7
      const k = fresh ? 1 : 1 - Math.exp(-dt * 7)
      fresh = false
      now.y += (y - now.y) * (fresh ? 1 : Math.min(1, k * 1.8))
      now.pitch += (pitch - now.pitch) * k
      now.roll += (roll - now.roll) * k
      onto.position.set(x, now.y - load.down, z)
      onto.quaternion.setFromAxisAngle(UP, -heading)
        .multiply(q.setFromAxisAngle(Z, now.pitch + load.pitch))
        .multiply(tip.setFromAxisAngle(X, now.roll + load.roll))
      onto.updateMatrixWorld(true)
    },
  }
}

/**
 * What she does to the water: a collar where she sits in it, two long lines
 * from her breast, and the wheel's bubbling under her tail. In moonlight, so it
 * is silver and there is not much of it.
 */
export function createSwanWake(sea: (x: number, z: number, t: number) => number, lowPower: boolean) {
  const ROWS = lowPower ? 26 : 40
  const COLS = 11
  const RING = lowPower ? 26 : 36
  const verts = ROWS * COLS + RING * 3
  const pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage)
  // x across the track (-1..1) or out from the hull (0..1), y metres astern, z 0 track, 1 hull, w strength
  const wash = new THREE.BufferAttribute(new Float32Array(verts * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const index: number[] = []
  for (let r = 0; r + 1 < ROWS; r++) for (let c = 0; c + 1 < COLS; c++) {
    const a = r * COLS + c
    index.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1)
  }
  for (let i = 0; i < RING; i++) for (let k = 0; k < 2; k++) {
    const a = ROWS * COLS + i * 3 + k
    const c = ROWS * COLS + ((i + 1) % RING) * 3 + k
    index.push(a, c, a + 1, a + 1, c, c + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(index)
  geometry.setAttribute('position', pos)
  geometry.setAttribute('wash', wash)
  const uniforms = { uTime: { value: 0 }, uTint: { value: new THREE.Color(0.3, 0.37, 0.47) }, uChurn: { value: 1 } }
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms,
    vertexShader: `
      attribute vec4 wash;
      varying vec4 vWash;
      varying vec2 vAt;
      void main(){
        vWash = wash;
        vAt = position.xz;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float uTime, uChurn;
      uniform vec3 uTint;
      varying vec4 vWash;
      varying vec2 vAt;
      float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 p = vAt * 3.1;
        float a = n(p + vec2(uTime * .2, 0.)), b = n(p * 2.3 - vec2(0., uTime * .3));
        float lace = 1. - abs(a * .62 + b * .38 - .5) * 2.;
        float foam;
        if (vWash.z > .5) {
          float edge = 1. - vWash.x;
          foam = smoothstep(.55, 1., edge) * .34 + smoothstep(1. - edge * .45, 1.12 - edge * .3, lace + edge * .1) * edge * .5;
        } else {
          float side = abs(vWash.x), age = vWash.y;
          float arms = smoothstep(.7, .86, side) * (1. - smoothstep(.88, 1., side)) * exp(-age * .09);
          float second = smoothstep(.42, .56, side) * (1. - smoothstep(.58, .7, side)) * exp(-age * .16) * .5;
          float churn = (1. - smoothstep(.0, .24, side)) * exp(-age * .34) * uChurn;
          foam = (arms + second) * (.24 + .3 * smoothstep(.5, .95, lace));
          foam += churn * smoothstep(.62, .95, lace) * .9;
          foam *= smoothstep(0., .6, age);
        }
        gl_FragColor = vec4(uTint, clamp(foam * vWash.w, 0., .85));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Finale swan wake'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 2
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true
  const p = v(0, 0, 0)
  const at = { x: 0, z: 0, heading: 0 }
  return {
    mesh,
    uniforms,
    triangles: index.length / 3,
    /** `track(back)` says where she was that many metres ago; `long` how much track there is, `speed` how hard she is driven. */
    update(t: number, boat: THREE.Object3D, track: (back: number, out: { x: number; z: number; heading: number }) => void, long: number, speed: number) {
      uniforms.uTime.value = t
      let i = 0
      const push = clamp(speed / 1.2, 0, 1)
      for (let r = 0; r < ROWS; r++) {
        const k = r / (ROWS - 1)
        const back = long * k * k
        track(back - 0.7, at)
        const half = 0.42 + 0.34 * back
        const rx = -Math.sin(at.heading)
        const rz = Math.cos(at.heading)
        for (let c = 0; c < COLS; c++, i++) {
          const across = (c / (COLS - 1)) * 2 - 1
          const x = at.x + rx * across * half
          const z = at.z + rz * across * half
          pos.setXYZ(i, x, sea(x, z, t) + 0.016, z)
          wash.setXYZW(i, across, back, 0, (1 - k) * push)
        }
      }
      for (let j = 0; j < RING; j++) {
        const a = (j / RING) * TAU
        const x = Math.cos(a) * SWAN_HALF * 0.93
        const s = Math.sin(a)
        const wide = SWAN_BEAM * Math.pow(Math.abs(s), 0.75) * Math.sign(s)
        for (let k = 0; k < 3; k++, i++) {
          const out = k === 0 ? -0.06 : k === 1 ? 0.06 : 0.16 + 0.12 * push * smooth(Math.cos(a), 0.2, 1)
          p.set(x + Math.cos(a) * out, 0, wide + s * out).applyMatrix4(boat.matrixWorld)
          pos.setXYZ(i, p.x, sea(p.x, p.z, t) + 0.02, p.z)
          wash.setXYZW(i, k / 2, 0, 1, 0.5 + 0.5 * push)
        }
      }
      pos.needsUpdate = true
      wash.needsUpdate = true
    },
  }
}
