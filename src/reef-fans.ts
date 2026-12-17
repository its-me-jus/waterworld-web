import * as THREE from 'three'

const TAU = Math.PI * 2
const { sin, cos } = Math
type Random = () => number

/** One colony in metres, with its attachment at the origin. All the small
 * branches or cups share one geometry, ready to instance across the reef. */
export function sculptFan(kind: 'fan' | 'sponge', seed: number, lowPower: boolean): THREE.BufferGeometry {
  let state = Math.imul(seed ^ 0x5f3759df, 0x9e3779b1)
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const mesh = { xyz: [] as number[], rgb: [] as number[], index: [] as number[] }
  if (kind === 'fan') seaFan(mesh, rand, lowPower)
  else spongeCluster(mesh, rand, lowPower)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.xyz, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(mesh.rgb, 3))
  geometry.setIndex(mesh.index)
  geometry.computeVertexNormals()
  return geometry
}

type Surface = { xyz: number[]; rgb: number[]; index: number[] }

/** A ring is wound from local +X toward +Z, travelling up the outside of
 * a tube and back down its inside. The same stitching works for veins. */
function connect(index: number[], first: number, sides: number) {
  for (let j = 0; j < sides; j++) {
    const a = first + j
    const b = first + (j + 1) % sides
    index.push(a, a + sides, b, b, a + sides, b + sides)
  }
}

function spongeCluster({ xyz, rgb, index }: Surface, rand: Random, low: boolean) {
  // Dark cores several rings below the rolled mouths. A low crown leans
  // away from the taller central cup, showing the openings from the side.
  const count = low ? 6 : 8
  const sides = low ? 9 : 13
  const azimuth = rand() * TAU
  const core = new THREE.Color('#170c28')
  const plum = new THREE.Color('#662b85')
  const orchid = new THREE.Color('#be5db4').lerp(new THREE.Color('#884dcc'), rand())
  const rim = new THREE.Color('#f397a6').lerp(new THREE.Color('#efadff'), rand())
  const light = new THREE.Color('#ffe1b8')
  // height, radius, pigment, strength
  const rings: [number, number, THREE.Color, number][] = [
    [0, 1.06, plum, 0.32],
    [0.18, 1.08, plum, 0.72],
    [0.41, 0.94, orchid, 0.56],
    [0.64, 0.9, orchid, 0.78],
    [0.84, 0.87, orchid, 0.91],
    [0.94, 0.98, orchid, 1.12],
    [0.99, 1.00, rim, 1],
    [1, 0.84, light, 0.93],
    [0.978, 0.73, rim, 0.65],
    [0.88, 0.68, plum, 0.65],
    [0.69, 0.61, core, 0.78],
    [0.49, 0.49, core, 0.27],
  ]
  for (let i = 0; i < count; i++) {
    const angle = azimuth + (i - 1) * TAU / (count - 1) + rand() * 0.22
    const height = i === 0 ? 0.51 + rand() * 0.052 : 0.21 + rand() * 0.19 + (i % 2) * 0.083
    const width = i === 0 ? 0.091 : 0.048 + 0.022 * rand()
    const distance = i === 0 ? 0 : 0.119 + rand() * 0.027
    const lean = (i === 0 ? 0.025 : 0.06 + rand() * 0.05)
    const phase = rand() * TAU
    const strength = 0.82 + rand() * 0.22
    for (let k = 0; k < rings.length; k++) {
      if (low && k === 2) continue
      const [t, scale, colour, value] = rings[k]
      const radial = distance + lean * t * t
      const start = xyz.length / 3
      for (let j = 0; j < sides; j++) {
        const a = angle + j * TAU / sides
        const fold = sin(3 * a + phase + t * 1.6) + 0.65 * sin(5 * a + 2 * t)
        const radius = width * scale * (1 + 0.06 * fold + 0.04 * (rand() - 0.5))
        const top = width * (fold * 0.08 - cos(a - angle) * lean * 3.3)
        const shade = value * strength * (0.85 + 0.3 * rand() + 0.12 * fold)
        xyz.push(radial * cos(angle) + radius * cos(a), t * (height + t * top),
          radial * sin(angle) + radius * sin(a))
        rgb.push(colour.r * shade, colour.g * shade, colour.b * shade)
      }
      if (k > 0) connect(index, start - sides, sides)
      // Close the throat to prevent a glimpse through to the sand.
      if (k === rings.length - 1) {
        for (let j = 1; j < sides - 1; j++) index.push(start, start + j + 1, start + j)
      }
    }
  }
}

/** Gorgonian branches grow outward in a rippling sheet, forking more
 * often near the rim. Fine bridges join neighbours into open lace. */
