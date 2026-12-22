// node scripts/check-burn.mjs - who looks up when money goes on the camp fire, and what never gets interrupted by it.
// The real island and rigs, no render loop, no network.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envDir: false, logLevel: 'error',
  cacheDir: 'node_modules/.vite-check-burn', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--disable-background-networking'],
  })
  const page = await browser.newPage()
  await page.route('**/*', r => r.request().url() === base ? r.fulfill({ contentType: 'text/html', body: '<body>' })
    : r.request().url().startsWith(base) ? r.continue() : r.abort())
  await page.goto(base)
  const result = await page.evaluate(async () => {
    const { createIsland } = await import('/src/island.ts')
    const { createTribeSim } = await import('/src/tribe/tribe-sim.ts')
    const { createReefWreck } = await import('/src/reefwreck.ts')
    const { createTidalCaves } = await import('/src/tidal-caves.ts')
    const { createClimate } = await import('/src/climate.ts')
    const { Scene, Color } = await import('/node_modules/three/build/three.module.js')
    const scene = new Scene(), lowPower = true
    const island = createIsland(scene, { x: 980, z: -680, lowPower, hazeColor: new Color() })
    const reefWreckPos = createReefWreck(scene, { heightAt: island.heightAt, lowPower }).position
    const tidalCaves = createTidalCaves(scene, lowPower)
    const ids = ['kael', 'tala', 'oru'], dt = 1 / 30
    let whispers = [], elapsed = 0
    const sim = createTribeSim(scene, { island, reefWreckPos, tidalCaves, lowPower, onWhisper: t => whispers.push(t) })
    const fire = sim.places.campFire, { approachX: ax, approachZ: az } = sim.layout
    const player = { x: 0, z: 0, y: 0, mode: 'walk', speed: 0, yaw: 0, crouched: false }
    let weather, item = 'none'
    const stand = (out, across = 0) => {
      player.x = fire.x + ax * out - az * across
      player.z = fire.z + az * out + ax * across
      player.y = island.heightAt(player.x, player.z) + 1.62
    }
    const tick = (seconds, each) => { for (let i = 0; i < seconds * 30; i++) { elapsed += dt; sim.update(dt, elapsed, player, weather, item, false); each?.() } }
    const state = id => sim.getNpcState(id)
    const at = (hour, out = 2.7, kind = 'clear') => {
      weather = createClimate({ hour, weather: kind }).update(0)
      item = 'none'; whispers = []
      stand(out); sim.resetEncounters(); tick(2.5); whispers = []
    }
    const burn = count => sim.witness({ kind: 'burn', count, x: fire.x, z: fire.z })
    /** Burn, then note when each of them first takes it in, and everything their body did about it. */
    const watch = (count, seconds = 12) => {
      const from = elapsed, first = {}, did = { kael: [], tala: [], oru: [] }, said = whispers.length
      let nearest = Infinity
      burn(count)
      tick(seconds, () => { for (const id of ids) {
        const s = state(id)
        if (!s.witnessing) continue
        first[id] ??= elapsed - from
        if (did[id].at(-1) !== s.doing) did[id].push(s.doing)
        if (id === 'kael') nearest = Math.min(nearest, Math.hypot(s.position.x - fire.x, s.position.z - fire.z))
      } })
      return { first, did, nearest, said: whispers.slice(said) }
    }
    const out = { hours: {} }
    for (const hour of [6, 9, 12, 15, 17.5, 19.5, 23]) {
      at(hour)
      out.hours[hour] = watch(1)
    }
    at(19.5)
    out.dusk = [watch(1, 45), watch(2, 45), watch(3, 14)]
    out.kaelAfter = state('kael').state
    out.oruSeat = Math.hypot(state('oru').position.x - fire.x, state('oru').position.z - fire.z)

    // By the fistful: nobody may jitter, and it is still one line at a time
    at(19.5)
    { const from = whispers.length; for (let i = 1; i <= 6; i++) { burn(i); tick(.6) } tick(14); out.fast = whispers.slice(from) }

    // A warning is a warning
    at(19.5, 2.7)
    sim.applyAiDecision('kael', 'warn', 'warn_spear_raise')
    tick(16)
    const warned = state('kael').state
    burn(1)
    const poses = new Set(), states = new Set()
    tick(6, () => { const s = state('kael'); poses.add(s.pose); states.add(s.state) })
    out.warning = { warned, poses: [...poses], states: [...states], witnessing: state('kael').witnessing }

    // A spear in your hand is what they look at
    at(19.5); item = 'spear'; tick(.2); burn(1)
    { let any = 0; tick(4, () => { for (const id of ids) any = Math.max(any, state(id).witnessing) }); out.spear = any }
    // And drawing one halfway through ends it
    at(19.5); burn(1); tick(4); const midway = state('oru').witnessing; item = 'spear'; tick(.1)
    out.drawn = [midway, state('oru').witnessing, state('tala').witnessing, state('kael').witnessing]

    // In the middle of an answer: the answer keeps the body, and the fire has it afterwards
    at(9)
    sim.applyAiDecision('oru', 'watch', 'curious_tilt')
    tick(.5); burn(1)
    { const during = new Set(); let after = Infinity; const from = elapsed
      tick(16, () => { const s = state('oru'); if (s.witnessing) after = Math.min(after, elapsed - from); else if (after === Infinity) during.add(s.pose) })
      out.answer = { during: [...during], after } }

    // Too far off, or walked away
    at(9, 2.7); stand(60); tick(.5); burn(1); tick(3); out.awayAfter = state('oru').witnessing
    // Out on his round, 35 m is the limit
    at(9); burn(1); tick(3); out.farKael = state('kael').witnessing

    // Somebody at ease waves you back in, once a visit, and nobody else does it from there
    const wave = friend => {
      at(9, 60)
      sim.setAtEase('oru', friend); tick(2)
      let waves = 0, waving = false, from = 0
      for (let r = 40; r > 12; r -= 2 * dt) { stand(r); tick(dt); const now = state('oru').work === 'greet'; if (now && !waving) { waves++; from = r } waving = now }
      tick(8, () => { const now = state('oru').work === 'greet'; if (now && !waving) waves++; waving = now })
      return { waves, from }
    }
    out.friend = wave(true); out.stranger = wave(false)
    return out
  })
  if (process.env.SHOW) console.log(JSON.stringify(result, null, 1))
  // His nightly line about building up the fire is his own business
  const about = lines => lines.filter(t => /old man (looks|lifts|does not)|tall man (looks|watches)|girl (holds|warms)/.test(t))
  for (const [hour, r] of Object.entries(result.hours)) {
    assert.ok(r.first.oru > 0.4 && r.first.oru < 2, `Oru sees the first burn at ${hour}`)
    assert.ok(r.did.oru.includes('laugh'), `Oru laughs at ${hour}`)
    assert.equal(about(r.said).length, 1, `One line at ${hour}: ${r.said}`)
    const times = Object.values(r.first).sort((a, b) => a - b)
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] > 0.1, `Nobody in unison at ${hour}`)
  }
  const [first, second, third] = result.dusk
  assert.deepEqual(Object.keys(first.first).sort(), ['kael', 'oru', 'tala'], 'All three at dusk')
  assert.ok(first.nearest > 1.9 && first.nearest < 3.2, `Kael comes to the pit and stops short of it (${first.nearest.toFixed(1)} m)`)
  assert.ok(first.did.kael.includes('look at you') && first.did.kael.includes('go back to his post'))
  assert.ok(second.nearest > 4.5, 'He does not come over twice')
  assert.ok(!second.did.oru.includes('laugh') && second.did.oru.includes('lift a hand to you'))
  assert.ok(third.did.oru.includes('shuffle closer') && !third.did.oru.some(d => /you$/.test(d)))
  assert.equal(result.kaelAfter, 'schedule', 'Coming to look is not a warning')
  assert.ok(result.oruSeat > 1.35, 'Oru stays off the logs')
  for (const r of result.dusk) assert.equal(about(r.said).length, 1, 'One line a burn')
  assert.ok(result.fast.length <= 3, 'By the fistful it is still not a commentary')
  assert.equal(result.warning.warned, 'warn')
  assert.deepEqual(result.warning, { warned: 'warn', poses: ['warn_spear_raise'], states: ['warn'], witnessing: 0 }, 'A warning goes on')
  assert.equal(result.spear, 0)
  assert.deepEqual(result.drawn, [1, 0, 0, 0], 'A spear ends it at once')
  assert.ok(result.answer.after > 5 && result.answer.after < 16, `The answer comes first, then the fire (${result.answer.after.toFixed(1)} s)`)
  assert.equal(result.awayAfter, 0)
  assert.equal(result.farKael, 0, 'Kael is out on his round and misses it')
  assert.equal(result.friend.waves, 1, 'A friend waves once')
  assert.ok(result.friend.from > 10, 'and from further off than a stranger gets')
  assert.equal(result.stranger.waves, 0)
  console.log('Money on the fire: witnessed at every hour tried, one line a burn, and never over a warning, a spear or an answer.')
} finally {
  await browser?.close()
  await server.close()
}
