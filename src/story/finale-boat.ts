import * as THREE from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import { DETAIL_LAYER } from '../quality'
import { skyFill } from '../skyfill'
import { OUTRIGGER_HALF, buildOutrigger, outriggerLines } from './camp'
import { Batch, TAU, UP, hex, merge, paintVerts, place, pole, smooth, stripBasic, triangles } from './prop-geo'

/**
 * The boat that leaves. The camp's outrigger, a quarter longer, floated and
 * dressed for sea: posts at both ends, ribs, a rack of cargo over the booms
 * and a crab-claw sail that is either furled on the rack or set.
 *
 * Her frame: x toward the bow, y up from the keel, z to starboard, where the
 * float is. Metres.
 */
export const BOAT_SCALE = 1.25
const S = BOAT_SCALE
/** How deep she sits with three of them in her. */
export const DRAFT = 0.2
export const HALF = OUTRIGGER_HALF * S
/** Where the float runs, out to starboard. */
export const FLOAT_Z = 1.55 * S
/** Along her length: where each of them sits, and what lies between. */
export const BOW_SEAT = 0.7 * S
export const STERN_SEAT = -1.3
export const SEAT_TOP = 0.5
export const FLOOR = 0.12

const RAIL = hex('#8f4a28')
const WOOD = hex('#8a6444')
const WOOD_DARK = hex('#5b412b')
const PALE = hex('#c9ab7b')
const CORD = hex('#b8a26e')
const SHELL = hex('#ebe5d6')
const MAT = hex('#c3a673')
const MAT_DARK = hex('#94713f')
const BAND = hex('#7c3420')
const GOURD = hex('#94713f')
const HUSK = hex('#6a5238')
const NUT = hex('#5f6d3c')
const SUIT = hex('#2a3b3f')
const SUIT_PANEL = hex('#18272c')
const ORANGE = hex('#d66a35')
const SKIN = hex('#a9795a')
const GLASS = hex('#4c7f86')

const { lerp } = THREE.MathUtils
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/** The camp's own timber: the light rig, and the sky's fill in the surface's colour, mostly from above. */
function timber(side: THREE.Side = THREE.FrontSide) {
  const m = skyFill(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, emissive: '#7a7160', emissiveIntensity: 0.55, side }))
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        vec3 fillN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
        totalEmissiveRadiance *= vColor.rgb * 3.00 * (0.3 + 0.9 * (fillN.y * 0.5 + 0.5));
      }`,
    )
  }
  m.customProgramCacheKey = () => 'camp-solid-2'
  return m
}

/** Woven leaf with the sun behind it: some of the light comes through. */
function sailcloth() {
  const m = skyFill(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, emissive: '#7a7160', emissiveIntensity: 0.55, side: THREE.DoubleSide }))
  m.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      totalEmissiveRadiance *= vColor.rgb * 2.4;
      #if NUM_DIR_LIGHTS > 0
        totalEmissiveRadiance += vColor.rgb * vColor.rgb * directionalLights[0].color * max(0., dot(-normal, directionalLights[0].direction)) * .42;
      #endif`,
    )
  }
  m.customProgramCacheKey = () => 'finale-sail-1'
  return m
}

