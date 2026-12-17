import * as THREE from 'three'
import { DETAIL_LAYER } from '../quality'

/** Soft occlusion under the feet and folded knees, also on the small shadow map.
 * One dynamic batch follows the real ground triangles and the animated ankles. */
export function createContacts(scene: THREE.Group, roots: THREE.Group[], floor: (x: number, z: number) => number) {
  const feet = roots.map(root => [root.getObjectByName('ankleL')!, root.getObjectByName('ankleR')!])
  const geo = new THREE.BufferGeometry()
  const count = roots.length * 3
  const pos = new THREE.BufferAttribute(new Float32Array(count * 9 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const uv = new THREE.BufferAttribute(new Float32Array(count * 9 * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const index: number[] = []
  for (let i = 0; i < count; i++) {
    for (const j of [0, 1, 3, 4]) {
      const v = i * 9 + j
      index.push(v, v + 3, v + 1, v + 1, v + 3, v + 4)
    }
  }
  geo.setIndex(index)
  geo.setAttribute('position', pos)
  geo.setAttribute('spot', uv)
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `
      attribute vec3 spot;
      varying vec3 vSpot;
      void main(){
        vSpot = spot;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 vSpot;
      void main(){
        float a = max(0.,1. - dot(vSpot.xy, vSpot.xy));
        gl_FragColor = vec4(.026,.016,.013,a*a*vSpot.z);
      }`,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'Soft contact on the sand'
  mesh.frustumCulled = mesh.visible = false
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noCast = true
  scene.add(mesh)
  const ankle = new THREE.Vector3()
  let patches = 0
  function spot(x: number, z: number, rx: number, rz: number, alpha: number, c: number, s: number) {
    if (alpha <= .01) return
    for (let j = 0; j < 9; j++) {
      const u = j % 3 - 1, v = Math.floor(j / 3) - 1
      const px = x + u * rx * c + v * rz * s
      const pz = z - u * rx * s + v * rz * c
      const i = patches * 9 + j
      pos.setXYZ(i, px, floor(px, pz) + .011, pz)
      uv.setXYZ(i, u, v, alpha)
    }
    patches++
  }
  return function update(x: number, z: number) {
    patches = 0
    for (let i = 0; i < roots.length; i++) {
      const root = roots[i]
      if (!root.visible) continue
      const p = root.position
      const d = Math.hypot(p.x - x, p.z - z)
      if (d > 24 || Math.abs(p.y - floor(p.x, p.z)) > .3) continue
      const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y)
      const fade = THREE.MathUtils.smoothstep(24 - d, 0, 9)
      spot(p.x, p.z, .56, .52, .36 * fade, c, s)
      for (const foot of feet[i]) {
        foot.getWorldPosition(ankle)
        const weight = 1 - THREE.MathUtils.smoothstep(ankle.y - floor(ankle.x, ankle.z), .09, .26)
        spot(ankle.x - s * .065, ankle.z - c * .065, .145, .225, .62 * weight * fade, c, s)
      }
    }
    mesh.visible = patches > 0
    if (mesh.visible) {
      geo.setDrawRange(0, patches * 24)
      uv.needsUpdate = pos.needsUpdate = true
    }
  }
}
