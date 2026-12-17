import * as THREE from 'three'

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

/** The red channel resolves shells on the landing beach. The green channel
 * covers trunks and boulders around the entire coast in the same texture.
 * A white border keeps the shade from streaking past either map's edge. */
export function coveOcclusion(cx: number, cz: number, span: number, low: boolean) {
  const n = low ? 512 : 1024
  const extent = 48
  const coast = 660
  const pixels = new Uint8Array(2 * n * n).fill(255)
  function dab(x: number, z: number, radius: number, strength: number, wide = false) {
    const width = wide ? coast : extent
    const u = ((wide ? x : x - cx) / width + 0.5) * n - 0.5
    const v = ((wide ? -z : cz - z) / width + 0.5) * n - 0.5
    const r = Math.max(1.5, radius * n / width)
    if (u < r + 1 || u > n - r - 2 || v < r + 1 || v > n - r - 2) return
    for (let j = Math.ceil(v - r); j <= v + r; j++) {
      for (let i = Math.ceil(u - r); i <= u + r; i++) {
        const w = Math.max(0, 1 - ((i - u) ** 2 + (j - v) ** 2) / (r * r))
        const k = 2 * (j * n + i) + (wide ? 1 : 0)
        pixels[k] = Math.min(pixels[k], 255 * (1 - strength * w * w))
      }
    }
  }
  // Trace the outline of driftwood. Pebbles and shells only
  // need one impression, which can be stamped when planting each piece.
  function trace(geo: THREE.BufferGeometry, radius: number, strength: number) {
    const p = geo.getAttribute('position')
    for (let i = 0; i < p.count; i += 3) dab(p.getX(i), p.getZ(i), radius, strength)
  }
  const map = new THREE.DataTexture(pixels, n, n, THREE.RGFormat)
  map.repeat.setScalar(2 * span / extent)
  map.offset.set(0.5 - (span + cx) / extent, 0.5 - (span - cz) / extent)
  map.generateMipmaps = true
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.needsUpdate = true
  const coastUV = new THREE.Vector3(0.5 + (cx - extent / 2) / coast, 0.5 - (cz + extent / 2) / coast, extent / coast)
  function shadePalm(x: number, z: number) {
    dab(x, z, 1.3, 0.86)
    dab(x, z, 1.65, 0.53, true)
    map.needsUpdate = true
  }
  return { map, dab, trace, coastUV, shadePalm }
}
