// Run with node scripts/check-wading.mjs
import assert from 'node:assert/strict'
import { Scene } from 'three'
import { createOcean } from '../src/ocean.ts'
import { createWading } from '../src/wading.ts'
import { oceanState } from '../src/waves.ts'

// Start with a level sea, so the depth at the foot is known exactly.
oceanState.amp = 0
for (const lowPower of [true, false]) {
  const scene = new Scene()
  const { material } = createOcean({ size: 8, segments: 8, detailOctaves: lowPower ? 2 : 4 })
  const { uSteps: hits, uStepDir: dirs, uStepCount: count } = material.uniforms
  const player = { x: 0, z: 0, yaw: 0, fallFrom: null }
  const view = {
    walking: true, underwater: false, surfaceY: 0, groundY: -0.32,
    moving: 1, speed: 2.35, stroke: 0,
  }
  let floor = -0.32, t = 0
  const { update } = createWading(scene, material, () => floor, lowPower)
  const spray = scene.getObjectByName('Wading spray')
  function tick(phase, distance = 0.09, dt = 0.04, enabled = true) {
    player.z -= distance
    view.stroke = phase
    t += dt
    update(dt, t, player, view, enabled)
  }
  function stride(enabled = true) {
    for (let i = 0; i < 20; i++) tick(i / 20, 0.09, 0.04, enabled)
  }

  for (let i = 0; i <= 10; i++) tick(i / 20)
  assert.equal(count.value, 1)
  assert(dirs.value[0].z === 1 && hits.value[0].x > 0, 'Expected right foot at mid-stride')
  assert.equal(dirs.value[0].w, 0.32)
  const planted = hits.value[0].y
  tick(0.55)
  tick(0.60)
  assert(spray.visible && spray.count > 0 && spray.count <= (lowPower ? 18 : 32))
  assert(spray.instanceMatrix.array.every(Number.isFinite))
  for (let i = 13; i <= 20; i++) tick((i % 20) / 20)
  assert.equal(count.value, 2)
  assert(dirs.value[0].z === -1 && hits.value[0].x < 0, 'Expected left foot at phase wrap')
  assert.equal(hits.value[1].y, planted, 'A ripple moved with the camera')
  stride()
  stride()
  tick(0)
  assert.equal(count.value, hits.value.length)
  tick(0.95, 0, 1.6)
  assert.equal(count.value, 0)
  assert(!spray.visible)

  for (let i = 0; i < 40; i++) tick((i % 20) / 20, 0)
  assert.equal(count.value, 0, 'Walking against a wall')
  stride(false)
  assert.equal(count.value, 0, 'Disabled during cutscene')
  player.fallFrom = 2
  stride()
  assert.equal(count.value, 0, 'Airborne')
  player.fallFrom = null
  view.walking = false
  stride()
  assert.equal(count.value, 0, 'Swimming')
  view.walking = true
  floor = NaN
  stride()
  assert.equal(count.value, 0, 'No sand')
  floor = view.groundY = 0.01
  stride()
  assert.equal(count.value, 0, 'Dry beach')
  floor = view.groundY = -0.32
  oceanState.tide = -0.33
  stride()
  assert.equal(count.value, 0, 'Wave receded from the foot')
  oceanState.tide = 0
  stride()
  assert(count.value > 0)
  tick(0, 30)
  assert.equal(count.value, 0, 'Teleport')
  assert(!spray.visible)
}
console.log('Wading passed on both budgets. Checked left/right steps, spray, age, dry edge, receding tide and movement guards.')
