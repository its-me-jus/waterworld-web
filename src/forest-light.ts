import * as THREE from 'three'
import { DETAIL_LAYER } from './quality'

/** Haze caught in openings between crowns. Each ribbon follows the sun, so its
 * pool of light travels across the floor while the opening stays put. */
export function createForestLight(group: THREE.Group, gaps: THREE.Vector4[]) {
  const positions: number[] = [], corners: number[] = [], indices: number[] = []
  for (const gap of gaps) {
    const i = positions.length / 3
    for (const end of [0, 1]) for (const side of [-1, 1]) {
      positions.push(gap.x, gap.y, gap.z)
      corners.push(side, end, gap.w)
    }
    indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 3))
  geometry.setIndex(indices)
  const uniforms = {
    sun: { value: new THREE.Vector3() },
    tint: { value: new THREE.Color() },
    clock: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      attribute vec3 corner;
      uniform vec3 sun;
      varying vec4 beam;
      void main() {
        vec3 gap = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 eye = gap - cameraPosition;
        float range = length(eye);
        if (range > 41.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 right = cross(eye, sun);
        float offset = length(right);
        right /= max(0.001, offset);
        float width = corner.z * mix(1.3, 0.65, corner.y);
        vec3 world = gap + right * corner.x * width + sun * mix(-23.0, 3.0, corner.y);
        float facing = max(0.0, dot(eye, sun) / max(0.01, range));
        float strength = (0.46 + facing * facing) * (1.0 - smoothstep(21.0, 41.0, range));
        // Disappear gradually when walking through the shaft or looking along it.
        strength *= smoothstep(0.3, 1.6, offset);
        beam = vec4(corner.xy, position.x * 0.47 + position.z * 0.36, strength);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 tint;
      uniform float clock;
      varying vec4 beam;
      void main() {
        float x = beam.x;
        float along = smoothstep(0.0, 0.48, beam.y) * (1.0 - smoothstep(0.64, 1.0, beam.y));
        float leaf = beam.z + 0.26 * sin(clock * 0.68 + beam.z);
        float streak = 0.53 + 0.24 * sin(14.0 * x + leaf) + 0.13 * sin(31.0 * x - leaf);
        float fringe = 1.0 - smoothstep(0.0, 1.0, abs(x));
        float haze = fringe * (0.28 + fringe * streak);
        gl_FragColor = vec4(tint, haze * along * beam.w);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Sun through the canopy'
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noShadow = true
  mesh.visible = false
  group.add(mesh)

  return {
    setSun(time: number, direction: THREE.Vector3, light: THREE.Color, cloudShadow: number) {
      uniforms.sun.value.copy(direction)
      uniforms.clock.value = time
      const strength = THREE.MathUtils.smoothstep(direction.y, 0.12, 0.35) *
        THREE.MathUtils.smoothstep(cloudShadow, 0.11, 0.49)
      uniforms.tint.value.setRGB(0.19, 0.16, 0.105).multiply(light).multiplyScalar(strength)
    },
    update(nearby: boolean) {
      mesh.visible = nearby && uniforms.tint.value.r > 0.001
    },
  }
}