function buildHull(rich: boolean) {
  const b = new Batch()
  b.within(new THREE.Matrix4().makeScale(S, S, S), () =>
    buildOutrigger(b, rich, { sections: rich ? 17 : 13, floatLift: 0.16, paddle: false }))

  // A post at each end, the bow's the taller, bound in red and white
  for (const end of [1, -1]) {
    const tall = end > 0 ? 1 : 0.62
    const run = [v(end * (HALF - 0.16), 0.5, 0), v(end * (HALF - 0.02), 0.74, 0), v(end * (HALF + 0.24), 0.74 + 0.34 * tall, 0), v(end * (HALF + 0.3), 0.74 + 0.66 * tall, 0)]
    const thick = [0.03, 0.062, 0.05, 0.026]
    for (let i = 0; i < 3; i++) b.add(pole(run[i], run[i + 1], thick[i], thick[i + 1], rich ? 7 : 5, i === 0 ? WOOD : RAIL, true))
    for (const k of [0.25, 0.5, 0.75]) {
      const at = run[1].clone().lerp(run[2], k)
      const up = run[2].clone().sub(run[1]).normalize()
      b.add(pole(at.clone().addScaledVector(up, -0.022), at.clone().addScaledVector(up, 0.022), 0.072 - k * 0.012, 0.07 - k * 0.012, rich ? 7 : 5, SHELL))
    }
  }

  // Ribs, and a thwart each for the crew
  const ribs = rich ? [-1.95, -0.98, -0.1, 0.42, 1.55, 2.05] : [-0.98, -0.1, 0.42, 1.55]
  for (const x of ribs) {
    const { beam, keel, sheer } = outriggerLines(x / S)
    const w = (beam - 0.03) * S
    const low = keel * S + 0.1
    const high = sheer * S - 0.03
    const mid = low + (high - low) * 0.42
    const run = [v(x, high, -w), v(x, mid, -w * 0.9), v(x, low, -w * 0.45), v(x, low, w * 0.45), v(x, mid, w * 0.9), v(x, high, w)]
    for (let i = 0; i < 5; i++) b.add(pole(run[i], run[i + 1], 0.017, 0.017, 4, WOOD))
  }
  const plank = (x: number, y: number, wide: number, colour: THREE.Color) => {
    const { beam } = outriggerLines(x / S)
    b.add(place(stripBasic(new THREE.BoxGeometry(wide, 0.032, beam * S * 2 - 0.05)), x, y, 0), colour)
  }
  plank(STERN_SEAT, SEAT_TOP - 0.016, 0.24, WOOD)
  plank(BOW_SEAT, SEAT_TOP - 0.016, 0.24, WOOD)

  // The rack over the booms: poles lashed fore and aft, and what they are taking
  for (let i = 0; i < 5; i++) {
    const z = 0.72 + i * 0.2
    const y = 0.7 - i * 0.022
    b.add(pole(v(-1.42, y, z), v(1.4 + 0.08 * Math.sin(i * 2.6), y, z), 0.021, 0.018, 5, i % 2 ? MAT_DARK : PALE, true))
  }
  for (const x of [-S * 0.95, S * 0.95]) for (let i = 0; i < 5; i += 2)
    b.add(pole(v(x, 0.64 - i * 0.02, 0.68 + i * 0.2), v(x, 0.73 - i * 0.02, 0.77 + i * 0.2), 0.036, 0.036, 4, CORD))
  const turned = new THREE.Quaternion()
  const nut = (x: number, y: number, z: number, r: number, colour: THREE.Color, seed: number) => {
    const g = stripBasic(new THREE.SphereGeometry(1, rich ? 10 : 7, rich ? 7 : 5))
    b.add(place(g, x, y, z, turned.setFromEuler(new THREE.Euler(seed, seed * 2.1, 0)), r, r * 0.92, r), colour)
  }
  nut(-0.3, 0.785, 0.84, 0.092, NUT, 3)
  nut(-0.12, 0.785, 0.94, 0.088, HUSK, 4)
  nut(-0.35, 0.775, 1.03, 0.086, HUSK, 5)
  nut(-0.2, 0.925, 0.93, 0.084, NUT, 6)
  for (const [x, z, r] of [[0.14, 0.86, 0.1], [0.2, 1.1, 0.086]]) {
    nut(x, 0.79, z, r, GOURD, x * 9)
    b.add(pole(v(x, 0.79 + r * 0.7, z), v(x, 0.79 + r * 1.75, z), r * 0.4, r * 0.24, 6, GOURD, true))
    b.add(pole(v(x, 0.79 + r * 1.7, z), v(x, 0.79 + r * 1.95, z), r * 0.27, r * 0.27, 6, CORD, true))
  }
  // A coil of sennit rope
  for (let i = 0; i < (rich ? 3 : 2); i++)
    b.add(place(stripBasic(new THREE.TorusGeometry(0.13 - i * 0.014, 0.017, 4, rich ? 14 : 10).rotateX(Math.PI / 2)), 0.98, 0.73 + i * 0.03, 0.92), CORD)

  // The camp's hull is cut in flat planes. This one is seen from inside her, so the planks run smooth.
  const flat = b.build(false)
  const g = toCreasedNormals(flat, 0.86)
  flat.dispose()
  return g
}

