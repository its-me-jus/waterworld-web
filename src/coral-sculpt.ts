import * as THREE from 'three'

const TAU = Math.PI * 2
type Kind = 'staghorn' | 'plate' | 'brain'
type Point = THREE.Vector3
type Ring = { centre: Point; radius: number; colour: THREE.Color }
const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const polar = (angle: number, radius: number, y: number) =>
  vec(radius * Math.cos(angle), y, radius * Math.sin(angle))

/**
 * Grow one hard coral in its local frame. The foot is at zero and +Y is up.
 * Choose a few seeds once per garden and instance the resulting meshes.
 * Odd and even seeds alternate the dominant pigment of each species.
 */
export function sculptCoral(kind: Kind, seed: number, lowPower: boolean): THREE.BufferGeometry {
  let state = (Math.imul(seed, 2654435761) >>> 0) % 2147483646 + 1
  const rand = () => ((state = state * 16807 % 2147483647) - 1) / 2147483646
  const odd = (seed & 1) !== 0
  const pos: number[] = [], rgb: number[] = [], indices: number[] = []
  function point(p: Point, colour: THREE.Color, shade = 1) {
    pos.push(p.x, p.y, p.z)
    rgb.push(colour.r * shade, colour.g * shade, colour.b * shade)
    return pos.length / 3 - 1
  }
  // Rings run from +X toward +Z. Weld the seam and bridge each set of
  // rings from the underside to the crown, including the single-vertex caps.
  function join(from: number, to: number, n: number, start = false, end = false) {
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      if (start) indices.push(from, to + j, to + k)
      else if (end) indices.push(from + j, to, from + k)
      else indices.push(from + j, to + j, from + k, from + k, to + j, to + k)
    }
  }

  function branch(rows: Ring[], sides: number) {
    const axis = vec(0, 0, 0)
    const tangent = vec(1, 0, 0)
    const across = vec(0, 0, 0)
    const p = vec(0, 0, 0)
    let prev = point(rows[0].centre, rows[0].colour)
    rows.forEach(({ centre, radius, colour }, i) => {
      const last = i === rows.length - 1
      if (last) {
        join(prev, point(centre, colour), sides, false, true)
        return
      }
      axis.subVectors(rows[i + 1].centre, i ? rows[i - 1].centre : centre).normalize()
      // Carry the section along curved branches without twisting the tip.
      tangent.addScaledVector(axis, -axis.dot(tangent)).normalize()
      across.crossVectors(tangent, axis)
      const base = pos.length / 3
      for (let j = 0; j < sides; j++) {
        const a = j * TAU / sides
        const r = radius * (0.94 + rand() * 0.12)
        p.copy(centre).addScaledVector(tangent, r * Math.cos(a)).addScaledVector(across, r * Math.sin(a))
        point(p, colour, 0.82 + 0.18 * rand())
      }
      join(prev, base, sides, i === 0)
      prev = base
    })
  }

  function staghorn() {
    const base = new THREE.Color(odd ? '#853149' : '#9a4029')
    const body = new THREE.Color(odd ? '#fa536a' : '#ff9638')
    const lip = new THREE.Color(odd ? '#ffa894' : '#ffe085')
    const tip = new THREE.Color('#fff4d6')
    const foot = (y: number, radius: number, colour: THREE.Color): Ring => ({ centre: vec(0, y, 0), radius, colour })
    branch([foot(0, 0.14, base), foot(0.115, 0.175, base), foot(0.19, 0.09, body), foot(0.24, 0, body)], lowPower ? 5 : 8)

    const count = lowPower ? 8 : 10
    const phi = rand() * TAU
    for (let j = 0; j < count; j++) {
      const angle = phi + j * 2.39996
      const span = 0.085 + 0.55 * Math.sqrt(j / (count - 1))
      const height = 0.95 - 0.41 * span + (rand() - 0.5) * 0.16
      const bend = 0.66 * (rand() - 0.5)
      const path = (t: number) => polar(angle + bend * Math.sin(2.5 * t), span * (0.14 + 0.86 * Math.sin(t * 1.52)), 0.095 + t * (height - 0.095))
      const skin = body.clone().lerp(lip, rand() * 0.19)
      const row = (t: number, radius: number, colour: THREE.Color): Ring => ({ centre: path(t), radius, colour })
      const stem = [
        row(0, 0.082, base), row(0.27, 0.064, base.clone().lerp(skin, 0.56)), row(0.55, 0.045, skin),
        row(0.84, 0.035, skin), row(0.953, 0.024, lip), row(0.982, 0.016, tip), row(1, 0, tip),
      ]
      if (lowPower) stem.splice(5, 1)
      branch(stem, lowPower ? 5 : 6)

      // Fork alternately to each side. Each fork reaches for the light
      // again, with a smaller pale bud on its outside bend.
      const forks = lowPower ? 2 : 3
      for (let f = 0; f < forks; f++) {
        const at = (f + 0.9 + rand() * 0.26) / (forks + 1.5)
        const origin = path(at)
        const side = f % 2 === 0 ? 1 : -1
        const az = angle + side * (0.94 + rand() * 0.68)
        const length = 0.27 - 0.11 * at + 0.075 * rand()
        const elbow = origin.clone().add(polar(az, length * 0.49, length * 0.31))
        const end = origin.clone().add(polar(az + 0.24 * side, length * 0.69, length))
        branch([
          { centre: origin, radius: 0.043, colour: skin },
          { centre: elbow, radius: 0.034, colour: skin },
          { centre: end.clone().lerp(elbow, 0.2), radius: 0.024, colour: lip },
          { centre: end.clone().lerp(elbow, 0.075), radius: 0.016, colour: tip },
          { centre: end, radius: 0, colour: tip },
        ], lowPower ? 4 : 5)
        const bud = elbow.clone().add(polar(az - 0.82 * side, 0.081, 0.085 + 0.065 * rand()))
        branch([
          { centre: elbow, radius: 0.027, colour: skin },
          { centre: bud.clone().lerp(elbow, 0.23), radius: 0.019, colour: lip },
          { centre: bud, radius: 0, colour: tip },
        ], 4)
      }
    }
  }

  function plate() {
    const base = new THREE.Color(odd ? '#84472d' : '#882242')
    const body = new THREE.Color(odd ? '#ff9e2a' : '#fa594b')
    const growth = new THREE.Color(odd ? '#ffec88' : '#ffab72')
    const edge = new THREE.Color('#fff0ad')
    const n = lowPower ? 23 : 34
    const phi = rand() * TAU
    // Older cups fuse at the foot, forming the central column.
    branch([
      { centre: vec(0, 0, 0), radius: 0.21, colour: base },
      { centre: vec(-0.01, 0.24, 0), radius: 0.155, colour: base },
      { centre: vec(0.034, 0.46, 0.023), radius: 0.108, colour: base.clone().lerp(body, 0.32) },
      { centre: vec(0, 0.655, 0), radius: 0.09, colour: body },
      { centre: vec(0, 0.69, 0), radius: 0, colour: body },
    ], lowPower ? 8 : 12)
    const layers = lowPower ? 4 : 5
    for (let layer = 0; layer < layers; layer++) {
      const t = layer / (layers - 1)
      const a = phi + layer * 2.39996
      const reach = 0.51 - t * 0.217 + 0.046 * rand()
      const height = 0.075 + 0.56 * t
      const centre = polar(a, 0.135 - t * 0.042, height)
      const dash = 0.92 + 0.08 * rand()
      const inner = base.clone().lerp(body, 0.19 + 0.52 * t)
      const top = body.clone().lerp(growth, 0.18 * t)
      const rows: [number, number, THREE.Color][] = [
        [0.25, -0.06, base], [0.77, 0.02, inner], [1, 0.107, growth],
        [0.994, 0.138, edge], [0.92, 0.119, top], [0.65, 0.074, top], [0.33, 0.04, inner],
      ]
      if (lowPower) rows.splice(5, 1)
      let prev = point(centre.clone().setY(height - 0.065), base)
      for (let row = 0; row < rows.length; row++) {
        const [r, lift, colour] = rows[row]
        const start = pos.length / 3
        for (let j = 0; j < n; j++) {
          const theta = j * TAU / n
          const q = theta - a
          const fold = 0.073 * Math.cos(q * 4 + a) + 0.03 * Math.sin(q * 7) + 0.024 * Math.sin(q * 9 + phi)
          const radius = reach * r * (1 + 0.16 * Math.cos(q) + r * fold)
          const curl = 0.078 * Math.cos(q) + 0.052 * Math.sin(3 * q + a * 2) + 0.021 * Math.sin(6 * q + 2)
          const p = polar(theta, radius, lift + r * curl + r * r * fold * 0.21)
          p.z *= dash
          p.add(centre)
          const fluting = 0.065 * Math.sin(10 * theta + a)
          point(p, colour, 0.725 + 0.115 * Math.cos(q) + rand() * 0.095 + fluting)
        }
        join(prev, start, n, row === 0)
        prev = start
      }
      join(prev, point(centre.clone().setY(height + 0.036), inner), n, false, true)
    }
  }

  function brain() {
    const groove = new THREE.Color(odd ? '#285655' : '#513478')
    const crest = new THREE.Color(odd ? '#d9ef6c' : '#edb2ff')
    const n = lowPower ? 37 : 52
    const rows = lowPower ? 17 : 25
    const phi = TAU * rand()
    const p = vec(0, 0, 0)
    const xAxis = vec(1, 0, 0), zAxis = vec(0, 0, 1)
    const pigment = new THREE.Color()
    let prev = 0
    // Curl a set of raised bands around a dome. Twists about two axes
    // bend the valleys back on themselves while keeping adjacent ribs apart.
    for (let i = 0; i <= rows; i++) {
      const lat = (i / rows - 0.5) * Math.PI
      const pole = i === 0 || i === rows
      const peak = i % 2
      const start = pos.length / 3
      for (let j = 0; j < (pole ? 1 : n); j++) {
        const a = TAU * j / n
        p.copy(polar(a, Math.cos(lat), Math.sin(lat)))
        p.applyAxisAngle(xAxis, 0.21 * Math.sin(p.x * 7 + phi) + 0.064 * Math.cos(p.x * 12))
        p.applyAxisAngle(zAxis, 0.17 * Math.sin(p.z * 8 - phi) + 1.05)
        const lumps = 0.05 * Math.cos(p.x * 4 + p.y * 5) + 0.032 * Math.sin(6 * p.z - phi)
        const r = 0.97 + 0.063 * peak + lumps
        const value = 0.46 + 0.47 * Math.max(0, p.y) + 0.07 * rand()
        p.set(p.x * 0.65 * r, 0.35 + p.y * 0.49 * r, p.z * 0.57 * r)
        pigment.copy(groove).lerp(crest, peak ? 0.78 + rand() * 0.22 : rand() * 0.09)
        point(p, pigment, value)
      }
      if (i > 0) join(prev, start, n, i === 1, i === rows)
      prev = start
    }
  }

  if (kind === 'staghorn') staghorn()
  else if (kind === 'plate') plate()
  else brain()

  const mesh = new THREE.BufferGeometry()
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3))
  mesh.setIndex(indices)
  mesh.computeVertexNormals()
  mesh.computeBoundingBox()
  mesh.computeBoundingSphere()
  return mesh
}
