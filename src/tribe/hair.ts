import * as THREE from 'three'
import { skyFill } from '../skyfill'
import { locks } from './hair-data'
import type { NpcId } from './types'

let mat: THREE.MeshStandardMaterial | undefined
function material() {
  if (mat) return mat
  // A single strip of light and dark fibres follows each lock. Mipmaps
  // blend it down to one tone before it can shimmer at a distance.
  const tones = [205, 168, 160, 226, 244, 204, 196, 182, 250, 215, 221, 181, 237, 251, 187, 228,
    244, 200, 192, 166, 184, 245, 198, 235, 196, 162, 241, 218, 231, 164, 196, 177]
  const map = new THREE.DataTexture(Uint8Array.from(tones.flatMap(v => [v, v, v, 255])), tones.length, 1)
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  mat = skyFill(new THREE.MeshStandardMaterial({
    map, vertexColors: true, roughness: 0.86, metalness: 0,
    emissive: new THREE.Color(0.66, 0.6, 0.55),
  }))
  mat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance *= diffuseColor.rgb * (0.82 + 0.36 * dot(normal, viewMatrix[1].xyz));
    `)
  }
  return mat
}

// The Blender lofts ride directly on the head bone. Every lock has eight
// vertices per ring. Phones skip alternate rings and use a simpler section.
// All three styles share one daylight-aware material and need no texture fetch.
export function createHair(id: NpcId, lowPower: boolean): THREE.Mesh {
  const bytes = Uint8Array.from(atob(locks[id]), c => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  const columns = lowPower ? [0, 1, 3, 4, 6] : [0, 1, 2, 3, 4, 5, 6, 7]
  const positions: number[] = [], colors: number[] = [], indices: number[] = [], uvs: number[] = []
  const tint = new THREE.Color()
  const n = columns.length
  for (let pos = 0; pos < bytes.length;) {
    const count = bytes[pos++]
    for (let r = 0; r < count; r += lowPower ? 2 : 1) {
      const row = positions.length / 3
      for (const col of columns) {
        const p = pos + (r * 8 + col) * 9
        for (let i = 0; i < 3; i++) positions.push(view.getInt16(p + i * 2, true) * 0.0001)
        tint.setRGB(bytes[p + 6] / 255, bytes[p + 7] / 255, bytes[p + 8] / 255, THREE.SRGBColorSpace)
        colors.push(tint.r, tint.g, tint.b)
        uvs.push(Math.min(col, 8 - col) / 4, 0.5)
      }
      if (r === 0) continue
      for (let i = 0; i < n; i++) {
        const a = row + i, b = row + (i + 1) % n
        indices.push(a - n, b - n, b, a - n, b, a)
      }
    }
    pos += count * 8 * 9
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, material())
  mesh.name = 'Hair:' + id
  return mesh
}
