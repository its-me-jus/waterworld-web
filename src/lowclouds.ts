import * as THREE from 'three'
import { cumulusAtlas, cumulusLighting } from './cumulus'

/**
 * Below the high deck, small heaps of water vapour drift past the parachute.
 * Each is a whole bank from a baked volume. Its vertical stays in the world
 * when the player banks, and its lighting responds to the moving sun.
 */
const vertex = /* glsl */ `
attribute vec4 aBank; // centre, width
attribute vec3 aShape; // tile, signed height ratio (negative flips X), opacity
uniform float uTime;
uniform float uFade;
uniform vec3 uSunDir;
uniform vec3 uIslandCentre;
varying vec2 vUv;
varying vec4 vLight;
varying float vTile;

void main() {
  // A negative opacity tags condensation that forms on the windward
  // shoulder. It curls around the rock instead of travelling out to sea.
  bool slope = aShape.z < 0.0;
  float curl = uTime * 0.047 + aShape.x;
  vec3 drift = slope ? vec3(sin(curl) * 11.0, cos(curl * 1.3) * 4.0, sin(curl) * 19.0)
                     : vec3(0.9, 0.0, 0.6) * uTime;
  vec3 centre = aBank.xyz + drift;
  vec3 offset = centre - cameraPosition;
  float dist = length(offset);
  vec3 look = offset / max(dist, 0.01);
  vec3 right = normalize(vec3(-look.z, 0.0, look.x) + vec3(0.00001, 0.0, 0.0));
  vec3 up = cross(right, look);
  vec3 world = centre + (right * position.x + up * position.y * abs(aShape.y)) * aBank.w;
  vUv = vec2(position.x * sign(aShape.y), position.y) + 0.5;
  vTile = aShape.x;

  // Clear the landing sight line before the bank can cover a peak. Disappear
  // gradually as we fly underneath it or come within a few cloud widths.
  vec3 sight = uIslandCentre - cameraPosition;
  float along = clamp(dot(offset, sight) / max(dot(sight, sight), 1.0), 0.0, 1.0);
  float gap = length(offset - sight * along) - aBank.w * 0.37;
  float window = smoothstep(85.0, 220.0, gap);
  float bearing = dot(normalize(sight.xz + vec2(0.0001)), normalize(offset.xz + vec2(0.0001)));
  window *= 1.0 - smoothstep(0.915, 0.965, bearing);
  if (slope) window = 0.79 + 0.21 * cos(curl * 2.7);
  float fade = smoothstep(0.78, 1.85, dist / aBank.w) * (1.0 - smoothstep(0.5, 0.9, abs(look.y)));
  vLight = vec4(dot(uSunDir, right) * sign(aShape.y), dot(uSunDir, look),
                fade * window * abs(aShape.z) * uFade, smoothstep(430.0, 1810.0, dist));
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`

const fragment = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uShade;
varying vec2 vUv;
varying vec4 vLight;
varying float vTile;

${cumulusLighting}

void main() {
  vec4 water = texture2D(uCumulus, cloudUV(vUv, floor(vTile + 0.5)));
  float base = smoothstep(0.10, 0.28, vUv.y);
  float opacity = vLight.z * water.a * (0.36 + 0.64 * base);
  if (opacity < 0.005) discard;
  vec3 col = shadeCumulus(water, vUv.y, vLight.x, vLight.y, uSunDir, uShade, uSunColor);
  float air = vLight.w;
  col = mix(col, uShade + uSunColor * 0.27, 0.52 * air);
  gl_FragColor = vec4(col, opacity * (1.0 - air * 0.78));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createLowClouds(scene: THREE.Scene, centre: THREE.Vector3, low: boolean) {
  const count = low ? 23 : 37
  const base = new THREE.PlaneGeometry(1, 1)
  const geo = new THREE.InstancedBufferGeometry()
  geo.index = base.index
  geo.setAttribute('position', base.getAttribute('position'))
  const banks = new Float32Array(count * 4)
  const shapes = new Float32Array(count * 3)
  let s = 37
  const rand = () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
  for (let i = 0; i < count - 5; i++) {
    const a = rand() * Math.PI * 2
    const d = 550 + rand() * 1400
    const x = Math.cos(a) * d
    const z = Math.sin(a) * d
    const width = 110 + rand() * 230
    banks.set([centre.x + x, 195 + rand() * 245, centre.z + z, width], i * 4)
    shapes.set([i % 8, (rand() < 0.5 ? -1 : 1) * (0.29 + rand() * 0.2), 0.70], i * 3)
  }

  // Two low banks, then three narrow veils caught between the ridges.
  // Leave a long break in the trade clouds
  // directly over the cove so the terrain reads through the whole descent.
  banks.set([
    centre.x - 491, 293, centre.z - 5, 182,
    centre.x - 114, 306, centre.z + 450, 231,
    centre.x - 63, 144, centre.z - 55, 148,
    centre.x + 7, 170, centre.z + 69, 157,
    centre.x - 36, 131, centre.z + 31, 120,
  ], (count - 5) * 4)
  shapes.set([2, 0.46, 0.98, 0, -0.39, 0.97,
    3, .29, -.16, 7, -.32, -.21, 1, .28, -.11], (count - 5) * 3)
  geo.setAttribute('aBank', new THREE.InstancedBufferAttribute(banks, 4))
  geo.setAttribute('aShape', new THREE.InstancedBufferAttribute(shapes, 3))
  geo.instanceCount = count

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uShade: { value: new THREE.Color(0.55, 0.62, 0.7) },
      uFade: { value: 0 },
      uIslandCentre: { value: new THREE.Vector3(centre.x, 35, centre.z) },
      uCumulus: { value: cumulusAtlas() },
    },
    vertexShader: vertex,
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    fog: false,
  })
  const mesh = new THREE.Mesh(geo, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 6
  mesh.visible = false
  scene.add(mesh)

  function update(time: number, camera: THREE.Camera, sunDir: THREE.Vector3, tint: THREE.Color, shadow: THREE.Color, daylight: number) {
    const fade = THREE.MathUtils.smoothstep(camera.position.y, 60, 150)
    mesh.visible = fade > 0.01
    if (!mesh.visible) return
    material.uniforms.uTime.value = time
    material.uniforms.uFade.value = fade
    material.uniforms.uSunDir.value.copy(sunDir)
    const lift = 1 + 1.18 * THREE.MathUtils.smoothstep(daylight, 0.45, 0.9)
    material.uniforms.uSunColor.value.copy(tint).multiplyScalar(lift)
    material.uniforms.uShade.value.copy(shadow).multiplyScalar(lift * 0.76)
  }

  return { mesh, update }
}
