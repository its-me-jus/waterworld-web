import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'
import { band, TAPA, THATCH, WEAVE, campAtlas } from '../story/camp-tex'
import { Batch, hash, hex, lump, paintVerts, place, pole, TAU } from '../story/prop-geo'
import { skyFill } from '../skyfill'

const EAVE = 4.08
const OPENING = 0.54
const bark = hex('#815134')
const heartwood = hex('#ae7543')
const cane = hex('#d8ab67')
const cord = hex('#e4be81')
const dark = hex('#472925')
const shell = hex('#ffe3b9')
const rust = hex('#da562e')
const lagoon = hex('#31848c')
const basalt = hex('#635953')
const stoneTop = hex('#b39b79')
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

/**
 * The hearth is on a slope. Four feet, set separately on the hillside, carry
 * the roof on their shoulders, leaving both seats and the lane to the pool
 * open. Local +z is the way in and +x is Tala's side of the fire.
 */
export function createShelter(
  scene: THREE.Scene, fire: THREE.Vector3, approachX: number, approachZ: number,
  ground: (x: number, z: number) => number, lowPower: boolean,
) {
  const root = new THREE.Group()
  root.name = 'Storm shelter'
  root.position.copy(fire)
  root.rotation.y = Math.atan2(approachX, approachZ)
  const ax = Math.sin(root.rotation.y), az = Math.cos(root.rotation.y)
  const floor = (x: number, z: number) => ground(fire.x + x * az + z * ax, fire.z - x * ax + z * az) - fire.y
  const sx = THREE.MathUtils.clamp((floor(4, 0) - floor(-4, 0)) * .075, -.24, .24)
  const sz = THREE.MathUtils.clamp((floor(0, 4) - floor(0, -4)) * .075, -.24, .24)
  const frame = new Batch()
  const fibre = new Batch()
  const sides = lowPower ? 5 : 7
  const [th, tf] = band(THATCH)
  const [wh, wf] = band(WEAVE)
  const [ph, pf] = band(TAPA)
  const stick = (a: THREE.Vector3, b: THREE.Vector3, r: number, colour: THREE.Color, taper = 1, n = sides, cap = false) =>
    frame.add(pole(a, b, r, r * taper, n, colour, cap))
  const fruit = (at: THREE.Vector3, x: number, y: number, z: number, colour: THREE.Color, angle = 0) =>
    frame.add(place(new THREE.IcosahedronGeometry(1), at.x, at.y, at.z,
      new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), angle), x, y, z), colour)

  // The rafters scoop up toward the four open sides. The smoke hole stays
  // clear, with a double hoop where the rafters meet instead of a centre post.
  const height = (r: number, a: number, x: number, z: number) => {
    const scoop = (r / EAVE) ** 3 * (.22 * Math.cos(4 * a) + .055 * Math.sin(7 * a))
    return 5.02 - .565 * r + scoop + sx * x + sz * z
  }
  const roof = (r: number, a: number, above = 0) => {
    const x = r * Math.sin(a), z = r * Math.cos(a)
    return v(x, height(r, a, x, z) + above, z)
  }
  const ribs = lowPower ? 16 : 24
  for (let i = 0; i < ribs; i++) {
    const a = i * TAU / ribs, b = (i + 1) * TAU / ribs
    const main = i % (ribs / 4) === ribs / 8
    const radius = main ? .075 : .037
    const elbow = roof(2.35, a, -.13)
    stick(roof(OPENING, a, -.14), elbow, radius * .8, heartwood)
    stick(elbow, roof(EAVE - .1, a, -.11), radius, main ? bark : cane)
    stick(roof(OPENING, a, -.17), roof(OPENING, b, -.17), .066, bark)
    stick(roof(OPENING, a, .05), roof(OPENING, b, .05), .046, cord)
    stick(roof(3.49, a, -.2), roof(3.49, b, -.2), .07, bark)
    if (!lowPower) stick(roof(2.35, a, -.18), roof(2.35, b, -.18), .036, heartwood)
    if (main) {
      // Paired crooked tips rise out of the last binding.
      for (const dir of [-1, 1]) {
        const tip = roof(.56, a + dir * .47, .53)
        stick(roof(.85, a - dir * .14, -.08), tip, .05, heartwood, .63, sides, true)
        stick(tip.clone().lerp(roof(.85, a - dir * .14, -.08), .18), tip, .044, rust, .8)
      }
    }
  }

  // Continuous plaiting below overlapping courses of dry palm. Each course
  // is tied flat at the top and kicks up as it passes over the next one.
  const segments = lowPower ? 32 : 48
  const rows = lowPower ? 7 : 10
  const spacing = (EAVE - OPENING) / rows
  for (let row = 0; row < rows; row++) {
    const inner = OPENING + spacing * row
    const outer = inner + spacing
    const tiles = Math.round((inner + outer) * Math.PI / 1.9)
    const offset = hash(row + 8)
    for (let i = 0; i < segments; i++) {
      const a = i * TAU / segments, b = (i + 1) * TAU / segments
      const u = offset + tiles * i / segments, u2 = u + tiles / segments
      const straw = new THREE.Color(1.2, 1.06, .82).multiplyScalar(.81 + hash(i + 12.77 * row) * .33)
      const fringe = row === rows - 1
      const tips = (j: number) => {
        const r = outer + (fringe ? .1 : .69 * spacing) + hash(row + (j % segments) * 12.5) * .073
        return roof(r, j * TAU / segments, .088 + hash(row + (j % segments) * 9.3) * .04)
      }
      const left = tips(i), right = tips(i + 1)
      fibre.quad(left, right, roof(inner, b, .019), roof(inner, a, .019), straw, [u, tf, u2, th])
      const innerTone = new THREE.Color(.4, .33, .26).multiplyScalar(.95 + .18 * hash(row))
      fibre.quad(roof(outer, a, -.06), roof(outer, b, -.06), roof(inner, b, -.06), roof(inner, a, -.06),
        innerTone, [u, wf, u2, wh])
      if (fringe) {
        const end = (p: THREE.Vector3, j: number) =>
          v(p.x * .997, p.y - .39 - .19 * hash((j % segments) * .83), p.z * .997)
        fibre.quad(end(left, i), end(right, i + 1), right, left, straw, [u, tf, u2, th + .055])
      }
    }
  }

  // Plaited ceremonial bands and crossed lashings at the joints.
  const post = 3.49 / Math.SQRT2
  for (const xSign of [-1, 1]) for (const zSign of [-1, 1]) {
    const x = post * xSign, z = post * zSign
    const a = Math.atan2(x, z)
    const y = floor(x, z)
    const top = roof(3.49, a, -.18)
    const at = (h: number) => v(x, h, z)
    // Weathered trunks. Keep the same grooves along the length of the bark
    // and darken the foot where spray and rain collect between the stones.
    const grain = xSign * 47 + zSign * 82
    const foot = y - .35
    const length = top.y + .1 - foot
    frame.add(pole(at(foot), at(top.y + .1), .16, .116, lowPower ? 12 : 22, (p, normal, c) => {
      const light = hash(grain + Math.round(Math.atan2(normal.x, normal.z) * 37))
      c.copy(bark).lerp(heartwood, light * .8)
      c.multiplyScalar(.72 + .32 * hash(grain + Math.round(Math.atan2(p.x, p.z) * 30)))
      c.lerp(dark, .65 * (1 - THREE.MathUtils.smoothstep(p.y + length * .5, .4, 1.24)))
    }, false, 3))
    // A handful of chocks bed each post into the slope. Keep them inside
    // the shoulder of the post so the way between the seats stays open.
    const stones = lowPower ? 4 : 6
    for (let i = 0; i < stones; i++) {
      const theta = i * TAU / stones + .6 * hash(grain + i)
      const px = x + .165 * Math.sin(theta), pz = z + .165 * Math.cos(theta)
      const size = .084 + .067 * hash(grain - 3 * i + .4)
      const rock = paintVerts(lump(grain + i), (p, n, c) => {
        c.copy(basalt).lerp(stoneTop, Math.max(0, n.y * .35 + p.y * .5))
      })
      frame.add(place(rock, px, floor(px, pz), pz, undefined, size, size * 1.1, size))
    }
    const colour = xSign === zSign ? lagoon : rust
    const bandAt = (h: number, thickness: number, r: number, tint: THREE.Color) =>
      stick(at(h), at(h + thickness), r, tint, 1, sides + 2)
    for (const dir of [-1, 1]) {
      const brace = roof(3.49, a + dir * TAU / ribs, -.21)
      stick(at(top.y - .59), brace, .052, heartwood, .73)
    }
    for (const h of [top.y - .7, top.y - .18, y + .24]) {
      bandAt(h - .012, .15, .166, dark)
      for (let j = 0; j < 3; j++) bandAt(h + j * .043, .037, .173, j === 1 ? cane : cord)
    }
    const marker = y + 1.15
    bandAt(marker - .12, .52, .155, colour)
    bandAt(marker - .095, .024, .161, shell)
    bandAt(marker + .346, .028, .161, shell)
    const step = TAU / 12
    const knot = (theta: number, h: number) => at(h).add(v(Math.sin(theta) * .165, 0, Math.cos(theta) * .165))
    for (let i = 0; i < 12; i++) {
      const p = i * step
      fibre.quad(knot(p, marker), knot(p + step, marker), knot(p + step, marker + .27), knot(p, marker + .27),
        shell, [i / 24, pf, (i + 1) / 24, ph])
      if (!lowPower) {
        for (const sign of [-1, 1]) {
          stick(knot(p, top.y - .57), knot(p + sign * step, top.y - .18), .011, cord, 1, 3)
        }
      }
    }
  }

  // Folded bark cloth stretched between the uprights, scalloping under
  // its own weight. Small lengths of shell and seed hang from the folds.
  for (const zSign of [-1, 1]) {
    const col = zSign > 0 ? hex('#ffab78') : hex('#8ddadd')
    const edge = (t: number) => {
      const a = roof(3.49, Math.atan2(-1, zSign), -.24)
      const b = roof(3.49, Math.atan2(1, zSign), -.24)
      return a.lerp(b, t).add(v(0, -.21 * Math.sin(t * Math.PI), zSign * .065 * Math.cos(t * TAU * 4)))
    }
    const steps = 24
    for (let i = 0; i < steps; i++) {
      const t = i / steps, t2 = (i + 1) / steps
      const a = edge(t), b = edge(t2)
      const hem = (at: THREE.Vector3, k: number) =>
        at.clone().add(v(0, -.14 - .065 * Math.abs(Math.sin(k * TAU * 2)), .02 * zSign))
      fibre.quad(hem(a, t), hem(b, t2), b, a, col, [t * 2, pf, t2 * 2, ph])
      if (i % 6 === 3) {
        const hang = hem(a, t)
        const end = hang.clone().add(v(0, -.21, 0))
        stick(hang, end, .01, cord, 1, 3)
        fruit(end, .048, .07, .034, shell, .22)
        fruit(hang.clone().lerp(end, .48), .035, .039, .03, rust)
      }
    }
  }

  // A pannier and today's fruit kept off the ground near the back post.
  const hook = roof(3.49, Math.PI * 1.375, -.2)
  const pot = hook.clone().add(v(0, -1.41, 0))
  const ring = (a: number, r: number, h: number) => pot.clone().add(v(Math.sin(a) * r, h, Math.cos(a) * r))
  const profile = [[.01, .015], [.21, .025], [.34, .21], [.31, .34], [.33, .38]]
  const pieces = lowPower ? 12 : 16
  for (let i = 0; i < pieces; i++) {
    const a = i * TAU / pieces, b = (i + 1) * TAU / pieces
    for (let j = 1; j < profile.length; j++) {
      const [r, h] = profile[j - 1], [r2, h2] = profile[j]
      fibre.quad(ring(a, r, h), ring(b, r, h), ring(b, r2, h2), ring(a, r2, h2),
        j === 4 ? rust : shell, [i * 2 / pieces, wf, (i + 1) * 2 / pieces, wh])
    }
    stick(ring(a, .33, .38), ring(b, .33, .38), .02, cane, 1, 4)
    if (i % (pieces / 4) === 0) stick(ring(a, .33, .38), hook, .012, cord, 1, 3)
  }
  const mango = hex('#fc9624'), lime = hex('#b6c354')
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4
    const p = ring(a, i < 6 ? .215 : .101, i < 6 ? .39 : .51)
    fruit(p, .096, .13, .1, i % 3 === 1 ? lime : mango, .8 * Math.sin(a))
    const leaf = p.clone().add(v(.12 * Math.cos(a), .15, .12 * Math.sin(a)))
    fruit(leaf, .042, .108, .027, hex('#67853a'), Math.sin(a))
  }

  // The other side has a line of fish hung to dry, tail-up and silver.
  const a = roof(3.49, Math.PI * .75, -.25)
  const b = roof(3.49, Math.PI * .5, -.25)
  stick(a, b, .034, heartwood, 1, sides, true)
  for (let i = 0; i < 5; i++) {
    const at = a.clone().lerp(b, .19 + i * .15)
    const tail = at.clone().add(v(0, -.25 - .16 * hash(i), 0))
    stick(at, tail, .011, cord, 1, 3)
    const size = .74 + .34 * hash(i + .21)
    const axis = (h: number) => tail.clone().add(v(0, h * size, 0))
    const fin = new THREE.ConeGeometry(.1 * size, .16 * size, 5).rotateX(Math.PI).scale(.39, 1, 1)
    frame.add(place(fin, tail.x, tail.y, tail.z), hex('#cb7542'))
    fruit(axis(-.255), .049 * size, .23 * size, .102 * size, i % 2 ? hex('#babab2') : hex('#72a9ad'))
    for (const side of [-1, 1]) fruit(axis(-.397).add(v(side * .019, 0, 0)), .015, .016, .015, dark)
  }

  // Reuse the camp's texture sheet. Warm diffuse fill keeps the weave visible
  // under the eaves, and follows dusk along with the island's other materials.
  function draw(batch: Batch, name: string, woven: boolean) {
    const material = skyFill(new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: .94, emissive: '#806b57', emissiveIntensity: 1.25,
      map: woven ? campAtlas(lowPower) : null, alphaTest: woven ? .36 : 0,
      side: woven ? THREE.DoubleSide : THREE.FrontSide,
    }))
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;')
    }
    const mesh = new THREE.Mesh(batch.build(woven), material)
    mesh.name = name
    mesh.layers.set(DETAIL_LAYER)
    mesh.receiveShadow = true
    mesh.castShadow = woven || !lowPower
    if (!mesh.castShadow) mesh.userData.noCast = true
    root.add(mesh)
  }
  draw(frame, 'Fire shelter timber and provisions', false)
  draw(fibre, 'Fire shelter thatch and cloth', true)
  scene.add(root)

  function contains(eye: THREE.Vector3) {
    const dx = eye.x - fire.x, dz = eye.z - fire.z
    const r = Math.hypot(dx, dz)
    if (r > EAVE - .31 || r < OPENING) return false
    const x = dx * az - dz * ax, z = dx * ax + dz * az
    return eye.y - fire.y < height(r, Math.atan2(x, z), x, z)
  }
  function update(eye: THREE.Vector3) {
    root.visible = eye.distanceToSquared(fire) < 180 * 180
  }
  return { root, update, contains }
}