function seaFan({ xyz, rgb, index }: Surface, rand: Random, low: boolean) {
  const phase = rand() * TAU
  const bend = 0.16 * (rand() - 0.5)
  const warm = rand()
  const base = new THREE.Color('#702337')
  const bark = new THREE.Color('#d63235').lerp(new THREE.Color('#e85421'), warm)
  const flesh = new THREE.Color('#ff6748').lerp(new THREE.Color('#ff9e33'), warm)
  const polyp = new THREE.Color('#ffd08d')
  const axis = new THREE.Vector3(), side = new THREE.Vector3(), plane = new THREE.Vector3()
  const colour = new THREE.Color()
  type Branch = { centre: THREE.Vector3; radius: number; glow: number }[]
  function vein(branch: Branch) {
    // Share rings across bends so the veins catch light in one sweep.
    const sides = branch[0].radius > 0.019 ? 5 : 3
    const spin = rand() * 0.6
    for (let i = 0; i < branch.length; i++) {
      const { centre, radius, glow } = branch[i]
      const start = xyz.length / 3
      colour.copy(base).lerp(bark, Math.min(1, centre.y * 3.3))
      colour.lerp(flesh, glow).lerp(polyp, radius === 0 ? 0.72 : 0.13 * glow * rand())
      if (!radius) {
        xyz.push(centre.x, centre.y, centre.z)
        rgb.push(colour.r, colour.g, colour.b)
        for (let j = 0; j < sides; j++) index.push(start - sides + j, start, start - sides + (j + 1) % sides)
        return
      }
      axis.subVectors(branch[i + 1]?.centre ?? centre, branch[i - 1]?.centre ?? centre).normalize()
      side.set(axis.y, -axis.x, 0).normalize()
      plane.crossVectors(side, axis)
      for (let j = 0; j < sides; j++) {
        const a = j * TAU / sides + spin
        const u = cos(a) * radius, v = sin(a) * radius
        const val = 0.83 + 0.12 * rand() + 0.12 * side.y * cos(a)
        xyz.push(centre.x + side.x * u + plane.x * v, centre.y + side.y * u + plane.y * v,
          centre.z + plane.z * v)
        rgb.push(colour.r * val, colour.g * val, colour.b * val)
      }
      if (i) connect(index, start - sides, sides)
    }
  }
  const root = new THREE.Vector3(0, 0, 0)
  const stem = new THREE.Vector3(0.013 * cos(phase), 0.09, 0.01 * sin(phase))
  const crown = new THREE.Vector3(0, 0.17, 0.01)
  const branches: Branch[] = [[
    { centre: root, radius: 0.061, glow: 0 },
    { centre: stem, radius: 0.035, glow: 0 },
    { centre: crown, radius: 0.026, glow: 0 },
  ]]
  const bridges: Branch[] = []
  const rows = low ? [3, 5, 8, 10, 13, 16, 18, 21] : [3, 5, 8, 11, 14, 17, 20, 22, 24, 26, 27]
  let prev = [branches[0]]
  for (let k = 0; k < rows.length; k++) {
    const t = (k + 1) / rows.length
    const size = (low ? 0.012 : 0.0095) + 0.018 * (1 - t) ** 3
    const nodes: Branch[] = []
    const ends = prev.map(path => path[path.length - 1])
    for (let j = 0; j < rows[k]; j++) {
      const parent = Math.floor((j + 0.5) / rows[k] * prev.length)
      const from = ends[parent]
      let path = prev[parent]
      if (path[path.length - 1] !== from) {
        path = [{ ...from, radius: size * 1.14 }]
        branches.push(path)
      }
      const rank = (j + 0.5 + (rand() - 0.5) * 0.62) / rows[k]
      const a = (rank - 0.5) * 2.92 + 0.065 * sin(phase + t * 6)
      const r = t + (rand() - 0.5) * 0.73 / rows.length
      const x = 0.61 * r * sin(a) + bend * r * r + 0.021 * sin(a * 6 + 13 * r + phase)
      const y = 0.17 + r * (0.23 + 0.71 * cos(a) + 0.08 * sin(8 * a + phase))
      const z = 0.01 + r * (0.095 * sin(4 * a + 1.8 * r + phase) + 0.016 * sin(18 * r + a) + 0.027 * (rand() - 0.5))
      const point = new THREE.Vector3(x, y, z)
      path.push({ centre: point, radius: size * (0.84 + 0.24 * rand()), glow: t * 0.59 })
      if (j && k > 0 && rand() < (k === rows.length - 1 ? 0.38 : 0.83)) {
        const other = nodes[j - 1]
        const left = other[other.length - 1].centre
        const w = size * (0.46 + rand() * 0.3)
        const link: Branch = [{ centre: point, radius: w, glow: t }]
        if (rand() < (low ? 0.37 : 0.54)) {
          const mid = point.clone().lerp(left, 0.38 + rand() * 0.24)
          mid.y += 0.059 * (rand() - 0.35)
          mid.z += 0.024 * (rand() - 0.5)
          link.push({ centre: mid, radius: w, glow: t })
        }
        link.push({ centre: left, radius: w, glow: t })
        bridges.push(link)
      }
      if (k === rows.length - 1 || (k > 2 && rand() < 0.14)) {
        for (const s of [-1, 1]) {
          if (s === 1 && rand() < 0.34) continue
          const offset = 0.026 + rand() * 0.068
          const yaw = a + s * (0.15 + rand() * 0.6)
          const tip = new THREE.Vector3(x + offset * sin(yaw), y + offset * cos(yaw), z + (rand() - 0.5) * 0.04)
          branches.push([{ centre: point, radius: size, glow: 0.86 }, { centre: tip, radius: 0, glow: 1 }])
        }
      }
      nodes.push(path)
    }
    prev = nodes
  }
  for (const path of branches) vein(path)
  for (const link of bridges) {
    if (index.length / 3 + 12 > (low ? 1300 : 2500)) break
    vein(link)
  }
}