/** The sail rolled round its spars, on the outer edge of the rack. */
function buildFurled(rich: boolean) {
  const n = rich ? 9 : 6
  const parts: THREE.BufferGeometry[] = []
  const at = (k: number) => v(-1.95 + 4.1 * k, 0.755 + 0.05 * k, 1.33 - 0.1 * k)
  for (let i = 0; i < n; i++) {
    const a = i / n
    const c = (i + 1) / n
    const fat = (k: number) => 0.032 + 0.05 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + k * 0.94)), 0.6) * (1 + 0.09 * Math.sin(k * 40))
    parts.push(pole(at(a), at(c), fat(a), fat(c), rich ? 11 : 7, i % 3 === 1 ? MAT_DARK : MAT))
    if (i) parts.push(pole(at(a - 0.009), at(a + 0.009), fat(a) + 0.007, fat(a) + 0.007, rich ? 11 : 7, BAND))
  }
  parts.push(pole(at(-0.06), at(1.05), 0.022, 0.018, 5, WOOD_DARK, true))
  return merge(parts)
}

/** The crab claw, set: a short mast, two long spars meeting low at the bow, matting between them. */
function buildSail(rich: boolean) {
  const parts: THREE.BufferGeometry[] = []
  const tack = v(1.95, 0.82, 0)
  const peak = v(-0.55, 5.0, 0.5)
  const clew = v(-2.35, 2.05, 1.0)
  const spar = (end: THREE.Vector3, k: number, out: THREE.Vector3) => {
    out.lerpVectors(tack, end, k)
    // Both spars bow outward under the strain
    const bow = Math.sin(Math.PI * k) * 0.2
    return end === peak ? out.add(v(bow * 0.9, bow * 0.45, 0)) : out.add(v(0, -bow, 0))
  }
  const n = rich ? 8 : 6
  const m = rich ? 8 : 6
  const a = v(0, 0, 0)
  const c = v(0, 0, 0)
  const pos: number[] = []
  const col: number[] = []
  const shade = new THREE.Color()
  const grid: THREE.Vector3[][] = []
  for (let i = 0; i <= n; i++) {
    // The free edge is cut in a deep hollow: the claw
    const row: THREE.Vector3[] = []
    for (let j = 0; j <= m; j++) {
      const w = j / m
      const k = (i / n) * (1 - 0.2 * Math.sin(Math.PI * w))
      spar(peak, k, a)
      spar(clew, k, c)
      const p = a.clone().lerp(c, w)
      p.z += Math.sin(Math.PI * w) * k * 0.62
      row.push(p)
    }
    grid.push(row)
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const quad = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j], grid[i + 1][j + 1], grid[i][j + 1]]
    // Strips of matting sewn edge to edge, and one dyed band
    shade.copy(j % 2 ? MAT : PALE)
    if (i === n - 2) shade.copy(BAND)
    for (const p of quad) {
      pos.push(p.x, p.y, p.z)
      col.push(shade.r, shade.g, shade.b)
    }
  }
  const cloth = new THREE.BufferGeometry()
  cloth.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  cloth.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  cloth.computeVertexNormals()
  const smoothCloth = toCreasedNormals(cloth, 1.2)
  cloth.dispose()
  parts.push(smoothCloth)
  for (const end of [peak, clew]) {
    let from = spar(end, 0, v(0, 0, 0)).clone()
    for (let i = 1; i <= 6; i++) {
      const to = spar(end, (i / 6) * 1.04, v(0, 0, 0)).clone()
      parts.push(pole(from, to, 0.036 - i * 0.002, 0.034 - i * 0.002, 5, WOOD_DARK, i === 6))
      from = to
    }
  }
  const head = v(0.55, 3.35, 0.1)
  parts.push(pole(v(0.72, 0.2, 0), head, 0.045, 0.034, 6, WOOD, true))
  // Stays to the stern and the float, and the sheet to the helm
  for (const to of [v(-2.9, 0.75, 0), v(-1.1, 0.45, FLOAT_Z), v(1.1, 0.45, FLOAT_Z)]) parts.push(pole(head, to, 0.008, 0.008, 3, CORD))
  parts.push(pole(spar(clew, 0.72, v(0, 0, 0)).clone(), v(-1.5, 0.72, -0.2), 0.008, 0.008, 3, CORD))
  return merge(parts)
}

