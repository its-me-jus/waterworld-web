import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Island } from './island'

// Local X/Z offsets, heading about Y, width, height, lean, crown rotation.
// The open water on the left stays clear all the way to the wreck.
const grove = [
  [-221.0, 142.6, -2.42, 1, 1, 1, 0],
  [-223.35, 136.6, 2.91, .95, 1.58, .76, 1.96],
  [-207.6, 165.5, -.98, .83, 1.14, .63, 3.2],
]

/** A wind-shaped pair on the outer sand, and a third one behind the landing.
 * Keep the original procedural grove intact if the extra asset is unavailable.
 * The leaves and bark reuse the island's lit and depth shaders so the trade
 * winds, cloud shadows and light filtering through the crown match the grove.
 */
export async function addPalms(island: Island, lowPower: boolean) {
  const url = new URL('./assets/palms.glb', import.meta.url)
  try {
    const { scene } = await new GLTFLoader().loadAsync(url.href)
    const trees = grove.slice(0, lowPower ? 2 : 3).filter(([x, z]) =>
      island.shore.every(p => Math.hypot(p.x - island.centre.x - x, p.z - island.centre.z - z) > 3.5))
    if (!trees.length) return
    for (const crown of [false, true]) {
      const name = crown ? 'Cove_crown' : 'Cove_bark'
      const model = scene.getObjectByName(name) as THREE.Mesh
      const layer = island.group.getObjectByName(crown ? 'leaves' : 'trunks') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
      const parts = trees.map(([x, z, yaw, scale, height, lean, turn], k) => {
        const geo = model.geometry.clone()
        const p = geo.getAttribute('position')
        const tint = geo.getAttribute('color')
        const rgb = new Float32Array(p.count * 3)
        const wind = new Float32Array(p.count)
        const phase = new Float32Array(p.count)
        const palette = layer.material.color
        const tone = [1.05, .91, 1.03][k] * (crown ? 1 : 1.95)
        for (let i = 0; i < p.count; i++) {
          const t = THREE.MathUtils.clamp(p.getY(i) / 6.2, 0, 1)
          if (crown) {
            const dx = p.getX(i) - 3.75, dz = p.getZ(i)
            const reach = Math.hypot(dx, dz)
            p.setXYZ(i, 3.75 * lean + scale * (dx * Math.cos(turn) + dz * Math.sin(turn)),
              6.2 * height + (p.getY(i) - 6.2) * scale,
              scale * (dz * Math.cos(turn) - dx * Math.sin(turn)))
            wind[i] = 1 + .19 * reach
          } else {
            // Change the spine's bend, preserving the ring profiles.
            p.setX(i, p.getX(i) + (lean - 1) * 3.75 * (1 - (1 - t) ** 1.85))
            p.setY(i, p.getY(i) * height)
            wind[i] = t * t
          }
          phase[i] = k * .327
          // Bake the Blender colours relative to the island shader's base tint.
          rgb[i * 3] = tint.getX(i) * tone / palette.r
          rgb[i * 3 + 1] = tint.getY(i) * tone / palette.g
          rgb[i * 3 + 2] = tint.getZ(i) * tone / palette.b
        }
        geo.setAttribute('aWind', new THREE.BufferAttribute(wind, 1))
        geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1))
        geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3))
        geo.computeVertexNormals()
        const y = island.heightAt(island.centre.x + x, island.centre.z + z)
        return geo.rotateY(yaw).translate(x, y - .09, z)
      })
      const batch = mergeGeometries(parts)
      batch.computeBoundingSphere()
      batch.boundingSphere!.radius += 2
      const mesh = new THREE.Mesh(batch, layer.material)
      mesh.name = name
      mesh.customDepthMaterial = layer.customDepthMaterial
      mesh.castShadow = mesh.receiveShadow = true
      island.group.add(mesh)
    }
    for (const [x, z] of trees) island.shadePalm(x, z)
  } catch (error) {
    console.warn('[palms] keeping the procedural grove', error)
  }
}
