import * as THREE from 'three'
import { DETAIL_LAYER } from './quality'
import { reefFish } from './reef-fish'
import { oceanState, sampleOcean } from './waves'

const TAU = Math.PI * 2
const { lerp, damp, smoothstep, clamp } = THREE.MathUtils

/** Resident shoals in the landing cove. They belong to places, not the camera. */
export function createLagoonLife(scene: THREE.Scene, opts: {
  beach: THREE.Vector3
  wreck: THREE.Vector3
  heightAt: (x: number, z: number) => number
  lowPower: boolean
  gardens?: readonly { x: number; z: number; y: number }[]
  /** Top of any coral at this position, in the same world frame as heightAt. */
  reefTop?: (x: number, z: number) => number
}) {
  let seed = 9281
  const rand = () => ((seed = seed * 16807 % 2147483647) - 1) / 2147483646
  const schools = [0.26, 0.48, 0.67].map((t, i) => ({
    x: lerp(opts.beach.x, opts.wreck.x, t),
    z: lerp(opts.beach.z, opts.wreck.z, t),
    radius: 3.3 + i * 1.5,
    depth: 1.3 + i * 0.65,
    speed: 0.17 + i * 0.025,
    species: i,
    count: opts.lowPower ? 16 : 26,
    heading: i * 1.2,
    garden: false,
  }))
  // Keep the extra school budget bounded even on a long trail of coral heads.
  const gardens = opts.gardens?.slice(0, 6) ?? []
  gardens.forEach((home, i) => schools.push({
    x: home.x, z: home.z, radius: 1.65 + (i % 3) * 0.35,
    depth: Math.max(1.25, -home.y - 1.9),
    speed: (0.29 + 0.04 * (i % 3)) * (i % 2 ? -1 : 1),
    species: i % 3, count: Math.min(opts.lowPower ? 11 : 18, Math.floor((opts.lowPower ? 36 : 66) / gardens.length)),
    heading: i * 2.4, garden: true,
  }))
  const count = schools.reduce((sum, school) => sum + school.count, 0)
  const { fish, swim } = reefFish(count, opts.lowPower)
  fish.layers.set(DETAIL_LAYER)
  scene.add(fish)
  const members = schools.flatMap(school => Array.from({ length: school.count }, (_, i) => {
    // Cohorts prefer their own kind. A few smaller visitors pick at the same garden.
    const species = school.garden && i % 2 ? (school.species + 1 + (i % 4 === 1 ? 1 : 0)) % 3 : school.species
    const size = [0.78, 0.98, 0.68][species] * (0.82 + rand() * 0.4) * (school.garden ? 1.14 : 1)
    const phase = rand() * TAU
    return {
      school, species, size, phase, offset: (i / school.count - 0.5) * 1.98 + rand() * 0.1,
      width: school.radius + (rand() - 0.5) * (school.garden ? 1.35 : 1.8), height: (rand() - 0.5) * 0.82,
      side: i % 2 === 0 ? 1 : -1, beat: phase, effort: 0,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0, dx: 0, dz: 0,
      surface: 0, nextSample: 0,
    }
  }))
  const dummy = new THREE.Object3D()
  let lastTime = -Infinity
  let swimTime = 0
  function update(dt: number, time: number, camera: THREE.Camera, daylight: number) {
    const eye = camera.position
    const near = schools.some(s => Math.hypot(eye.x - s.x, eye.z - s.z) < 105)
    fish.visible = near && eye.y < 22
    if (!fish.visible) return
    const reset = time < lastTime || time - lastTime > 0.5
    // The shoal slows and settles at dusk. Integrate its phase so a clock
    // change cannot swing every fish round to another side of the reef.
    const active = smoothstep(daylight, 0.02, 0.68)
    const pace = 0.24 + 0.76 * active
    swimTime = reset ? time : swimTime + (time - lastTime) * pace
    lastTime = time
    fish.material.emissiveIntensity = 0.075 + 0.445 * daylight
    const water = oceanState.tide
    for (let i = 0; i < members.length; i++) {
      const f = members[i]
      const school = f.school
      const pulse = Math.sin(swimTime * 0.83 + f.phase)
      const a = swimTime * school.speed + school.heading + f.offset + 0.06 * pulse
      const x = school.x + Math.cos(a) * f.width
      const span = school.garden ? 0.95 : 0.68
      const z = school.z + Math.sin(a) * f.width * span
      const vx = -Math.sin(a) * school.speed
      const vz = Math.cos(a) * school.speed * span
      const heading = Math.atan2(-vz, vx)
      if (reset) {
        f.x = x
        f.z = z
        f.y = water - school.depth + f.height
        f.yaw = heading
        f.dx = f.dz = f.effort = f.pitch = f.bank = 0
      }

      // Part around the swimmer on opposing arcs. The quicker outward stroke
      // and slower rejoin keep the school open briefly after the swimmer passes.
      const rx = x - eye.x, rz = z - eye.z
      const distance = Math.hypot(rx, f.y - eye.y, rz)
      const startle = 1 - smoothstep(distance, 0.55, 2.9 + 0.28 * Math.cos(f.phase))
      const away = 1 / Math.max(0.55, Math.hypot(rx, rz))
      const side = f.side * startle
      const targetX = startle * rx * away * 1.46 + side * Math.sin(heading) * 0.78
      const targetZ = startle * rz * away * 1.46 + side * Math.cos(heading) * 0.78
      const response = startle > f.effort ? 4.7 : 1.32
      f.effort = damp(f.effort, startle, response, dt)
      f.dx = damp(f.dx, targetX, response, dt)
      f.dz = damp(f.dz, targetZ, response, dt)
      const nextX = x + f.dx, nextZ = z + f.dz
      const bed = opts.heightAt(nextX, nextZ)
      // Stagger expensive swell samples. Keep a reserve for the trough
      // between samples, and never force a fish up onto an exposed bank.
      if (reset || time >= f.nextSample) {
        f.surface = sampleOcean(nextX, nextZ, time).y
        f.nextSample = time + (reset ? (i % 8 + 1) / 80 : 0.1)
      }
      const upper = Math.min(water - 0.55, f.surface - 0.48)
      const rest = 0.86 * (1 - active)
      const lower = Math.max(bed + (school.garden ? 1.38 - rest : 0.42), (opts.reefTop?.(nextX, nextZ) ?? -Infinity) + 0.3)
      const goal = (school.garden ? bed + 1.93 : water - school.depth) - rest + f.height + pulse * 0.15 + 0.48 * side
      const nextY = lower >= upper ? upper : clamp(reset ? goal : damp(f.y, goal, 3 + 2 * startle, dt), lower, upper)
      const mx = nextX - f.x, mz = nextZ - f.z
      const travel = Math.hypot(mx, mz)
      const direction = travel > 0.0001 ? Math.atan2(-mz, mx) : heading
      const turn = Math.atan2(Math.sin(direction - f.yaw), Math.cos(direction - f.yaw))
      f.yaw += turn * (1 - Math.exp(-dt * (10 + f.effort * 8)))
      const pitch = Math.atan2(nextY - f.y, Math.max(travel, dt * 0.5))
      f.pitch = damp(f.pitch, reset ? 0 : clamp(pitch, -0.39, 0.39), 6, dt)
      f.bank = damp(f.bank, clamp(-turn * 0.62, -0.55, 0.55) + 0.07 * pulse, 6, dt)
      f.x = nextX
      f.z = nextZ
      f.y = nextY
      dummy.position.set(f.x, f.y, f.z)
      dummy.rotation.set(f.bank, f.yaw, f.pitch, 'YZX')
      const size = f.size * smoothstep(upper - lower, 0, 0.36)
      dummy.scale.set(size, size * (f.species === 0 ? 1.36 : f.species === 1 ? 0.99 : 0.73), size)
      dummy.updateMatrix()
      fish.setMatrixAt(i, dummy.matrix)
      f.beat = (f.beat + dt * ((7.3 + f.species + 1.7 * pulse) * Math.sqrt(pace) + 15 * f.effort)) % (4 * Math.PI)
      swim.setXYZ(i, f.species, f.beat, f.effort)
    }
    fish.instanceMatrix.needsUpdate = true
    swim.needsUpdate = true
  }
  return { update, fish, count }
}
