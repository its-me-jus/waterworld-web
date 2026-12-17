import * as THREE from 'three'
import { DETAIL_LAYER } from './quality'

/**
 * Windblown drops passing through the space around the player. The ocean
 * shader already draws their rings. Wrap a world-space volume at the edges
 * of the view so a turn of the head doesn't tow the shower along with it.
 */
export function createRain(scene: THREE.Scene, low: boolean) {
  const count = low ? 2100 : 3600
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0,
  ], 3))
  geo.setIndex([0, 1, 2, 2, 1, 3])
  let seed = 5429
  const seeds = Float32Array.from({ length: count * 4 }, () => (seed = seed * 16807 % 2147483647) / 2147483647)
  geo.setAttribute('drop', new THREE.InstancedBufferAttribute(seeds, 4))
  const uniforms = {
    uHearth: { value: new THREE.Vector3(0, -10000, 0) },
    uTime: { value: 0 }, uWind: { value: new THREE.Vector2() },
    uRain: { value: 0 }, uLight: { value: 0 }, uPixel: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      attribute vec4 drop;
      uniform float uTime, uRain, uPixel;
      uniform vec2 uWind;
      uniform vec3 uHearth;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float speed = 7.2 + drop.w * 3.9;
        vec3 offset = vec3(uWind.x, -speed * uTime, uWind.y);
        vec3 rel = mod(16. * drop.xyz + offset - cameraPosition, 16.) - 8.;
        float d = length(rel);
        float fade = smoothstep(.68, 2.2, d) * (1. - smoothstep(5.1, 8., d));
        // Clip droplets under the thatch while leaving rain visible beyond
        // the open sides and through the smoke opening.
        vec3 toDrop = cameraPosition + rel - uHearth;
        float r = length(toDrop.xz);
        if (r > .54 && r < 4.08 && toDrop.y < 5.02 - .565 * r + dot(toDrop.xz, vec2(.19,.025))) fade = 0.;
        vec3 eye = mat3(viewMatrix) * rel;
        vec3 fall = mat3(viewMatrix) * vec3(3.6, -speed, 2.56);
        vec2 tangent = vec2(-fall.y, fall.x);
        tangent /= max(.1, length(tangent));
        float width = clamp(-eye.z * uPixel, .0025, .025);
        eye += fall * position.y * (.006 + drop.w * .006);
        eye.xy += tangent * width * position.x;
        gl_Position = projectionMatrix * vec4(eye, 1.);
        vUv = position.xy;
        vAlpha = fade * (.15 + .30 * drop.w) * uRain;
      }`,
    fragmentShader: `
      uniform float uLight;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float trail = (1. - abs(vUv.x)) * (1. - vUv.y * vUv.y) * (.8 + .2 * vUv.y);
        gl_FragColor = vec4(vec3(.61, .79, 1.) * uLight, vAlpha * trail);
      }`,
  })
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'Windblown rain'
  mesh.renderOrder = 8
  mesh.frustumCulled = mesh.visible = false
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noCast = true
  scene.add(mesh)
  function update(time: number, amount: number, daylight: number, flash: number, height: number) {
    mesh.visible = amount > .01
    if (!mesh.visible) return
    geo.instanceCount = Math.ceil(count * amount)
    uniforms.uTime.value = time
    uniforms.uWind.value.set(3.6 * time + .5 * Math.sin(time * .77), 2.56 * time + .31 * Math.sin(time * 1.23))
    uniforms.uPixel.value = 1.45 / Math.max(300, height)
    uniforms.uRain.value = Math.sqrt(amount)
    uniforms.uLight.value = .20 + daylight * .78 + flash * 1.9
  }
  return { update, setHearth: (p: THREE.Vector3) => uniforms.uHearth.value.copy(p) }
}