/** You, from outside: the wetsuit, hood back on, mask pushed up, hands on the rails. */
function buildPassenger(rich: boolean) {
  const b = new Batch()
  const n = rich ? 9 : 6
  const ball = (x: number, y: number, z: number, rx: number, ry: number, rz: number, colour: THREE.Color) =>
    b.add(place(stripBasic(new THREE.SphereGeometry(1, n, rich ? 7 : 5)), x, y, z, undefined, rx, ry, rz), colour)
  const seat = SEAT_TOP
  // Hips, a rounded back leaning a little forward, shoulders
  ball(0, seat + 0.09, 0, 0.16, 0.12, 0.17, SUIT)
  const spine = [v(0, seat + 0.08, 0), v(0.015, seat + 0.28, 0), v(0.05, seat + 0.45, 0), v(0.085, seat + 0.55, 0)]
  const round = [0.15, 0.142, 0.158, 0.11]
  for (let i = 0; i < 3; i++) {
    const g = stripBasic(new THREE.CylinderGeometry(round[i + 1], round[i], spine[i].distanceTo(spine[i + 1]), n, 1, true))
    g.scale(0.72, 1, 1.12)
    const mid = spine[i].clone().lerp(spine[i + 1], 0.5)
    b.add(place(g, mid.x, mid.y, mid.z, new THREE.Quaternion().setFromUnitVectors(UP, spine[i + 1].clone().sub(spine[i]).normalize())), i === 1 ? SUIT_PANEL : SUIT)
  }
  ball(0.08, seat + 0.55, 0, 0.085, 0.06, 0.16, SUIT)
  b.add(pole(v(0.085, seat + 0.55, 0), v(0.115, seat + 0.68, 0), 0.062, 0.058, n, SUIT_PANEL))
  // Head in the hood, the face, the mask pushed up on it
  const head = stripBasic(new THREE.SphereGeometry(1, n + 2, rich ? 9 : 6))
  b.add(paintVerts(place(head, 0.13, seat + 0.77, 0, undefined, 0.112, 0.128, 0.098), (p, _n, c) => {
    c.copy(p.x > 0.19 && p.y < seat + 0.83 && Math.abs(p.z) < 0.075 ? SKIN : SUIT_PANEL)
  }))
  b.add(place(stripBasic(new THREE.BoxGeometry(0.05, 0.062, 0.15)), 0.222, seat + 0.865, 0, new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), 0.5)), GLASS)
  b.add(place(stripBasic(new THREE.TorusGeometry(0.115, 0.009, 4, n + 3).rotateY(Math.PI / 2).rotateZ(Math.PI / 2 - 0.35)), 0.13, seat + 0.83, 0, undefined, 1, 1, 0.9), hex('#1f2a2c'))
  b.add(pole(v(0.1, seat + 0.72, -0.112), v(0.06, seat + 0.99, -0.118), 0.012, 0.012, 5, hex('#24302f')))
  b.add(pole(v(0.06, seat + 0.99, -0.118), v(0.05, seat + 1.07, -0.118), 0.015, 0.015, 5, ORANGE, true))
  const limb = (pts: THREE.Vector3[], r: number[], colour: THREE.Color) => {
    for (let i = 0; i + 1 < pts.length; i++) b.add(pole(pts[i], pts[i + 1], r[i], r[i + 1], rich ? 7 : 5, colour))
    for (let i = 1; i < pts.length; i++) ball(pts[i].x, pts[i].y, pts[i].z, r[i] * 1.03, r[i] * 1.03, r[i] * 1.03, i === pts.length - 1 && r[i] < 0.045 ? SUIT_PANEL : colour)
  }
  for (const s of [-1, 1]) {
    limb([v(0.075, seat + 0.53, s * 0.17), v(0.02, seat + 0.29, s * 0.29), v(0.24, seat + 0.16, s * 0.29)], [0.056, 0.047, 0.038], SUIT)
    limb([v(0.03, seat + 0.09, s * 0.085), v(0.42, seat + 0.17, s * 0.12), v(0.56, FLOOR + 0.08, s * 0.08)], [0.088, 0.062, 0.045], SUIT)
  }
  const g = toCreasedNormals(b.build(false), 1.1)
  g.translate(STERN_SEAT, 0, 0)
  return g
}

