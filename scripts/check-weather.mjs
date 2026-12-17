// node scripts/check-weather.mjs
import assert from 'node:assert/strict'
import { createClimate, DAY_LENGTH } from '../src/climate.ts'

for (const hz of [24, 30, 60, 120]) {
  const dt = 1 / hz
  const c = createClimate({ hour: 17.95, random: () => 0.48 })
  const dusk = c.update(0)
  assert.ok(dusk.sunElevation > 2 && dusk.sunElevation < 5)
  assert.equal(c.getWeather(), 'auto')
  c.setWeather('storm')
  let last = dusk.storm, previousFlash = 0, id = 0, due = null
  let claps = 0
  for (let frame = 1; frame <= 30 * hz; frame++) {
    const state = c.update(dt)
    assert.ok(state.storm >= last && state.storm - last < 0.31 * dt, 'Jump in front')
    last = state.storm
    if (frame === hz * 5) assert.ok(state.storm > .95 && state.rain === 1)
    if (state.strikeId !== id) {
      assert.equal(due, null, 'Two flashes are sharing a clap')
      assert.ok(state.strikeDistance >= 550 && state.strikeDistance <= 1200)
      assert.ok(state.lightning >= 0.7 && state.lightning <= 1)
      assert.equal(state.strikeId, ++id)
      due = frame * dt + state.strikeDistance / 343
    } else assert.ok(state.lightning <= previousFlash, 'Extra pulse within a strike')
    previousFlash = state.lightning
    if (state.thunder) {
      assert.ok(due !== null && Math.abs(frame * dt - due) < dt + 1e-6, 'Incorrect delay')
      assert.ok(state.thunder > 0 && state.thunder <= 1)
      claps++
      due = null
    }
  }
  assert.ok(claps >= 2)
  c.setWeather('clear')
  const prior = c.state.strikeId
  for (let i = 0; i < hz * 2; i++) c.update(dt)
  const mid = c.state.storm
  c.setWeather('auto')
  assert.equal(c.update(0).storm, mid)
  for (let i = 0; i < hz * 6; i++) c.update(dt)
  assert.equal(c.state.strikeId, prior)
  assert.equal(c.state.rain, 0)
  assert.equal(c.state.regime, 'fair')
  console.log(hz + ' Hz, smooth transition and ' + claps + ' correctly timed claps')
}

const muted = createClimate({ weather: 'storm', flashes: false, random: () => 0.72 })
let audible = 0
for (let i = 0; i < 660; i++) {
  const s = muted.update(1 / 30)
  assert.equal(s.lightning, 0)
  if (s.thunder) audible++
}
assert.ok(audible > 0, 'Disabling flashes silenced thunder')
muted.setFlashes(true)
for (let i = 0; i < 450 && !muted.state.lightning; i++) muted.update(1 / 30)
assert.ok(muted.state.lightning > 0)
muted.setFlashes(false)
assert.equal(muted.state.lightning, 0)
muted.setElapsed(DAY_LENGTH * .5)
assert.equal(muted.state.sunElevation, 62)
muted.setElapsed(DAY_LENGTH * .96)
assert.equal(muted.state.daylight, 0)
const pin = createClimate({ storm: .45 })
assert.equal(pin.update(0).storm, .45)
pin.setWeather('clear')
for (let i = 0; i < 360; i++) pin.update(1 / 60)
assert.equal(pin.state.storm, .02)
assert.equal(pin.state.rain, 0)
console.log('Flash preference, time jumps, numeric overrides and clear skies passed.')
