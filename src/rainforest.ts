import * as THREE from 'three'

// Build directly into the island's two batches. No scene nodes or per-frame
// updates per branch, vine, or leaf. Both materials use the trunk's wind scale.
class Growth {
  position: number[] = []
  uv: number[] = []
  color: number[] = []
  wind: number[] = []
  index: number[] = []

  vertex(p: THREE.Vector3, u: number, v: number, wind: number, r: number, g: number, b: number) {
    this.position.push(p.x, p.y, p.z)
    this.uv.push(u, v)
    this.color.push(r, g, b)
    this.wind.push(wind)
  }

  /** Join the last two rows, open across a root or closed around a stem. */
  join(width: number, closed = false) {
    const first = this.wind.length - width * 2
    for (let i = 0; i < (closed ? width : width - 1); i++) {
      const a = first + i
      const b = first + (i + 1) % width
      this.index.push(a, b, a + width, b, b + width, a + width)
    }
  }

  geometry(phase: number) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3))
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 1))
    g.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(this.wind.length).fill(phase), 1))
    g.setIndex(this.index)
    g.computeVertexNormals()
    return g
  }
}

const tau = Math.PI * 2
type Node = { p: THREE.Vector3; radius: number; wind: number }

/** Carry the cross-section along the curve so it doesn't flip at the bottom of a loop. */
function stem(batch: Growth, path: Node[], sides: number, tint: THREE.Color) {
  const tangent = new THREE.Vector3()
  const across = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const p = new THREE.Vector3()
  let distance = 0
  for (let i = 0; i < path.length; i++) {
    const node = path[i]
    tangent.subVectors(path[Math.min(i + 1, path.length - 1)].p, path[Math.max(0, i - 1)].p).normalize()
    if (i === 0 && Math.abs(tangent.y) > 0.9) up.set(1, 0, 0)
    across.crossVectors(up, tangent).normalize()
    up.crossVectors(tangent, across)
    if (i) distance += node.p.distanceTo(path[i - 1].p)
    for (let j = 0; j < sides; j++) {
      const a = tau * j / sides
      p.copy(node.p).addScaledVector(across, Math.cos(a) * node.radius).addScaledVector(up, Math.sin(a) * node.radius)
      batch.vertex(p, j / sides, distance * 0.32, node.wind, tint.r, tint.g, tint.b)
    }
    if (i) batch.join(sides, true)
  }
}

/** Pointed, folded leaves with a pale rib, a cupped blade and a drooping tip. */
function leaf(batch: Growth, at: Node, angle: number, length: number, light: number) {
  const first = batch.wind.length
  const x = Math.cos(angle), z = Math.sin(angle)
  const point = (t: number, side: number, drop: number, shade: number) => {
    const p = at.p.clone()
    p.x += (t * x - side * z) * length
    p.z += (t * z + side * x) * length
    p.y -= drop * length
    const k = shade * light
    batch.vertex(p, 0, 0, at.wind + t * 0.24, k * (0.62 + 0.45 * light), k, k * 0.86)
  }
  point(0, 0, 0, 0.46)
  point(0.12, -0.28, 0.08, 0.75)
  point(0.39, 0, -0.02, 1.52)
  point(0.12, 0.28, 0.08, 0.93)
  point(0.35, -0.3, 0.21, 0.72)
  point(0.35, 0.3, 0.21, 1.05)
  point(0.68, -0.18, 0.39, 0.79)
  point(0.68, 0.18, 0.39, 1.02)
  point(0.84, 0, 0.72, 1.1)
  const i = first
  batch.index.push(
    i, i + 2, i + 1, i, i + 3, i + 2,
    i + 1, i + 2, i + 4, i + 2, i + 3, i + 5,
    i + 4, i + 2, i + 6, i + 2, i + 5, i + 7,
    i + 6, i + 2, i + 8, i + 2, i + 7, i + 8,
  )
}

/** The cylinder has already been baked and placed in island space. Use its
 * actual taper, phase and bark tint so the join holds through a gust. */