/** A leaf-bladed paddle hanging down its own -Y from the hand on its grip. */
export const PADDLE_LENGTH = 1.5
function buildPaddle(rich: boolean) {
  const n = rich ? 7 : 5
  const L = PADDLE_LENGTH
  const blade = stripBasic(new THREE.SphereGeometry(1, rich ? 10 : 8, rich ? 8 : 6))
  return merge([
    pole(v(0, 0.02, 0), v(0, -L * 0.66, 0), 0.019, 0.016, n, PALE, true),
    place(stripBasic(new THREE.SphereGeometry(1, n, 5)), 0, 0.03, 0, undefined, 0.032, 0.026, 0.024),
    paintVerts(place(blade, 0, -L * 0.82, 0, undefined, 0.1, L * 0.19, 0.012), (p, _n, c) => {
      c.copy(PALE).lerp(BAND, smooth(p.y, -L * 0.97, -L * 0.9) < 0.5 ? 1 : 0)
    }),
  ].map((g, i) => (i === 1 ? paintVerts(g, (_p, _n, c) => { c.copy(RAIL) }) : g)))
}

/**
 * A lid just under the rail that writes depth and no colour. It is drawn after
 * the hull and everyone in it, and before the sea, so the sea's surface is
 * hidden inside her and she stays dry.
 */
function buildLid() {
  const n = 18
  const pos: number[] = []
  const rim: THREE.Vector3[] = []
  for (let i = 0; i <= n; i++) {
    const x = (-1 + (2 * i) / n) * OUTRIGGER_HALF * 0.985
    const { beam, sheer } = outriggerLines(x)
    rim.push(v(x * S, sheer * S - 0.03, Math.max(0.004, beam - 0.012) * S))
  }
  for (let i = 0; i < n; i++) {
    const a = rim[i]
    const c = rim[i + 1]
    pos.push(a.x, a.y, a.z, c.x, c.y, c.z, c.x, c.y, -c.z, a.x, a.y, a.z, c.x, c.y, -c.z, a.x, a.y, -a.z)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  return g
}

export function createBoat(lowPower: boolean) {
  const rich = !lowPower
  const group = new THREE.Group()
  group.name = 'Finale canoe'
  const wood = timber()
  const cloth = sailcloth()
  let count = 0
  const part = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = `Finale ${name}`
    mesh.layers.set(DETAIL_LAYER)
    mesh.visible = false
    count += triangles(geometry)
    return mesh
  }
  const hull = part('hull', buildHull(rich), wood)
  const furled = part('furled sail', buildFurled(rich), wood)
  const sail = part('sail', buildSail(rich), cloth)
  const passenger = part('passenger', buildPassenger(rich), wood)
  const paddle = part('paddle', buildPaddle(rich), wood)
  const lid = part('lid', buildLid(), new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, side: THREE.DoubleSide }))
  lid.renderOrder = -5
  lid.userData.noShadow = lid.userData.noCast = true
  group.add(hull, furled, sail, passenger, lid)
  return { group, hull, furled, sail, passenger, paddle, lid, triangles: count }
}
export type Boat = ReturnType<typeof createBoat>

