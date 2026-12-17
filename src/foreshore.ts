import * as THREE from 'three'

/** Ribbons of washed-up kelp. Several fronds share a holdfast and the same
 * sweep from the last wave. Dried tangles curl higher and spread further. */
export function kelpWrack(seed: number, size: number, dry: boolean, low: boolean) {
  const rand = (i: number) => {
    const v = Math.sin(seed * 15.7 + i * 77.31) * 43758.5453
    return v - Math.floor(v)
  }
  const n = (low ? 6 : 10) + Math.floor(rand(1) * 4)
  const steps = low ? 3 : 5
  const pos: number[] = [], uv: number[] = [], index: number[] = []
  const heading = rand(2) * Math.PI * 2
  for (let blade = 0; blade < n; blade++) {
    const random = (k: number) => rand(12 * (blade + 1) + k)
    const angle = heading + (blade % 3 ? 0 : Math.PI) + (random(0) - 0.5) * (dry ? 2.9 : 1.7)
    const c = Math.cos(angle), s = Math.sin(angle)
    const length = (0.25 + random(1) * 0.46) * size
    const width = (0.018 + random(2) * 0.038) * size
    const x = (random(3) - 0.5) * 0.3 * size, z = (random(4) - 0.5) * 0.32 * size
    const bend = (random(5) - 0.5) * 0.2 * size
    const arch = (0.03 + random(6) * 0.07) * (dry ? 1.15 : 0.74)
    const twist = random(7) * 6.28
    for (let j = 0; j <= steps; j++) {
      const t = j / steps, reach = length * t
      const curve = Math.sin(t * Math.PI)
      const sway = bend * Math.sin(t * 5)
      const rise = curve * arch * (1 + 0.38 * Math.cos(t * 9 + twist))
      const k = pos.length / 3
      for (const side of [-1, 1]) {
        const margin = width * side * (0.12 + 0.88 * curve)
        const cross = sway + margin
        pos.push(x + c * reach - s * cross, rise + margin * Math.cos(t * 7 + twist) * 0.54, z + s * reach + c * cross)
        uv.push(t, (side + 1) / 2)
      }
      if (j > 0) index.push(k - 2, k - 1, k, k, k - 1, k + 1)
    }
  }
  const mat = new THREE.BufferGeometry()
  mat.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  mat.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  mat.setIndex(index)
  return mat
}

/** Settle each end against the actual drawn sand, even across a triangle
 * boundary. Bake a little contact shade into the existing material batch. */
export function bedOnSand(
  geo: THREE.BufferGeometry, x: number, z: number,
  heightOnMesh: (x: number, z: number) => number, sink: number, shadeHeight: number,
) {
  const p = geo.getAttribute('position'), color = geo.getAttribute('color')
  for (let i = 0; i < p.count; i++) {
    const px = x + p.getX(i), pz = z + p.getZ(i)
    const lift = p.getY(i) - sink
    const occlusion = 0.43 + 0.57 * THREE.MathUtils.smoothstep(lift, 0, shadeHeight)
    color.setXYZ(i, color.getX(i) * occlusion, color.getY(i) * occlusion, color.getZ(i) * occlusion)
    p.setXYZ(i, px, heightOnMesh(px, pz) + lift, pz)
  }
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  return geo
}

/** Small features are much finer than the sun's shadow texels. Cache their
 * contact shade once in a single-channel patch of the existing terrain UVs.
 * The white border clamps to full light everywhere beyond the landing beach. */
export function coveOcclusion(cx: number, cz: number, span: number, low: boolean) {
  const n = low ? 512 : 1024
  const extent = 48
  const pixels = new Uint8Array(n * n).fill(255)
  function dab(x: number, z: number, radius: number, strength: number) {
    const u = ((x - cx) / extent + 0.5) * n - 0.5
    const v = ((cz - z) / extent + 0.5) * n - 0.5
    const r = Math.max(1.5, radius * n / extent)
    if (u < r + 1 || u > n - r - 2 || v < r + 1 || v > n - r - 2) return
    for (let j = Math.ceil(v - r); j <= v + r; j++) {
      for (let i = Math.ceil(u - r); i <= u + r; i++) {
        const w = Math.max(0, 1 - ((i - u) ** 2 + (j - v) ** 2) / (r * r))
        const k = j * n + i
        pixels[k] = Math.min(pixels[k], 255 * (1 - strength * w * w))
      }
    }
  }
  // Trace the outline of branches and strands. Pebbles and shells only
  // need one impression, which can be stamped when planting each piece.
  function trace(geo: THREE.BufferGeometry, radius: number, strength: number) {
    const p = geo.getAttribute('position')
    for (let i = 0; i < p.count; i += 3) dab(p.getX(i), p.getZ(i), radius, strength)
  }
  const map = new THREE.DataTexture(pixels, n, n, THREE.RedFormat)
  map.repeat.setScalar(2 * span / extent)
  map.offset.set(0.5 - (span + cx) / extent, 0.5 - (span - cz) / extent)
  map.generateMipmaps = true
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.needsUpdate = true
  return { map, dab, trace }
}