export function rainforestTree(
  trunk: THREE.CylinderGeometry,
  rand: (salt: number) => number,
  ground: (x: number, z: number) => number,
  lush: boolean,
) {
  const wood = new Growth(), vines = new Growth()
  const { radiusBottom: r, radiusTop, height } = trunk.parameters
  const { position, color, aPhase } = trunk.attributes
  const x = position.getX(0), y = position.getY(0) - height, z = position.getZ(0) - radiusTop
  const phase = aPhase.getX(0)
  const bark = new THREE.Color(color.getX(0), color.getY(0), color.getZ(0))
  const turn = rand(81.1) * tau
  const count = r > 0.95 ? 6 : 3 + Math.floor(rand(81.2) * 3)
  const flare = 0.4 + rand(81.3) * 0.65
  const p = new THREE.Vector3()
  // Fluted fins, tallest at the bole, curving downhill into the soil. Every
  // cross-section has buried skirts on both sides, even across a sloping face.
  for (let k = 0; k < count; k++) {
    const a = turn + (k + 0.38 * rand(k + 82)) * tau / count
    const dx = Math.cos(a), dz = Math.sin(a)
    const reach = Math.min(r * (2.5 + rand(k + 92) * 2.7), r > 0.95 ? 3 : 2.45)
    const rise = Math.min(height * 0.44, r * (3.1 + rand(k + 102) * 3.3), 4.1) * flare
    const bend = reach * (rand(k + 112) - 0.5) * 0.36
    const steps = lush ? 6 : 4
    for (let j = 0; j <= steps; j++) {
      const t = j / steps
      const along = r * 0.48 + (reach - r * 0.48) * t
      const curve = Math.sin(t * 4) * bend
      const arch = rise * (1 - t) ** 2.8 + 0.12 * (1 - t) - 0.09 * t ** 6
      const width = r * (0.63 - 0.54 * t)
      for (const s of [-1, -0.3, 0, 0.3, 1]) {
        const across = curve + s * width
        p.set(x + dx * along - dz * across, 0, z + dz * along + dx * across)
        const foot = Math.abs(s) === 1
        p.y = ground(p.x, p.z) + (foot ? -0.16 : arch * (1 - Math.abs(s) ** 1.6))
        const shade = foot ? 0.19 : 0.85 - 0.28 * t - Math.abs(s) * 0.42
        const moss = s === 0 ? 0.38 * t : 0
        // Project the grain down the fin rather than stretching one fissure
        // across the entire face as its taper narrows.
        wood.vertex(p, along * 0.58 + across * 0.18 + (p.y - y) * 0.17, (p.y - y) * 0.32, Math.max(0, (p.y - y) / height) * (1 - t),
          bark.r * (shade - moss * 0.45), bark.g * (shade + moss), bark.b * (shade - moss))
      }
      if (j) wood.join(5)
    }
  }

  if (height < 4.5) return { wood: wood.geometry(phase) }
  const node = (d: number, h: number, a: number, radius: number, wind = h / height): Node => ({
    p: new THREE.Vector3(x + d * Math.cos(a), y + h, z + d * Math.sin(a)), radius, wind,
  })
  const liana = new THREE.Color(0.44, 0.55, 0.23)
  // One climbing stem winds around the taper and ducks back into the bark.
  const climb: Node[] = []
  const n = lush ? 16 : 10
  const end = Math.min(height * 0.79, 6.5)
  for (let j = 0; j <= n; j++) {
    const t = j / n, h = 0.45 + t * (end - 0.45)
    const a = turn + t * (4.2 + rand(120) * 2.6) + Math.sin(t * 7.4) * 0.2
    const d = THREE.MathUtils.lerp(r, radiusTop, h / height) * (j === 0 || j === n ? 0.8 : 1.05)
    const knot = node(d, h, a, 0.046 - t * 0.021)
    climb.push(knot)
    if (j > 0 && j < n && rand(j + 123) > 0.21) {
      const side = j % 2 ? 1 : -1
      leaf(vines, knot, a + side, 0.24 + rand(j + 143) * 0.42, 0.72 + rand(j + 163) * 0.65)
      if (lush && j % 3 !== 0) leaf(vines, knot, a - side * 0.47, 0.36 + rand(j + 223) * 0.42, 1.08)
    }
  }
  stem(vines, climb, 4, liana)

  if (lush || rand(183) < 0.6) {
    // A real fork carries the two ends of the hanging loop. Its wind follows
    // the two attachment points, with just a little more play at the bottom.
    const a = turn + 2.3
    const arm = Math.min(3.6, 1.7 + r * 1.4 + rand(184) * 0.68)
    const h = Math.max(2.8, height * (0.32 + rand(185) * 0.12))
    const branch = [
      node(0, h - 0.7, a, r * 0.53),
      node(r * 1.13, h, a, r * 0.38),
      node(arm * 0.67, h + 0.68, a + 0.14, r * 0.24),
      node(arm, h + 1.55, a + 0.16, r * 0.15),
      node(arm * 1.15, Math.max(height * 0.9, h + 2.28), a + 0.06, r * 0.06),
    ]
    stem(wood, branch, 6, bark)
    const from = branch[1], to = branch[3]
    const mid = from.p.clone().lerp(to.p, 0.5)
    const sag = Math.min(h * 0.69, mid.y - ground(mid.x, mid.z) - 2.1)
    if (sag > 0.45) {
      const loop: Node[] = []
      for (let j = 0; j <= 10; j++) {
        const t = j / 10, fall = 4 * t * (1 - t)
        const p = from.p.clone().lerp(to.p, t)
        p.y -= sag * fall
        p.x += 0.19 * Math.sin(t * tau) * fall
        const knot = { p, radius: 0.035, wind: THREE.MathUtils.lerp(from.wind, to.wind, t) + 0.16 * fall }
        loop.push(knot)
        if (j > 0 && j < 10 && rand(190 + j) > 0.36) {
          leaf(vines, knot, a + (j % 2 ? 1.6 : -1.6), 0.24 + rand(200 + j) * 0.3, 0.8 + rand(210 + j) * 0.56)
        }
      }
      stem(vines, loop, 4, liana)
    }
  }
  return { wood: wood.geometry(phase), vines: vines.geometry(phase) }
}
