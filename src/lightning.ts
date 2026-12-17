import * as THREE from 'three'
import { cumulusAtlas, cumulusLighting } from './cumulus'
import { DETAIL_LAYER } from './quality'

// Coordinates in the vertical plane through the point of impact. One unit is
// the distance from the sea to the cloud base.
type Point = { x: number; y: number }

/** Midpoint displacement, with shorter steps on the finer scales. */
function trace(a: Point, b: Point, steps: number, rand: () => number) {
  const points = [a]
  function split(p: Point, q: Point, level: number) {
    if (!level) {
      points.push(q)
      return
    }
    const drift = (rand() - 0.5) * (level > 4 ? 0.47 : 0.67)
    const along = 0.4 + rand() * 0.2
    const x = q.x - p.x, y = q.y - p.y
    const mid = { x: p.x + along * x - drift * y, y: p.y + along * y + drift * x }
    split(p, mid, level - 1)
    split(mid, q, level - 1)
  }
  split(a, b, steps)
  return points
}

// A single additive draw for the leader, tapered forks, diffuse scattering
// in the intervening rain and the flash inside the cloud. The same volume
// atlas as the sky breaks the large glow up into banks of lit vapour.
const vertexShader = /* glsl */ `
  attribute vec4 aGlow;
  varying vec4 vGlow;
  void main() {
    vGlow = aGlow;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`
const fragmentShader = /* glsl */ `
  uniform float uPower, uTile;
  varying vec4 vGlow;
  ${cumulusLighting}
  void main() {
    vec3 light = vec3(.32,.41,1.);
    float intensity = vGlow.z;
    if (vGlow.w < .5) {
      // The core is a fraction of the width of the glow. Reserve a soft
      // pixel for distant forks on a phone so they don't break into dots.
      float d = abs(vGlow.x);
      float edge = min(.55, .72 * fwidth(vGlow.x));
      float width = .086 * sqrt(intensity);
      float core = 1. - smoothstep(.0, width + edge, d);
      float aura = exp(-5. * d) * (1. - d);
      light = light * aura * 1.7 + vec3(.91,.95,1.) * core * 5.8;
      intensity *= mix(uPower, uPower * uPower, .8);
    } else {
      float r = dot(vGlow.xy, vGlow.xy);
      if (r > 1.) discard;
      float falloff = exp(-4.6 * r) * (1. - r);
      if (vGlow.w > 1.5) {
        vec2 uv = .5 + .34 * vGlow.xy;
        vec4 water = texture2D(uCumulus, cloudUV(uv, uTile));
        falloff *= .48 + .29 * water.a + .46 * water.g;
      }
      light = mix(light, vec3(.77,.76,1.), .64 * falloff);
      intensity *= falloff * uPower;
    }
    gl_FragColor = vec4(light * intensity, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

export function createLightning(scene: THREE.Scene, low: boolean) {
  // Preallocate the maximum number of paired vertices and share the same
  // index buffer between strikes. New paths only upload on the first frame.
  const depth = low ? 6 : 7
  const count = low ? 6 : 9
  // Leader, each fork with one side branch, then five quads of diffuse light.
  const pairs = (1 << depth) + 1 + count * ((1 << (depth - 2)) + 1 + 9) + 10
  const pos = new THREE.BufferAttribute(new Float32Array(pairs * 6), 3).setUsage(THREE.DynamicDrawUsage)
  const glow = new THREE.BufferAttribute(new Float32Array(pairs * 8), 4).setUsage(THREE.DynamicDrawUsage)
  const faces = new THREE.BufferAttribute(new Uint16Array(pairs * 6), 1).setUsage(THREE.DynamicDrawUsage)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', pos)
  geometry.setAttribute('aGlow', glow)
  geometry.setIndex(faces)
  geometry.setDrawRange(0, 0)
  const uniforms = { uPower: { value: 0 }, uTile: { value: 0 }, uCumulus: { value: cumulusAtlas() } }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, forceSinglePass: true,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Lightning'
  mesh.userData.noShadow = true
  mesh.layers.set(DETAIL_LAYER)
  mesh.renderOrder = -4
  mesh.visible = false
  mesh.frustumCulled = false
  scene.add(mesh)

  let cursor = 0, index = 0
  function join() {
    const i = cursor - 4
    faces.setXYZ(index, i, i + 1, i + 2)
    faces.setXYZ(index + 3, i + 1, i + 3, i + 2)
    index += 6
  }
  function halo(p: Point, width: number, height: number, energy: number, cloud = false) {
    for (const y of [-1, 1]) for (const x of [-1, 1]) {
      pos.setXYZ(cursor, p.x + x * width, p.y + y * height, 0)
      glow.setXYZW(cursor++, x, y, energy, cloud ? 2 : 1)
    }
    join()
  }
  function ribbon(points: Point[], energy: number, leader = false) {
    const last = points.length - 1
    for (let i = 0; i <= last; i++) {
      const p = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(i + 1, last)]
      const dx = b.x - a.x, dy = b.y - a.y
      const t = i / last
      const gain = leader ? 1 - .25 * t : energy * (1 - t) ** .84
      const scale = (.009 + .023 * gain) / Math.max(.0001, Math.hypot(dx, dy))
      for (const side of [-1, 1]) {
        pos.setXYZ(cursor, p.x - side * dy * scale, Math.max(0, p.y + side * dx * scale), 0)
        glow.setXYZW(cursor++, side, 0, gain, 0)
      }
      if (i) join()
    }
  }

  let previous = Number.NaN
  function update(camera: THREE.Camera, strikeId: number, direction: THREE.Vector3, distance: number, power: number) {
    mesh.visible = power > 0
    if (!mesh.visible) return
    uniforms.uPower.value = power
    if (previous === strikeId) return
    previous = strikeId
    let seed = Math.imul(strikeId + 91, 0x9e3779b1)
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    cursor = index = 0
    const foot = { x: 0, y: 0 }, top = { x: (rand() - .5) * .41, y: 1 }
    const leader = trace(top, foot, depth, rand)
    ribbon(leader, 1, true)
    for (let i = 0; i < count; i++) {
      const start = leader[Math.floor((.07 + .70 * (i + rand()) / count) * (leader.length - 1))]
      const side = (i % 2 === 0 ? -1 : 1)
      const reach = (i < 4 ? .20 : .075) + .18 * rand()
      const end = { x: start.x + side * reach, y: start.y * (1 - .65 * rand()) - .035 }
      const fork = trace(start, end, depth - 2, rand)
      ribbon(fork, .27 + .3 * rand())
      const bud = fork[Math.floor((.2 + rand() * .47) * (fork.length - 1))]
      ribbon(trace(bud, { x: bud.x + side * .1, y: bud.y - .16 * rand() }, 3, rand), .2)
    }
    halo(top, 1.48, .76, .79, true)
    halo(top, .37, .31, .95)
    halo(leader[leader.length >> 1], .39, .94, .23)
    halo(foot, .46, .12, .81)
    halo(foot, .074, .12, 2.4)
    uniforms.uTile.value = Math.floor(rand() * 8)
    geometry.setDrawRange(0, index)
    pos.needsUpdate = glow.needsUpdate = faces.needsUpdate = true
    // The channel is fixed in world space even if the head turns while it fades.
    mesh.position.copy(camera.position).addScaledVector(direction, distance)
    mesh.position.y = 0
    mesh.rotation.y = Math.atan2(-direction.x, -direction.z)
    mesh.scale.setScalar(distance * (.38 + .12 * rand()))
  }
  return { update }
}
