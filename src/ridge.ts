import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { Island } from './island'

/**
 * Index the rock triangles by their horizontal footprint, once, at load. A
 * height query is just a bounding check outside the summit, and only tests
 * the triangles that overlap one small cell up top. Interpolating their
 * actual vertices keeps a parachute landing on the drawn ledges.
 */
function makeRockFloor(geometry: THREE.BufferGeometry, origin: THREE.Vector3) {
  const position = geometry.getAttribute('position')
  const indices = geometry.getIndex()!
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  const size = 7
  const cols = Math.floor((max.x - min.x) / size) + 1
  const rows = Math.floor((max.z - min.z) / size) + 1
  const cells = Array.from({ length: cols * rows }, (): number[] => [])
  const col = (x: number) => Math.floor((x - min.x) / size)
  const row = (z: number) => Math.floor((z - min.z) / size)
  for (let t = 0; t < indices.count; t += 3) {
    const a = indices.getX(t), b = indices.getX(t + 1), c = indices.getX(t + 2)
    const ax = col(position.getX(a)), bx = col(position.getX(b)), cx = col(position.getX(c))
    const az = row(position.getZ(a)), bz = row(position.getZ(b)), cz = row(position.getZ(c))
    for (let i = Math.min(ax, bx, cx); i <= Math.max(ax, bx, cx); i++) {
      for (let j = Math.min(az, bz, cz); j <= Math.max(az, bz, cz); j++) {
        cells[j * cols + i].push(t)
      }
    }
  }
  return (worldX: number, worldZ: number) => {
    const x = worldX - origin.x, z = worldZ - origin.z
    if (x < min.x || x > max.x || z < min.z || z > max.z) return -Infinity
    let h = -Infinity
    for (const t of cells[row(z) * cols + col(x)]) {
      const a = indices.getX(t), b = indices.getX(t + 1), c = indices.getX(t + 2)
      const ax = position.getX(a), az = position.getZ(a)
      const bx = position.getX(b) - ax, bz = position.getZ(b) - az
      const cx = position.getX(c) - ax, cz = position.getZ(c) - az
      const det = bx * cz - bz * cx
      if (Math.abs(det) < 1e-7) continue
      const u = ((x - ax) * cz - (z - az) * cx) / det
      const v = ((z - az) * bx - (x - ax) * bz) / det
      if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue
      h = Math.max(h, position.getY(a) * (1 - u - v) + position.getY(b) * u + position.getY(c) * v)
    }
    return h + origin.y
  }
}

/**
 * Extend the island at construction time. The original procedural summit
 * remains intact even if loading the Blender mesh fails. Both meshes share
 * terrain lighting, rain, atmospheric perspective and close-range grain.
 */
export function addRidge(island: Island, lowPower: boolean) {
  const base = island.heightAt
  const resolve = island.resolve
  let rockFloor: ReturnType<typeof makeRockFloor> | undefined
  island.heightAt = (x, z) => Math.max(base(x, z), rockFloor?.(x, z) ?? -Infinity)
  island.resolve = (p) => {
    resolve(p)
    if (rockFloor) p.y = Math.max(p.y, rockFloor(p.x, p.z) + 1.45)
  }
  const url = new URL('./assets/ridge.glb', import.meta.url)
  return new GLTFLoader().loadAsync(url.href).then(({ scene }) => {
    const ridge = scene.getObjectByName('West_caldera') as THREE.Mesh | undefined
    const brush = scene.getObjectByName('Cliff_brush') as THREE.Mesh | undefined
    if (!ridge?.geometry?.index) throw new Error('No indexed summit mesh')
    // In the exported GLB both meshes are in island-local coordinates.
    const attach = (source: THREE.Mesh) => {
      const geo = source.geometry
      geo.setAttribute('aSandW', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count), 1))
      const mesh = new THREE.Mesh(geo, island.terrain.material)
      mesh.name = source.name
      mesh.userData.noCast = lowPower
      mesh.castShadow = !lowPower
      mesh.receiveShadow = true
      island.group.add(mesh)
    }
    rockFloor = makeRockFloor(ridge.geometry, island.centre)
    attach(ridge)
    if (!lowPower && brush) attach(brush)
  }).catch((err) => console.warn('[ridge] keeping procedural summit', err))
}
