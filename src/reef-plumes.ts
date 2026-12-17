import * as THREE from 'three'
import { DETAIL_LAYER } from './quality'

type Perch = { x: number; y: number; z: number }
const TAU = 2 * Math.PI
const { sin, cos } = Math

/** Paired feeding spirals sharing a single little limestone tube. */
function plumeGeometry(low: boolean) {
  const xyz: number[] = [], warm: number[] = [], cool: number[] = [], indices: number[] = []
  const vertex = (x: number, y: number, z: number, amber: THREE.Color, blue = amber, light = 1) => {
    xyz.push(x, y, z)
    warm.push(amber.r * light, amber.g * light, amber.b * light)
    cool.push(blue.r * light, blue.g * light, blue.b * light)
    return xyz.length / 3 - 1
  }
  const ring = (x: number, y: number, r: number, sides: number, join: boolean, tint: THREE.Color, dye = tint) => {
    const first = xyz.length / 3
    for (let j = 0; j < sides; j++) {
      const a = TAU * j / sides
      const i = vertex(x + r * cos(a), y, r * sin(a), tint, dye)
      const next = first + (j + 1) % sides
      if (join) indices.push(i - sides, i, next, i - sides, next, next - sides)
    }
  }
  // Keep the lip and a dark hollow visible when the crowns dart inside.
  const sides = low ? 8 : 12
  ring(0, -.055, .044, sides, false, new THREE.Color('#2d2a29'))
  ring(0, .026, .032, sides, true, new THREE.Color('#846249'))
  ring(0, .035, .035, sides, true, new THREE.Color('#cea277'))
  ring(0, .035, .028, sides, true, new THREE.Color('#a87850'))
  ring(0, .026, .0001, sides, true, new THREE.Color('#291923'))

  const gold = new THREE.Color('#ffb419'), azure = new THREE.Color('#269bff')
  const amber = new THREE.Color('#d94307'), cobalt = new THREE.Color('#2433cc')
  const honey = new THREE.Color('#fff582'), ice = new THREE.Color('#91ffff')
  const count = low ? 68 : 102
  for (const sign of [-1, 1]) {
    const height = sign < 0 ? .212 : .232
    const axis = (t: number) => sign * (.014 + .052 * t + .013 * sin(Math.PI * t))
    for (let j = 0; j <= 3; j++) {
      ring(axis(j / 3), .036 + height * j / 3, .009 - .0027 * j, 5, j !== 0, amber, cobalt)
    }
    // A continuous helix with saw-toothed fringes. The two crowns twist
    // in opposite directions and rise to slightly different heights.
    let prev = 0
    for (let j = 0; j <= count; j++) {
      const t = j / count
      const a = sign * TAU * (5.4 * t + .09)
      const radius = .071 * (1 - t ** 1.75) ** .68 * (.85 + .15 * sin(t * Math.PI)) + .004
      const h = .055 + (height - .019) * t
      const x = axis(t)
      const shade = .74 + .24 * t + .08 * sin(5 * a)
      const inner = vertex(x, h - .019, 0, amber, cobalt, shade)
      const edge = radius * .73
      vertex(x + edge * cos(a), h + .003 * cos(j * 4), edge * sin(a), gold, azure, shade)
      if (j > 0) {
        const tipA = a - sign * .23
        const tipR = radius * (1 + .07 * sin(2.4 * j))
        const tip = vertex(x + tipR * cos(tipA), h + .015, tipR * sin(tipA), honey, ice)
        indices.push(prev, prev + 1, inner, inner, prev + 1, inner + 1, prev + 1, tip, inner + 1)
      }
      prev = inner
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(warm, 3))
  geo.setAttribute('bluePlume', new THREE.Float32BufferAttribute(cool, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

export function createReefPlumes(parent: THREE.Group, perches: readonly Perch[], lowPower: boolean) {
  const geo = plumeGeometry(lowPower)
  const state = new THREE.InstancedBufferAttribute(new Float32Array(perches.length * 3), 3)
  state.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('plumeState', state)
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .79, side: THREE.DoubleSide, emissive: 0xffffff,
  })
  const clock = { value: 0 }
  material.onBeforeCompile = shader => {
    shader.uniforms.plumeTime = clock
    shader.vertexShader = `
      uniform float plumeTime;
      attribute vec3 bluePlume;
      attribute vec3 plumeState;
    ` + shader.vertexShader.replace('#include <color_vertex>', `
      #include <color_vertex>
      vColor.rgb = mix(vColor.rgb, bluePlume, plumeState.y);
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      if (position.y > 0.0355) {
        // The stalk comes up first, then its fringes fan out. At zero the
        // whole crown sits beneath the lip of the tube.
        float open = plumeState.x;
        float reach = smoothstep(0.0, 0.85, open);
        float spread = smoothstep(0.22, 1.0, open);
        float h = (position.y - 0.035) * reach;
        transformed.xz *= mix(0.09, 1.0, spread);
        transformed.y = 0.018 + 0.017 * reach + h;
        transformed.x += 0.24 * h * h * sin(plumeTime * 1.6 + plumeState.z - h * 4.0);
      }
    `)
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance *= diffuseColor.rgb;
    `)
  }
  material.customProgramCacheKey = () => 'reef-plumes'
  const mesh = new THREE.InstancedMesh(geo, material, perches.length)
  mesh.name = 'Christmas tree worms'
  mesh.layers.set(DETAIL_LAYER)
  mesh.userData.noCast = true
  const transform = new THREE.Object3D()
  const emerge = new Float32Array(perches.length)
  perches.forEach((p, i) => {
    const phase = i * 2.4
    transform.position.set(p.x, p.y, p.z)
    transform.rotation.set(.12 * sin(phase), phase, .12 * cos(phase))
    transform.scale.setScalar(.9 + .12 * cos(phase))
    transform.updateMatrix()
    mesh.setMatrixAt(i, transform.matrix)
    state.setXYZ(i, 1, i % 2, phase)
  })
  parent.add(mesh)

  function update(dt: number, time: number, camera: THREE.Camera, biolum: number) {
    clock.value = time
    material.emissiveIntensity = .08 + .37 * biolum
    let nearby = false, changed = false
    for (let i = 0; i < perches.length; i++) {
      const p = perches[i], eye = camera.position
      const d2 = (p.x - eye.x) ** 2 + (p.y + .14 - eye.y) ** 2 + (p.z - eye.z) ** 2
      if (d2 < 28 * 28) nearby = true
      const open = state.getX(i)
      const shy = 1.76 + (i % 4) * .07
      if (d2 < shy * shy || (open < 1 && d2 < 2.25 ** 2)) emerge[i] = time + 1.1 + .19 * (i % 5)
      const next = time < emerge[i] ? Math.max(0, open - dt * 8) : Math.min(1, open + dt * .64)
      if (open !== next) {
        state.setX(i, next)
        changed = true
      }
    }
    mesh.visible = nearby
    if (changed) state.needsUpdate = true
  }
  return { update }
}