/** Half the hull's width at the waterline, x metres along her. */
export const waterBeam = (x: number) => outriggerLines(x / S).beam * S * 0.94

/**
 * The sea as it is drawn: straight lines between the corners of the ocean's
 * own grid, not the smooth swell the maths gives. A hull set on the maths would
 * hang a hand's breadth off the water. Corners are kept for the frame, so
 * a long wake asks for each only once.
 */
export function createDrawnSea(seaAt: (x: number, z: number, t: number) => number, step: number) {
  const SIZE = 512
  const keyX = new Int32Array(SIZE)
  const keyZ = new Int32Array(SIZE)
  const stamp = new Int32Array(SIZE).fill(-1)
  const height = new Float32Array(SIZE)
  let frame = 0
  let time = NaN
  const corner = (ix: number, iz: number) => {
    const slot = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) & (SIZE - 1)
    if (stamp[slot] !== frame || keyX[slot] !== ix || keyZ[slot] !== iz) {
      stamp[slot] = frame
      keyX[slot] = ix
      keyZ[slot] = iz
      height[slot] = seaAt(ix * step, iz * step, time)
    }
    return height[slot]
  }
  return (x: number, z: number, t: number) => {
    if (t !== time) {
      time = t
      frame++
    }
    const gx = x / step
    const gz = z / step
    const ix = Math.floor(gx)
    const iz = Math.floor(gz)
    const fx = gx - ix
    const fz = gz - iz
    const e = corner(ix + 1, iz)
    const s = corner(ix, iz + 1)
    if (fx + fz < 1) {
      const o = corner(ix, iz)
      return o + fx * (e - o) + fz * (s - o)
    }
    const o = corner(ix + 1, iz + 1)
    return o + (1 - fx) * (s - o) + (1 - fz) * (e - o)
  }
}

/**
 * How she lies: what holds up her keel at five points, sand or water, through
 * a damped spring. Heading is the way the bow points, in the ground plane.
 */
