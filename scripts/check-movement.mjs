// Run with node scripts/check-movement.mjs. Use real player physics and a
// level sea, so any unrequested drift or step is visible in the assertions.
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { createPlayer, updatePlayer } from '../src/player.ts'
import { oceanState } from '../src/waves.ts'

const close = (a, b, epsilon = 1e-5) => assert(Math.abs(a - b) < epsilon, `${a} expected near ${b}`)
const still = { moveForward: 0, moveStrafe: 0, lookDeltaX: 0, lookDeltaY: 0, rise: false, dive: false }
const forward = { ...still, moveForward: 1 }
const right = { ...still, moveStrafe: 1 }
const diagonal = { ...forward, moveStrafe: 1 }
const flat = () => 2
function simulate({ fps = 60, floor = flat, collide, drift, gallery = false, mods = {}, start = {} } = {}) {
  const player = Object.assign(createPlayer(), { x: 0, y: 3.62, z: 0, yaw: 0, mode: 'walk' }, start)
  const camera = new PerspectiveCamera()
  let t = 0
  function step(input = still, frames = 1) {
    let frame
    for (let i = 0; i < frames; i++) {
      t += 1 / fps
      frame = updatePlayer(player, camera, input, 1 / fps, t, collide, floor, drift, gallery, mods)
      assert(Number.isFinite(player.x + player.y + player.z + frame.speed + player.stroke))
    }
    return frame
  }
  return { player, step }
}
const sea = { floor: () => -Infinity, start: { mode: 'swim', y: 1.5 } }
oceanState.amp = 0

for (const fps of [20, 30, 60, 120]) {
  for (const [opts, speed, brake] of [[{}, 2.35, 16], [sea, 4.4, 4]]) {
    const { player, step } = simulate({ ...opts, fps, start: { ...opts.start, speed } })
    step(still, fps * 3)
    close(-player.z, speed / brake, 0.0003)
    assert.equal(player.speed, 0)
    const axial = simulate({ ...opts, fps })
    const both = simulate({ ...opts, fps })
    axial.step(forward, fps * 2)
    both.step(diagonal, fps * 2)
    close(Math.hypot(both.player.x, both.player.z), -axial.player.z)
  }
  // The island collision routine enforces a minimum eye height of 1.45 m.
  // Crouch should still reach its full pose and never start a fall.
  const mods = { crouched: true }
  const { player, step } = simulate({ fps, mods, collide(p) { p.y = Math.max(p.y, flat() + 1.45) } })
  for (const crouched of [true, false]) {
    mods.crouched = crouched
    for (let i = 0; i < fps; i++) {
      const before = player.y
      assert.equal(step().fallLanded, 0)
      assert.equal(player.fallFrom, null)
      assert(Math.abs(player.y - before) * fps < 2.1)
    }
    close(player.y, crouched ? 3.1 : 3.62)
  }
}

// A lower gait should take shorter steps without changing the rhythm.
const sneak = simulate({ mods: { crouched: true } })
sneak.step(still, 60)
const lowStep = sneak.step(forward, 30)
close(lowStep.stroke, -sneak.player.z / (1.85 * 0.58))

// A solid wall stops the gait. Sliding along it drives a stride only by
// the distance covered, at the actual speed heard by the islanders.
const wall = simulate({ collide(p) { p.z = Math.max(0, p.z) } })
assert.equal(wall.step(forward, 60).speed, 0)
assert.equal(wall.player.stroke, 0)
const slide = wall.step(diagonal, 30)
close(wall.player.stroke, wall.player.x / 1.85)
close(slide.speed, wall.player.speed / Math.SQRT2)
const cliff = simulate({ floor: (x, z) => 2 - 2 * z })
cliff.step(right, 60)
const x = cliff.player.x
assert.equal(cliff.step(forward, 60).speed, 0)
close(cliff.player.x, x)
close(cliff.player.z, 0)
close(cliff.step(diagonal, 60).speed, 2.35 / Math.SQRT2, 0.001)
close(cliff.player.z, 0)

const descent = simulate({ fps: 20, floor: (x, z) => 2 + z })
for (let i = 0; i < 10; i++) {
  descent.step(forward)
  assert.equal(descent.player.fallFrom, null)
}
const ledge = simulate({ floor: (x, z) => z >= -0.3 ? 2 : 0 })
let impacts = 0
for (let i = 0; i < 70; i++) {
  const before = ledge.player.stroke
  const { fallLanded } = ledge.step(forward)
  if (ledge.player.fallFrom !== null) close(ledge.player.stroke, before)
  if (fallLanded) { close(fallLanded, 2); impacts++ }
}
assert.equal(impacts, 1)

for (const tide of [-0.72, 0, 0.72]) {
  oceanState.tide = tide
  const floater = simulate({ ...sea, start: { mode: 'swim', y: tide + 1.5 } })
  floater.step(still, 120)
  close(floater.player.x, 0)
  close(floater.player.z, 0)
  const current = simulate({ ...sea, drift: { x: 0.12, z: -0.3 }, start: { mode: 'swim', y: tide + 1.5 } })
  current.step(still, 60)
  close(current.player.x, 0.12)
  close(current.player.z, -0.3)
  let depth = 1
  const crossing = simulate({ floor: () => tide - depth, start: { y: tide + 0.62 } })
  for (const [d, walking] of [[1, true], [1.3, false], [1, false], [0.8, true]]) {
    depth = d
    assert.equal(crossing.step().walking, walking)
  }
}

oceanState.tide = 0
const bag = { walkSpeedMult: 0.93, swimSpeedMult: 0.82, sinkBias: 0.18 }
const loaded = simulate({ mods: bag })
close(loaded.step(forward, 120).speed, 2.35 * bag.walkSpeedMult)
const cave = { ...sea, start: { mode: 'swim', y: -6, submersion: 1 }, gallery: true }
const diver = simulate(cave)
const carrying = simulate({ ...cave, mods: bag })
close(carrying.step(forward, 120).speed, diver.step(forward, 120).speed * bag.swimSpeedMult)
close(carrying.player.vy, -bag.sinkBias)
close(diver.player.y, -6)
assert(diver.step({ ...still, dive: true }, 30).depth > 7)
assert(diver.step({ ...still, rise: true }, 90).depth < 4)

console.log('Movement passed: braking, diagonal pace, crouch, contacts, slopes, falls, tides, drift, bag and cave swimming.')
