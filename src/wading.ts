import * as THREE from 'three'
import { plantedFoot } from './foley.ts'
import type { PlayerFrame, PlayerState } from './player'
import { DETAIL_LAYER } from './quality.ts'
import { sampleOcean } from './waves.ts'

/** A short trail of planted feet in world space. The ocean carries the ripples
 * and sediment. Only the spray leaves the surface, in one instanced draw. */
export function createWading(
  scene: THREE.Scene, ocean: THREE.ShaderMaterial,
  sandHeightAt: (x: number, z: number) => number, lowPower: boolean,
) {
  const count = ocean.uniforms.uStepCount
  const hits: THREE.Vector4[] = ocean.uniforms.uSteps.value
  const dirs: THREE.Vector4[] = ocean.uniforms.uStepDir.value
  const drops = lowPower ? 18 : 32
  // A cool shaded side and a bright glint give each bead some volume.
  const bead = new THREE.IcosahedronGeometry(1, 1)
  const normal = bead.getAttribute('normal')
  const colors = new THREE.BufferAttribute(new Float32Array(normal.count * 3), 3)
  for (let i = 0; i < normal.count; i++) {
    const glint = THREE.MathUtils.smoothstep(normal.getX(i) - 0.6 * normal.getZ(i), -0.7, 0.6)
    colors.setXYZ(i, 0.04 + 1.84 * glint, 0.26 + 1.61 * glint, 0.3 + 1.59 * glint)
  }
  bead.setAttribute('color', colors)
  const spray = new THREE.InstancedMesh(
    bead,
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82, depthWrite: false }),
    drops,
  )
  spray.name = 'Wading spray'
  spray.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  spray.layers.set(DETAIL_LAYER)
  spray.visible = false
  spray.frustumCulled = false
  spray.renderOrder = 2
  scene.add(spray)
  const motion = new THREE.Object3D()
  const velocity = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0)
  const launch = Array.from({ length: drops }, () => new THREE.Vector4())
  let waterY = 0, seed = 3704
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }

  function plant(player: PlayerState, view: PlayerFrame, t: number, side: number, dx: number, dz: number) {
    // In deeper water it is the upper leg, nearer the body, breaking the surface.
    const lead = 0.33 - 0.19 * THREE.MathUtils.smoothstep(view.surfaceY - view.groundY, 0.7, 1.4)
    const x = player.x + dx * lead + Math.cos(player.yaw) * side * 0.115
    const z = player.z + dz * lead - Math.sin(player.yaw) * side * 0.115
    const floor = sandHeightAt(x, z)
    if (!Number.isFinite(floor) || Math.abs(floor - view.groundY) > 0.17) return
    const wave = sampleOcean(x, z, t).y
    const depth = wave - floor
    if (depth <= 0.045 || depth > 1.5) return

    count.value = Math.min(hits.length, count.value + 1)
    for (let i = count.value - 1; i > 0; i--) {
      hits[i].copy(hits[i - 1])
      dirs[i].copy(dirs[i - 1])
    }
    const energy = THREE.MathUtils.clamp(view.speed / 2.25, 0.32, 1)
      * (0.48 + 0.52 * THREE.MathUtils.smoothstep(depth, 0.045, 0.23))
      * (1 - 0.25 * THREE.MathUtils.smoothstep(depth, 0.7, 1.5))
    hits[0].set(x, z, 0, energy)
    dirs[0].set(dx, dz, side, depth)

    // The toe flicks two short fans outward, biased toward the outside foot.
    waterY = wave
    for (let i = 0; i < drops; i++) {
      const forward = (1.55 + random() * 2.15) * (0.45 + 0.55 * energy)
      const outward = (0.24 + 1.52 * random()) * (i % 3 ? side : -side)
      launch[i].set(dx * forward - dz * outward,
        (0.57 + random() * 1.46) * Math.sqrt(energy), dz * forward + dx * outward,
        (0.003 + 0.010 * random() ** 2) * Math.sqrt(energy))
    }
  }

  function drawSpray() {
    const p = hits[0]
    const age = p.z
    spray.count = 0
    if (count.value === 0 || age > 0.43) return
    for (let i = 0; i < drops; i++) {
      const v = launch[i]
      const t = age - 0.002 * i
      const height = (v.y - 4.905 * t) * t
      if (t <= 0 || height <= 0) continue
      const radius = v.w * THREE.MathUtils.smoothstep(height, 0, 0.034)
      velocity.set(v.x, v.y - 9.81 * t, v.z).normalize()
      motion.position.set(p.x + t * v.x, waterY + height, p.y + t * v.z)
      motion.quaternion.setFromUnitVectors(up, velocity)
      motion.scale.set(radius, radius * (1.15 + 1.6 * Math.abs(velocity.y)), radius)
      motion.updateMatrix()
      spray.setMatrixAt(spray.count++, motion.matrix)
    }
    if (spray.count) {
      spray.material.color.setRGB(0.82, 0.97, 1.0).multiplyScalar(0.042 + ocean.uniforms.uDaylight.value)
      spray.instanceMatrix.needsUpdate = true
    }
  }

  let lastX = NaN, lastZ = NaN, phase = 0, progress = 0, grounded = false
  function update(dt: number, t: number, player: PlayerState, view: PlayerFrame, allowSteps: boolean) {
    const dx = player.x - lastX, dz = player.z - lastZ
    const travel = Math.hypot(dx, dz)
    const onFoot = allowSteps && view.walking && !view.underwater && player.fallFrom === null
    if (!allowSteps || travel >= 0.65) count.value = 0
    for (let i = count.value - 1; i >= 0; i--) {
      hits[i].z += dt
      if (hits[i].z >= 1.55) count.value--
    }
    // Match the stride used by footprints and foley, but require real travel.
    if (grounded && onFoot && travel < 0.65 && view.moving > 0.15 && view.speed > 0.3) {
      progress += travel
      const side = plantedFoot(phase, view.stroke)
      if (side) {
        if (progress > 0.22 && travel > 0.0001 && view.surfaceY - view.groundY > 0.045) {
          plant(player, view, t, side, dx / travel, dz / travel)
        }
        progress = 0
      }
    } else progress = 0
    grounded = onFoot
    phase = view.stroke
    lastX = player.x
    lastZ = player.z
    drawSpray()
    spray.visible = spray.count > 0 && !view.underwater
  }

  return { update }
}
