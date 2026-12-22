import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'
import { skyFill } from '../skyfill'
import type { IslanderRig } from '../tribe/npc-mesh'
import { createActor, type Side } from './finale-pose'
import { TAU, fill, hex, paintVerts, place, pole, stripBasic } from './prop-geo'

/**
 * The two in the boat: Vince, in person at last, and you.
 *
 * Both are cut from an islander's own body, so they have the same hands, the
 * same working face and the same skin of light as everyone else on the island,
 * and need no shader of their own. The islander's dress is left behind, what
 * remains is recoloured and let out into clothes, and the things that make them
 * who they are (a flying cap, a mask pushed up) are laid over the top.
 *
 * Each has a skeleton to itself and a rig just large enough for `createActor`.
 * They face their own -Z, right hand on +X, like the islanders.
 */
export type FigureKind = 'vince' | 'you'

const LEATHER = hex('#6b4327')
const LEATHER_DARK = hex('#43291a')
const FLEECE = hex('#d9c7a2')
const CANVAS = hex('#8a7f62')
const BOOT = hex('#2f211a')
const SILK = hex('#ece6d6')
const BRASS = hex('#b18a45')
const LENS = hex('#7fb0b4')
const WHISKER = hex('#8f5a2c')
const FAIR = hex('#d99c7c')
const SUIT = hex('#2a3b3f')
const SUIT_PANEL = hex('#18272c')
const ORANGE = hex('#d66a35')
const TANNED = hex('#a9795a')
const RUBBER = hex('#1c2628')
/** What the islander the bodies are cut from is painted with. */
const DONOR = hex('#8f5d3c')

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const { lerp, clamp } = THREE.MathUtils
const bell = (x: number) => Math.exp(-x * x)
/** 0..1 from `a` to `b`, whichever way round they are. */
const smooth = (x: number, a: number, b: number) => {
  const k = clamp((x - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}

/** Joints in the body's own metres, as npc-mesh.ts lays them down. */
const HEAD_Y = 1.555
const THIGH = 0.42
const SHIN = 0.42
const ANKLE = 0.079

type Part = { geometry: THREE.BufferGeometry; bone: string | ((p: THREE.Vector3) => [string, string, number]) }

/** Runs of triangles that share corners, in the order they were built: the torso, an arm, a hand, a leg... */
function runs(index: ArrayLike<number>) {
  const out: { lo: number; hi: number; first: number; last: number }[] = []
  for (let i = 0; i < index.length; i += 3) {
    const lo = Math.min(index[i], index[i + 1], index[i + 2])
    const hi = Math.max(index[i], index[i + 1], index[i + 2])
    const r = out[out.length - 1]
    if (r && lo <= r.hi) {
      r.lo = Math.min(r.lo, lo)
      r.hi = Math.max(r.hi, hi)
      r.last = i + 3
    } else out.push({ lo, hi, first: i, last: i + 3 })
  }
  return out
}

const X = v(1, 0, 0)
const Y = v(0, 1, 0)
const Z = v(0, 0, 1)
const turned = (axis: THREE.Vector3, angle: number) => new THREE.Quaternion().setFromAxisAngle(axis, angle)

/** Rows of points into a surface. */
function sheet(rows: THREE.Vector3[][], color: THREE.Color, flip = false) {
  const pos: number[] = []
  const index: number[] = []
  const w = rows[0].length
  for (const row of rows) for (const p of row) pos.push(p.x, p.y, p.z)
  for (let r = 0; r + 1 < rows.length; r++) for (let c = 0; c + 1 < w; c++) {
    const a = r * w + c
    if (flip) index.push(a, a + 1, a + w, a + w, a + 1, a + w + 1)
    else index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  // Where a ring closes on itself the two edges share a normal
  const n = g.attributes.normal
  for (let r = 0; r < rows.length; r++) {
    const a = r * w
    const b = a + w - 1
    if (rows[r][0].distanceToSquared(rows[r][w - 1]) > 1e-10) continue
    const m = v(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize()
    n.setXYZ(a, m.x, m.y, m.z)
    n.setXYZ(b, m.x, m.y, m.z)
  }
  return fill(stripBasic(g), color)
}
/** A soft tube along some points, its thickness given at each. */
function rope(points: readonly THREE.Vector3[], thick: (k: number) => number, color: THREE.Color, sides: number, rings: number, closed = false, flat = 1) {
  const line = new THREE.CatmullRomCurve3(points as THREE.Vector3[], closed, 'centripetal')
  const frames = line.computeFrenetFrames(rings, closed)
  const rows: THREE.Vector3[][] = []
  for (let r = 0; r <= rings; r++) {
    const k = r / rings
    const at = line.getPointAt(k)
    const t = Math.max(0.0005, thick(k))
    const row: THREE.Vector3[] = []
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * TAU
      row.push(at.clone().addScaledVector(frames.normals[r], Math.cos(a) * t).addScaledVector(frames.binormals[r], Math.sin(a) * t * flat))
    }
    rows.push(row)
  }
  return sheet(rows, color)
}
const ball = (x: number, y: number, z: number, rx: number, ry: number, rz: number, color: THREE.Color, n: number, q?: THREE.Quaternion) =>
  fill(place(stripBasic(new THREE.SphereGeometry(1, n, Math.max(5, n - 3))), x, y, z, q, rx, ry, rz), color)

function dress(kind: FigureKind, donor: THREE.SkinnedMesh, rich: boolean) {
  const from = donor.geometry
  const index = (from.index as THREE.BufferAttribute).array
  const pos = from.attributes.position
  const nor = from.attributes.normal
  const col = from.attributes.color
  const uv = from.attributes.uv
  const skinIndex = from.attributes.skinIndex
  const skinWeight = from.attributes.skinWeight
  const names = donor.skeleton.bones.map(b => b.name)
  const bone = Object.fromEntries(names.map((name, i) => [name, i])) as Record<string, number>
  const all = runs(index)

  // Everything up to the hair is the body. What comes after it is what the islander wears.
  const bonesOf = (lo: number, hi: number) => {
    const found = new Set<string>()
    for (let i = lo; i <= hi; i++) for (let k = 0; k < 4; k++) if (skinWeight.getComponent(i, k) > 0.01) found.add(names[skinIndex.getComponent(i, k)])
    return found
  }
  const reachOf = (lo: number, hi: number) => {
    let low = Infinity
    let high = -Infinity
    for (let i = lo; i <= hi; i++) {
      low = Math.min(low, pos.getY(i))
      high = Math.max(high, pos.getY(i))
    }
    return [low, high]
  }
  const body: { lo: number; hi: number; first: number; last: number; kind: string }[] = []
  let skull = false
  for (const r of all) {
    const has = bonesOf(r.lo, r.hi)
    const [low, high] = reachOf(r.lo, r.hi)
    if (skull && has.size === 1 && has.has('head') && high - low > 0.15) break
    let is = 'face'
    if (has.has('hips') && has.has('neck')) is = 'trunk'
    else if (has.has('shoulderR') || has.has('shoulderL')) is = 'arm'
    else if (has.has('hipR') || has.has('hipL')) is = 'leg'
    else if (has.has('ankleR') || has.has('ankleL')) is = 'foot'
    else if (has.has('wristR') || has.has('wristL')) is = 'hand'
    else if (has.has('head') && has.has('jaw') && high - low > 0.2) is = 'skull'
    else if (has.has('eyeR') || has.has('eyeL')) is = 'eye'
    else if (has.has('browR') || has.has('browL')) is = 'brow'
    else if (has.has('head') && !has.has('jaw') && low < 1.575 && high > 1.635) is = r.last - r.first > 700 || (pos.getX(r.lo) + pos.getX(r.hi)) ** 2 < 0.004 ? 'nose' : 'ear'
    if (is === 'skull') skull = true
    if (is !== 'ear' || kind === 'vince') body.push({ ...r, kind: is })
  }

  // —— the shape of the head as it is, to fit a cap to ——
  const only = (kinds: string[]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', pos)
    const some: number[] = []
    for (const r of body) if (kinds.includes(r.kind)) for (let i = r.first; i < r.last; i++) some.push(index[i])
    g.setIndex(some)
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  }
  const solid = only(['skull'])
  const chest = only(['trunk'])
  const ray = new THREE.Raycaster()
  const middle = v(0, HEAD_Y + 0.105, 0)
  /** The skin of the head, `off` metres out, in a direction from its middle. */
  const scalp = (dir: THREE.Vector3, off: number) => {
    ray.set(middle, dir.normalize())
    const hits = ray.intersectObject(solid)
    const far = hits.length ? hits[hits.length - 1].distance : 0.09
    return middle.clone().addScaledVector(dir, far + off)
  }

  /** How far forward the front of something is at (x, y). */
  const front = (of: THREE.Mesh, x: number, y: number) => {
    ray.set(v(x, y, -1), v(0, 0, 1))
    return ray.intersectObject(of)[0]?.point.z ?? -0.09
  }

  /** How far his jacket stands off him: most of it is lunch. */
  const puff = (y: number, front: number) => 0.017 + 0.009 * smooth(y, 1.4, 1.34) + 0.034 * front * bell((y - 1.1) / 0.1)

  const parts: Part[] = []
  const n = rich ? 12 : 8
  const add = (bone: Part['bone'], ...geometry: THREE.BufferGeometry[]) => {
    for (const g of geometry) parts.push({ geometry: g, bone })
  }
  /** A close cap over the skull. `edge(turn)` says how far down it comes, in radians from its crown; turn 0 is the face. */
  const cap = (crown: THREE.Quaternion, edge: (turn: number) => number, off: (turn: number, k: number) => number, color: THREE.Color) => {
    const round = rich ? 32 : 20
    const down = rich ? 11 : 7
    const rows: THREE.Vector3[][] = []
    for (let r = 0; r <= down; r++) {
      const row: THREE.Vector3[] = []
      for (let c = 0; c <= round; c++) {
        const a = (c / round) * TAU - Math.PI
        const k = r / down
        const t = Math.max(0.001, edge(a) * k)
        row.push(scalp(v(Math.sin(a) * Math.sin(t), Math.cos(t), -Math.cos(a) * Math.sin(t)).applyQuaternion(crown), off(a, k)))
      }
      rows.push(row)
    }
    // The rim turns under, so the edge has a thickness
    const last = rows[rows.length - 1]
    rows.push(last.map(p => p.clone().lerp(middle, 0.13)))
    return sheet(rows, color, true)
  }
  /** A strap round the head at a tilt, sitting on whatever is there. */
  const strap = (rise: (turn: number) => number, off: number, thick: number, color: THREE.Color) => {
    const round = rich ? 30 : 18
    const points: THREE.Vector3[] = []
    for (let i = 0; i < round; i++) {
      const a = (i / round) * TAU
      points.push(scalp(v(Math.sin(a), rise(Math.abs(a > Math.PI ? TAU - a : a)), -Math.cos(a)), off))
    }
    return rope(points, () => thick, color, 5, rich ? 40 : 22, true)
  }

  if (kind === 'vince') {
    // A leather flying cap, its ear flaps undone
    const turnedDown = (a: number) => {
      const t = Math.abs(a)
      return lerp(lerp(0.93, 1.5, smooth(t, 0.5, 1.15)), 2.34, smooth(t, 1.35, 2.1))
    }
    add('head', cap(new THREE.Quaternion(), turnedDown, (a, k) => 0.013 + 0.004 * bell((k - 1) / 0.12) + 0.0035 * bell(Math.sin(a) / 0.1) * (1 - k), LEATHER))
    for (const s of [1, -1]) {
      // A flap stands off the ear, wide at the top, with a strap that should be under his chin
      const rows: THREE.Vector3[][] = []
      for (let i = 0; i <= 7; i++) {
        const k = i / 7
        const y = HEAD_Y + 0.115 - 0.155 * k
        const wide = 0.048 * Math.pow(Math.max(0, 1 - Math.pow(k, 3.2)), 0.5) + 0.004
        const outward = s * (0.092 + 0.036 * k * k + 0.008 * Math.sin(k * 3))
        const row: THREE.Vector3[] = []
        for (let j = 0; j <= 8; j++) {
          const a = (j / 8) * TAU
          row.push(v(outward + s * Math.cos(a) * 0.009, y + 0.004 * Math.sin(a), 0.006 + Math.sin(a) * wide))
        }
        rows.push(row)
      }
      add('head', sheet(rows, LEATHER_DARK, s > 0))
      add('head', rope([v(s * 0.126, HEAD_Y - 0.03, 0), v(s * 0.139, HEAD_Y - 0.06, -0.006), v(s * 0.134, HEAD_Y - 0.1, -0.002)], () => 0.0055, LEATHER_DARK, 4, 4))
      add('head', ball(s * 0.134, HEAD_Y - 0.104, -0.002, 0.008, 0.011, 0.008, BRASS, 6))
      // Goggles, up on the brow where they do no good
      const eye = scalp(v(s * 0.4, 0.66, -1), 0.021)
      const look = new THREE.Quaternion().setFromUnitVectors(Z, v(s * 0.24, 0.42, -1).normalize())
      add('head', fill(place(stripBasic(new THREE.TorusGeometry(0.031, 0.0085, 6, rich ? 18 : 12)), eye.x, eye.y, eye.z, look, 1.1, 0.92, 1.2), BRASS))
      add('head', ball(eye.x, eye.y, eye.z, 0.031, 0.026, 0.011, LENS, n, look))
    }
    add('head', pole(scalp(v(0.06, 0.66, -1), 0.024), scalp(v(-0.06, 0.66, -1), 0.024), 0.0065, 0.0065, 5, BRASS))
    add('head', strap(t => lerp(0.62, 0.02, smooth(t, 0.3, 2)), 0.02, 0.0085, BOOT))
    // The moustache does most of the flying
    for (const s of [1, -1]) {
      const line = [[0.001, 0.0215], [0.013, 0.0205], [0.027, 0.014], [0.041, 0.0115], [0.0535, 0.0185], [0.057, 0.029], [0.0505, 0.0335]].map(([x, y], i) =>
        v(s * x, y + HEAD_Y, front(solid, s * x, y + HEAD_Y) - [0.011, 0.012, 0.011, 0.01, 0.011, 0.012, 0.013][i]))
      add('head', rope(line, k => 0.0125 * Math.pow(Math.sin(Math.PI * (0.22 + 0.74 * k)), 0.7) * (1 - 0.45 * k), WHISKER, rich ? 8 : 6, rich ? 18 : 10))
    }
    // Sheepskin collar, turned up at the back and open at the front
    const collar: THREE.Vector3[] = []
    for (let i = 0; i <= 12; i++) {
      const a = lerp(-2.62, 2.62, i / 12)
      const back = Math.cos(a) * 0.5 + 0.5
      collar.push(v(Math.sin(a) * (0.1 + 0.012 * (1 - back)), 1.497 + 0.038 * back - 0.075 * (1 - back) ** 3, 0.01 + Math.cos(a) * (0.088 + 0.03 * (1 - back) ** 2)))
    }
    add('chest', rope(collar, k => 0.034 * Math.pow(Math.sin(Math.PI * clamp(k, 0.06, 0.94)), 0.35), FLEECE, rich ? 9 : 6, rich ? 24 : 14))
    // White silk, twice round and over the shoulder
    const wrap = (y: number, tilt: number, r: number) => {
      const ring: THREE.Vector3[] = []
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU
        ring.push(v(Math.sin(a) * r * 1.02, y + Math.cos(a) * tilt, 0.012 - Math.cos(a) * r))
      }
      return rope(ring, k => 0.02 + 0.004 * Math.sin(k * 31), SILK, rich ? 8 : 6, rich ? 26 : 15, true)
    }
    add('neck', wrap(1.508, -0.014, 0.078), wrap(1.536, 0.008, 0.07))
    // The jacket's skirt and belt, and the seat of his trousers
    add('hips', ball(0, 0.925, 0.008, 0.183, 0.125, 0.142, CANVAS, n))
    add(p => ['hips', 'spine', smooth(p.y, 0.98, 1.08)], fill(place(stripBasic(new THREE.CylinderGeometry(0.168, 0.192, 0.13, rich ? 22 : 14, 1, true)), 0, 1.0, -0.002, undefined, 1, 1, 0.76), LEATHER))
    add('hips', fill(place(stripBasic(new THREE.TorusGeometry(0.187, 0.013, 5, rich ? 24 : 14).rotateX(Math.PI / 2)), 0, 0.945, -0.002, undefined, 1.02, 1.5, 0.78), LEATHER_DARK))
    for (const s of [1, -1]) {
      add(s > 0 ? 'elbowR' : 'elbowL', fill(place(stripBasic(new THREE.TorusGeometry(0.036, 0.012, 6, n).rotateX(Math.PI / 2)), s * 0.1998, 0.895, 0.005, undefined, 1, 1.5, 1), FLEECE))
      add(s > 0 ? 'kneeR' : 'kneeL', fill(place(stripBasic(new THREE.TorusGeometry(0.058, 0.01, 5, n).rotateX(Math.PI / 2)), s * 0.0873, 0.33, 0.004, undefined, 1, 1.6, 1), BOOT))
    }
    // The zip, for a line down the front of him
    const zip: THREE.Vector3[] = []
    for (let y = 1.0; y < 1.43; y += 0.06) zip.push(v(0, y, front(chest, 0, y) - puff(y, 1) - 0.006))
    add(p => ['chest', 'spine', smooth(p.y, 1.27, 1.13)], rope(zip, () => 0.0055, BRASS, 4, 12))
  } else {
    // The hood, back to front, open round the face
    const crown = turned(X, 1.05)
    add('head', cap(crown, a => lerp(1.62, 1.86, smooth(Math.abs(a), 0.2, 1.5)), () => 0.0085, SUIT_PANEL))
    add('head', fill(place(stripBasic(new THREE.CylinderGeometry(0.074, 0.082, 0.1, n, 1, true)), 0, HEAD_Y - 0.03, 0.012), SUIT_PANEL))
    // Mask pushed up, snorkel at the ear
    const tilt = turned(X, 0.62)
    add('head', fill(place(stripBasic(new THREE.BoxGeometry(0.15, 0.07, 0.04)), 0, HEAD_Y + 0.158, -0.098, tilt), RUBBER))
    add('head', fill(place(stripBasic(new THREE.BoxGeometry(0.132, 0.054, 0.012)), 0, HEAD_Y + 0.169, -0.115, tilt), LENS))
    add('head', strap(t => lerp(0.5, 0.12, smooth(t, 0.3, 2)), 0.012, 0.006, RUBBER))
    add('head', rope([v(-0.098, HEAD_Y + 0.02, -0.04), v(-0.101, HEAD_Y + 0.1, -0.012), v(-0.106, HEAD_Y + 0.22, 0.03), v(-0.108, HEAD_Y + 0.3, 0.052)], () => 0.0105, RUBBER, 6, 8))
    add('head', pole(v(-0.108, HEAD_Y + 0.29, 0.05), v(-0.111, HEAD_Y + 0.36, 0.07), 0.013, 0.013, 6, ORANGE, true))
    add('hips', ball(0, 0.925, 0.008, 0.176, 0.13, 0.122, SUIT, n))
    add(p => ['hips', 'spine', smooth(p.y, 0.98, 1.08)], fill(place(stripBasic(new THREE.CylinderGeometry(0.147, 0.168, 0.14, rich ? 20 : 12, 1, true)), 0, 1.0, 0, undefined, 1, 1, 0.7), SUIT))
  }
  // The scarf's loose end is on joints of its own, so that it can fly
  if (kind === 'vince') {
    const long = 0.62
    const rows: THREE.Vector3[][] = []
    const N = rich ? 16 : 10
    for (let i = 0; i <= N; i++) {
      const k = i / N
      const half = lerp(0.03, 0.062, smooth(k, 0, 0.7))
      const row: THREE.Vector3[] = []
      for (let j = 0; j <= 4; j++) row.push(v(-0.045 + (j / 2 - 1) * half, 1.515 + 0.007 * Math.cos(j * 2.4 + k * 5), 0.075 + long * k))
      rows.push(row)
    }
    const at = (p: THREE.Vector3): [string, string, number] => {
      const k = clamp(((p.z - 0.075) / long) * 4, 0, 3.999)
      const i = Math.floor(k)
      return [`scarf${i}`, `scarf${Math.min(3, i + 1)}`, k - i]
    }
    for (const flip of [false, true]) add(at, paintVerts(sheet(rows, SILK, flip), (p, _n, c) => {
      // Two dull red bars near the end
      const k = (p.z - 0.075) / long
      c.copy(SILK)
      if ((k > 0.8 && k < 0.87) || k > 0.93) c.set('#8e3b30')
    }))
  }

  // —— all of it into one skin ——
  const P: number[] = []
  const N: number[] = []
  const C: number[] = []
  const U: number[] = []
  const I: number[] = []
  const W: number[] = []
  const tris: number[] = []
  const smile: number[] = []
  const round: number[] = []
  const morphs = from.morphAttributes.position
  const skin = kind === 'vince' ? FAIR : TANNED
  const p = v(0, 0, 0)
  const m = v(0, 0, 0)
  const c = new THREE.Color()
  const trunk = body.find(b => b.kind === 'trunk') as (typeof body)[number]
  const whiteU = uv.getX(trunk.lo)
  const whiteV = uv.getY(trunk.lo)
  for (const r of body) {
    // The islander's bare feet and fingers are left as they are, under the paint
    const base = P.length / 3 - r.lo
    for (let i = r.lo; i <= r.hi; i++) {
      p.fromBufferAttribute(pos, i)
      m.fromBufferAttribute(nor, i)
      c.setRGB(col.getX(i), col.getY(i), col.getZ(i))
      const light = clamp((c.r / DONOR.r + c.g / DONOR.g + c.b / DONOR.b) / 3, 0.3, 1.25)
      let off = 0
      let cloth: THREE.Color | null = null
      let shade = lerp(1, light, 0.6)
      const y = p.y
      if (kind === 'vince') {
        if (r.kind === 'trunk') {
          if (y < 1.492) {
            // A jacket cut for a slimmer man, some years ago
            off = puff(y, clamp(-m.z, 0, 1)) * (1 - 0.5 * smooth(y, 1.45, 1.49))
            // Creases where it buckles over the belt
            shade *= 1 - 0.16 * bell((((y * 26) % 1) + 1) % 1 / 0.3 - 1.4) * (1 - smooth(y, 1.12, 1.24))
            cloth = LEATHER
          }
        } else if (r.kind === 'arm') {
          if (y > 0.888) {
            off = 0.017 + 0.007 * Math.sin(y * 71) * bell((y - 1.16) / 0.1)
            cloth = LEATHER
            shade *= 1 - 0.14 * bell(Math.sin(y * 71) + 1)
          }
        } else if (r.kind === 'leg') {
          off = y > 0.33 ? 0.022 : 0.014
          cloth = y > 0.33 ? CANVAS : BOOT
        } else if (r.kind === 'foot') {
          off = 0.012
          cloth = BOOT
        }
      } else if (r.kind === 'trunk') {
        off = 0.006
        cloth = y > 1.17 && y < 1.4 && Math.abs(p.x) < 0.11 ? SUIT_PANEL : SUIT
      } else if (r.kind === 'arm' || r.kind === 'leg') {
        if (r.kind === 'leg' || y > 0.885) {
          off = 0.005
          cloth = r.kind === 'arm' && y < 1.16 && y > 1.1 ? ORANGE : SUIT
        }
      } else if (r.kind === 'foot') cloth = SUIT_PANEL

      // Faces: his has had more sun, more dinners and a longer nose
      if (r.kind === 'nose' && kind === 'vince') {
        const k = smooth(y, HEAD_Y + 0.075, HEAD_Y + 0.045)
        p.z -= 0.012 * k
        p.x *= 1 + 0.22 * k
        p.y -= 0.003 * k
      }
      if (r.kind === 'skull' && kind === 'vince') {
        const jowl = bell((y - HEAD_Y - 0.006) / 0.03) * smooth(Math.abs(p.x), 0.02, 0.06)
        p.x *= 1 + 0.1 * jowl
        p.z -= 0.004 * bell((y - HEAD_Y + 0.03) / 0.02) * smooth(-p.z, 0.03, 0.08)
      }
      if (cloth) c.copy(cloth).multiplyScalar(shade)
      else if (r.kind === 'brow') c.copy(kind === 'vince' ? WHISKER : LEATHER_DARK).multiplyScalar(0.8)
      else if (r.kind !== 'eye') {
        c.r *= skin.r / DONOR.r
        c.g *= skin.g / DONOR.g
        c.b *= skin.b / DONOR.b
        if (r.kind === 'face' && y < HEAD_Y + 0.018 && c.r > c.g * 1.9) c.lerp(skin, 0.45)
        if (kind === 'vince' && (r.kind === 'nose' || r.kind === 'skull')) {
          // Wind and weather on the nose and cheeks
          const red = r.kind === 'nose' ? smooth(y, HEAD_Y + 0.08, HEAD_Y + 0.04) : bell((y - HEAD_Y - 0.043) / 0.022) * bell((Math.abs(p.x) - 0.045) / 0.02)
          c.g *= 1 - 0.26 * red
          c.b *= 1 - 0.28 * red
          // And he has not shaved since Tuesday
          if (r.kind === 'skull') c.multiplyScalar(1 - 0.2 * smooth(y, HEAD_Y + 0.022, HEAD_Y - 0.01) * smooth(-p.z, 0, 0.05))
        }
      }
      p.addScaledVector(m, off)
      P.push(p.x, p.y, p.z)
      N.push(m.x, m.y, m.z)
      C.push(c.r, c.g, c.b)
      if (cloth) U.push(whiteU, whiteV)
      else U.push(uv.getX(i), uv.getY(i))
      for (let k = 0; k < 4; k++) {
        I.push(skinIndex.getComponent(i, k))
        W.push(skinWeight.getComponent(i, k))
      }
      for (const [morph, out] of [[morphs?.[0], smile], [morphs?.[1], round]] as const) {
        if (morph) out.push(morph.getX(i), morph.getY(i), morph.getZ(i))
        else out.push(0, 0, 0)
      }
    }
    for (let i = r.first; i < r.last; i++) tris.push(index[i] + base)
  }
  const scarf = names.length
  for (const { geometry: g, bone: on } of parts) {
    const base = P.length / 3
    const a = g.attributes
    for (let i = 0; i < a.position.count; i++) {
      p.fromBufferAttribute(a.position, i)
      P.push(p.x, p.y, p.z)
      N.push(a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i))
      C.push(a.color.getX(i), a.color.getY(i), a.color.getZ(i))
      U.push(whiteU, whiteV)
      const [one, two, k] = typeof on === 'string' ? [on, on, 0] : on(p)
      const id = (name: string) => (name.startsWith('scarf') ? scarf + Number(name.slice(5)) : bone[name])
      I.push(id(one), id(two), 0, 0)
      W.push(1 - k, k, 0, 0)
      smile.push(0, 0, 0)
      round.push(0, 0, 0)
      tris.push(base + i)
    }
    g.dispose()
  }
  solid.geometry.dispose()
  chest.geometry.dispose()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(C, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2))
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(I, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(W, 4))
  geometry.setIndex(tris)
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(smile, 3), new THREE.Float32BufferAttribute(round, 3)]
  return geometry
}