export function createFloating(seaAt: (x: number, z: number, t: number) => number, groundAt: (x: number, z: number) => number) {
  const REACH = 2.3
  const rest = { y: 0, pitch: 0, roll: 0 }
  const speed = { y: 0, pitch: 0, roll: 0 }
  const q = new THREE.Quaternion()
  const roll = new THREE.Quaternion()
  const pitch = new THREE.Quaternion()
  const X = new THREE.Vector3(1, 0, 0)
  const Z = new THREE.Vector3(0, 0, 1)
  let fresh = true
  const spring = (key: 'y' | 'pitch' | 'roll', to: number, k: number, c: number, dt: number) => {
    speed[key] += ((to - rest[key]) * k - speed[key] * c) * dt
    rest[key] += speed[key] * dt
  }
  // The frame being worked out: where she is, the way she points, and when
  let ox = 0
  let oz = 0
  let cx = 1
  let cz = 0
  let now = 0
  /** What holds her up at a point of her keel, and whether it is the sea. */
  const under = (along: number, out: number, keel: number) => {
    const px = ox + cx * along - cz * out
    const pz = oz + cz * along + cx * out
    return Math.max(seaAt(px, pz, now) - DRAFT, groundAt(px, pz) - keel)
  }
  const wet = (along: number) => {
    const px = ox + cx * along
    const pz = oz + cz * along
    return seaAt(px, pz, now) - DRAFT > groundAt(px, pz) - 0.02 ? 1 : 0
  }
  return {
    /** 0..1 of her weight on the water, for the sound and the wash. */
    afloat: 1,
    rest,
    snap() {
      fresh = true
    },
    update(dt: number, t: number, x: number, z: number, heading: number, onto: THREE.Object3D) {
      ox = x
      oz = z
      now = t
      cx = Math.cos(heading)
      cz = Math.sin(heading)
      const bow = under(REACH, 0, 0.075)
      const stern = under(-REACH, 0, 0.075)
      const mid = under(0, 0, 0)
      const float = under(0, FLOAT_Z, 0.06)
      // On a hump her middle carries her; over a hollow both ends dig in rather than bridge it
      const ends = (bow + stern) / 2
      const y = mid > ends ? lerp(ends, mid, 0.6) : ends - Math.min(0.17, (ends - mid) * 0.55)
      const wantPitch = Math.atan2(bow - stern, REACH * 2) * 0.92
      const wantRoll = -Math.atan2(float - mid, FLOAT_Z) * 0.8
      if (fresh) {
        fresh = false
        rest.y = y
        rest.pitch = wantPitch
        rest.roll = wantRoll
        speed.y = speed.pitch = speed.roll = 0
      } else {
        spring('y', y, 60, 11, dt)
        spring('pitch', wantPitch, 34, 8, dt)
        spring('roll', wantRoll, 30, 7, dt)
      }
      this.afloat += ((wet(-REACH) + wet(0) + wet(REACH)) / 3 - this.afloat) * Math.min(1, dt * 6)
      onto.position.set(x, rest.y, z)
      q.setFromAxisAngle(UP, -heading)
      onto.quaternion.copy(q).multiply(pitch.setFromAxisAngle(Z, rest.pitch)).multiply(roll.setFromAxisAngle(X, rest.roll))
      onto.updateMatrixWorld(true)
    },
  }
}
export type Floating = ReturnType<typeof createFloating>

/**
 * What she does to the water: foam round the hull and the float where they cut
 * it, and the track she leaves. One mesh, its heights taken from the drawn sea.
 */