const aim = v(0, 0, 0)
const dir = v(0, 0, 0)
const bend = v(0, 0, 0)
const thigh = v(0, 0, 0)
const bx = v(0, 0, 0)
const by = v(0, 0, 0)
const bz = v(0, 0, 0)
const basis = new THREE.Matrix4()
const q = new THREE.Quaternion()
const back = new THREE.Quaternion()

/**
 * The islanders' own material, twice over: the same shader, but these two can
 * be turned down to an outline without the whole tribe going dark. `sky` is
 * how much of the night they catch in the shade.
 */
export function createPaint(donorRig: IslanderRig, sky: number) {
  const theirs = (donorRig.root.getObjectByName('bodyMesh') as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial
  const paint = theirs.clone()
  paint.onBeforeCompile = theirs.onBeforeCompile
  paint.customProgramCacheKey = theirs.customProgramCacheKey
  paint.emissiveIntensity = sky
  return skyFill(paint)
}

export function createFigure(kind: FigureKind, donorRig: IslanderRig, paint: THREE.Material, lowPower: boolean) {
  const donor = donorRig.root.getObjectByName('bodyMesh') as THREE.SkinnedMesh
  const geometry = dress(kind, donor, !lowPower)

  // A skeleton like the donor's, in the shape it was bound in
  const root = new THREE.Group()
  root.name = `Finale ${kind}`
  const frame = new THREE.Group()
  const height = kind === 'vince' ? 1.74 : 1.76
  frame.scale.setScalar(height / 1.75)
  root.add(frame)
  const from = donor.skeleton
  const bones = from.bones.map(b => Object.assign(new THREE.Bone(), { name: b.name }))
  const inverses = from.boneInverses.map(m => m.clone())
  // The donor was bound at its own height; ours is bound at the reference build
  const unscale = new THREE.Matrix4().makeScale(donorRig.height / 1.75, donorRig.height / 1.75, donorRig.height / 1.75)
  const bind = inverses.map(m => {
    // World of the joint at binding = scale * reference place
    const world = m.clone().invert()
    const place = new THREE.Matrix4().copy(unscale).invert().multiply(world)
    return v(0, 0, 0).setFromMatrixPosition(place)
  })
  from.bones.forEach((b, i) => {
    const parent = from.bones.indexOf(b.parent as THREE.Bone)
    if (parent < 0) {
      frame.add(bones[i])
      bones[i].position.copy(bind[i])
    } else {
      bones[parent].add(bones[i])
      bones[i].position.copy(bind[i]).sub(bind[parent])
    }
  })
  const scarf: THREE.Bone[] = []
  if (kind === 'vince') {
    let onto: THREE.Object3D = bones[from.bones.findIndex(b => b.name === 'neck')]
    const at = bind[from.bones.findIndex(b => b.name === 'neck')].clone()
    for (let i = 0; i < 4; i++) {
      const joint = Object.assign(new THREE.Bone(), { name: `scarf${i}` })
      const next = v(-0.045, 1.515, 0.075 + 0.155 * i)
      joint.position.copy(next).sub(at)
      at.copy(next)
      onto.add(joint)
      onto = joint
      scarf.push(joint)
    }
    bones.push(...scarf)
  }
  const rest = bones.map(b => b.position.clone())
  const mesh = new THREE.SkinnedMesh(geometry, paint)
  mesh.name = `Finale ${kind} body`
  frame.add(mesh)
  mesh.boundingSphere = new THREE.Sphere(v(0, 0.95, 0), 1.9)
  mesh.boundingBox = new THREE.Box3(v(-1.9, -1, -1.9), v(1.9, 2.9, 1.9))
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton(bones))
  root.traverse(o => o.layers.set(DETAIL_LAYER))
  root.visible = false

  const joint = (name: string) => bones.find(b => b.name === name) as THREE.Bone
  const lids = joint('lids')
  const jaw = joint('jaw')
  const chest = joint('chest')
  const hips = joint('hips')
  const eyes = [joint('eyeR'), joint('eyeL')]
  const brows = [joint('browR'), joint('browL')]
  const shapes = mesh.morphTargetInfluences as number[]
  /** What the face is doing: set it before `move`. */
  const mood = { smile: 0, open: 0, brow: 0, gazeX: 0, gazeY: 0, wind: 0.5, blink: true }

  const rig = {
    root,
    height,
    setPose() {},
    lookAt() {},
    snapPose() {},
    /** Back to standing straight, then breath, a blink and the scarf. The scene poses the rest. */
    update(_dt: number, t: number) {
      bones.forEach((b, i) => {
        b.position.copy(rest[i])
        b.quaternion.identity()
      })
      chest.quaternion.setFromAxisAngle(X, 0.014 * Math.sin(t * 1.7))
      const beat = (t * 0.31 + 0.37 * Math.sin(t * 0.23)) % 1
      const shut = mood.blink ? Math.max(0, 1 - Math.abs(beat - 0.5) / 0.028) : 0
      lids.quaternion.setFromAxisAngle(X, -0.1 * mood.smile - 0.5 * shut)
      jaw.quaternion.setFromAxisAngle(X, -0.36 * mood.open)
      for (const e of eyes) e.quaternion.setFromAxisAngle(Y, -mood.gazeX).multiply(q.setFromAxisAngle(X, mood.gazeY))
      for (const b of brows) b.position.y += 0.007 * mood.brow
      shapes[0] = mood.smile
      shapes[1] = 0
      // It streams out behind him, by as much as they are making way
      scarf.forEach((b, i) => {
        const w = mood.wind
        b.quaternion.setFromAxisAngle(X, lerp(i ? 0.42 : 0.72, i ? 0.06 : 0.1, w) + (0.05 + 0.13 * w) * Math.sin(t * (3.1 + 2.6 * w) - i * 1.25))
          .multiply(q.setFromAxisAngle(Y, (i ? 0.05 : -0.2) + 0.1 * w * Math.sin(t * 2.3 - i * 0.9)))
      })
    },
  }
  const actor = createActor('kael', rig as unknown as IslanderRig)

  /**
   * One leg, to put its heel on something: `x, y, z` in the figure's own frame
   * (metres, from its root), `tip` the slope of the sole. The knee goes up and out.
   */
  function step(side: Side, x: number, y: number, z: number, tip: number, out = 0.25) {
    const s = side > 0 ? 'R' : 'L'
    const { joints, scale } = actor
    const hip = joints[`hip${s}`]
    back.copy(hips.quaternion).invert()
    aim.set(x, y, z).divideScalar(scale)
    aim.y += ANKLE
    aim.sub(hips.position).applyQuaternion(back)
    dir.subVectors(aim, hip.position)
    const far = clamp(dir.length(), 0.1, THIGH + SHIN - 1e-3)
    dir.normalize()
    const cos = clamp((THIGH * THIGH + far * far - SHIN * SHIN) / (2 * THIGH * far), -1, 1)
    bend.set(side * out, 1, -0.35).applyQuaternion(back)
    bend.addScaledVector(dir, -bend.dot(dir)).normalize()
    thigh.copy(dir).multiplyScalar(cos).addScaledVector(bend, Math.sqrt(1 - cos * cos))
    by.copy(thigh).negate()
    bz.copy(bend).addScaledVector(thigh, -bend.dot(thigh)).normalize().negate()
    bx.crossVectors(by, bz)
    hip.quaternion.setFromRotationMatrix(basis.makeBasis(bx, by, bz))
    const angle = -(Math.PI - Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - far * far) / (2 * THIGH * SHIN), -1, 1)))
    joints[`knee${s}`].quaternion.setFromAxisAngle(X, angle)
    joints[`ankle${s}`].quaternion.copy(hip.quaternion).multiply(joints[`knee${s}`].quaternion).premultiply(hips.quaternion).invert().multiply(q.setFromAxisAngle(X, tip))
  }

  return { kind, actor, mood, step, mesh, root, triangles: (geometry.index as THREE.BufferAttribute).count / 3 }
}
export type Figure = ReturnType<typeof createFigure>