export function createWake(seaAt: (x: number, z: number, t: number) => number, lowPower: boolean) {
  const ROWS = lowPower ? 26 : 36
  const COLS = 7
  const RING = 30
  const verts = ROWS * COLS + RING * 3 + RING * 3
  const pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage)
  // x across the track (-1..1) or out from the hull (0..1), y metres astern, z 0 track, 1 hull, w strength
  const wash = new THREE.BufferAttribute(new Float32Array(verts * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const index: number[] = []
  for (let r = 0; r + 1 < ROWS; r++) for (let c = 0; c + 1 < COLS; c++) {
    const a = r * COLS + c
    index.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1)
  }
  for (let hull = 0; hull < 2; hull++) {
    const base = ROWS * COLS + hull * RING * 3
    for (let i = 0; i < RING; i++) for (let k = 0; k < 2; k++) {
      const a = base + i * 3 + k
      const c = base + ((i + 1) % RING) * 3 + k
      index.push(a, c, a + 1, a + 1, c, c + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(index)
  geometry.setAttribute('position', pos)
  geometry.setAttribute('wash', wash)
  const uniforms = { uTime: { value: 0 }, uTint: { value: new THREE.Color(0.5, 0.48, 0.47) }, uPower: { value: 1 }, uFar: { value: 0 } }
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
      uniform float uTime, uPower, uFar;
      uniform vec3 uTint;
      varying vec4 vWash;
      varying vec2 vAt;
      float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        // Lace: two sheets of bubbles sliding over each other, thin where they cross
        vec2 p = vAt * 2.6;
        float a = n(p + vec2(uTime * .22, 0.)), b = n(p * 2.3 - vec2(0., uTime * .31));
        float lace = 1. - abs(a * .62 + b * .38 - .5) * 2.;
        float foam;
        if (vWash.z > .5) {
          float edge = 1. - vWash.x;
          foam = smoothstep(1.02 - edge * .52, 1.12 - edge * .36, lace + edge * .16) * edge * 1.1 + smoothstep(.8, 1., edge) * .3;
        } else {
          float side = abs(vWash.x);
          float age = vWash.y;
          float arms = smoothstep(.62, .84, side) * (1. - smoothstep(.86, 1., side)) * exp(-age * mix(.13, .035, uFar));
          float middle = (1. - smoothstep(.06, .36, side)) * exp(-age * mix(.2, .045, uFar));
          float need = mix(1.02, .62, clamp(arms * .8 + middle, 0., 1.));
          foam = smoothstep(need, need + .16, lace) * (arms * .8 + middle);
          foam = max(foam, (arms * .34 + middle * .3) * uFar);
          foam *= smoothstep(0., .5, age);
        }
        gl_FragColor = vec4(uTint, clamp(foam * vWash.w * uPower, 0., .92));
      }`,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Finale wake'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 2
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = mesh.userData.noCast = true

  const at = { x: 0, z: 0, heading: 0 }
  const p = new THREE.Vector3()
  return {
    mesh,
    uniforms,
    triangles: index.length / 3,
    /**
     * `track(back)` puts where she was, that many metres ago, in `at`; `long`
     * is how much of a track there is yet, `speed` how hard she is driven.
     */
    update(t: number, boat: THREE.Object3D, track: (back: number, out: { x: number; z: number; heading: number }) => void, long: number, speed: number) {
      uniforms.uTime.value = t
      let i = 0
      for (let r = 0; r < ROWS; r++) {
        const k = r / (ROWS - 1)
        const back = long * k * k
        track(back + HALF * 0.55, at)
        const half = 0.3 + 0.3 * back
        const rx = -Math.sin(at.heading)
        const rz = Math.cos(at.heading)
        const fade = (1 - k) * Math.min(1, speed / 2.2)
        for (let c = 0; c < COLS; c++, i++) {
          const across = (c / (COLS - 1)) * 2 - 1
          const x = at.x + rx * across * half
          const z = at.z + rz * across * half
          pos.setXYZ(i, x, seaAt(x, z, t) + 0.018, z)
          wash.setXYZW(i, across, back, 0, fade)
        }
      }
      const stir = 0.42 + 0.58 * Math.min(1, speed / 2.6)
      for (let hull = 0; hull < 2; hull++) {
        const long = hull ? 1.95 * S : HALF * 0.93
        for (let j = 0; j < RING; j++) {
          const a = (j / RING) * TAU
          const x = Math.cos(a) * long
          const side = Math.sin(a)
          const half = hull ? 0.09 * Math.sqrt(Math.abs(side)) : waterBeam(x) * Math.min(1, Math.abs(side) * 6)
          // The bow throws more of it than the quarter does
          const throwOut = (hull ? 0.12 : 0.17) + (hull ? 0.1 : 0.2) * smooth(x / long, 0.1, 1) * stir
          for (let k = 0; k < 3; k++, i++) {
            const out = k === 0 ? -0.05 : k === 1 ? throwOut * 0.45 : throwOut
            p.set(x + Math.cos(a) * out * (Math.abs(side) < 0.4 ? 1.2 : 0.2), DRAFT, (hull ? FLOAT_Z : 0) + Math.sign(side) * half + side * out).applyMatrix4(boat.matrixWorld)
            p.y = seaAt(p.x, p.z, t) + 0.022
            pos.setXYZ(i, p.x, p.y, p.z)
            wash.setXYZW(i, k / 2, 0, 1, stir)
          }
        }
      }
      pos.needsUpdate = true
      wash.needsUpdate = true
    },
  }
}
