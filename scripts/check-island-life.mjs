// node scripts/check-island-life.mjs - run the real island and rigs without a render loop.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envDir: false, logLevel: 'error',
  cacheDir: 'node_modules/.vite-island-life', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--disable-background-networking'],
  })
  for (const lowPower of [true, false]) {
    const page = await browser.newPage()
    await page.route('**/*', r => r.request().url() === base ? r.fulfill({ contentType: 'text/html', body: '<body>' })
      : r.request().url().startsWith(base) ? r.continue() : r.abort())
    await page.goto(base)
    const result = await page.evaluate(async lowPower => {
      const { createIsland } = await import('/src/island.ts')
      const { createTribeSim } = await import('/src/tribe/tribe-sim.ts')
      const { createReefWreck } = await import('/src/reefwreck.ts')
      const { createTidalCaves } = await import('/src/tidal-caves.ts')
      const { createClimate } = await import('/src/climate.ts')
      const { Scene, Color } = await import('/node_modules/three/build/three.module.js')
      const scene = new Scene()
      const island = createIsland(scene, { x: 980, z: -680, lowPower, hazeColor: new Color() })
      const reefWreckPos = createReefWreck(scene, { heightAt: island.heightAt, lowPower }).position
      const tidalCaves = createTidalCaves(scene, lowPower)
      const cues = []
      let elapsed = 0
      const sim = createTribeSim(scene, { island, reefWreckPos, tidalCaves, lowPower,
        onWork: (id, cue) => cues.push([id, cue, elapsed]),
      })
      const fire = sim.places.campFire
      const player = { x: 0, z: 0, y: 0, mode: 'walk', speed: 0, yaw: 0, crouched: false }
      const stand = (point, offset = 3) => {
        player.x = point.x + offset
        player.z = point.z
        player.y = island.heightAt(player.x, player.z) + 1.62
      }
      const weatherAt = (hour, weather) => createClimate({ hour, weather }).update(0)
      let weather
      const start = (place, hour, point) => {
        elapsed = 0
        sim.startVisit(place)
        stand(point)
        weather = weatherAt(hour, place === 'shelter' ? 'storm' : 'clear')
      }
      const tick = (dt, item = 'none') => {
        elapsed += dt
        sim.update(dt, elapsed, player, weather, item, false)
      }
      const state = id => sim.getNpcState(id)
      const distance = (id, point) => {
        const pos = state(id).position
        return Math.hypot(pos.x - point.x, pos.z - point.z)
      }
      start('fishing', 15.55, sim.layout.cavesEdge)
      let greeting = 0
      for (let i = 0; i < 18 * 30; i++) {
        tick(1 / 30)
        if (!greeting && state('tala').work === 'greet') greeting = elapsed
      }
      const beforeThreat = state('tala').work
      tick(.05, 'spear')
      tick(.05, 'spear')
      const threat = state('tala')
      for (let i = 0; i < 5 * 30; i++) tick(1 / 30, 'spear')
      start('gathering', 17.1, sim.layout.gathering)
      for (let i = 0; i < 6 * 30; i++) tick(1 / 30)
      start('shelter', 18.6, fire)
      let peak = 0
      for (let i = 0; i < 6 * 30; i++) {
        tick(1 / 30)
        peak = Math.max(peak, sim.stoke)
      }
      const beats = cues.splice(0)
      const cooled = sim.stoke

      // An explicit wave gets a reply even in the first second of a cast.
      start('fishing', 15.55, sim.layout.cavesEdge)
      for (let i = 0; i < 20; i++) tick(1 / 30)
      sim.playerGesture('wave')
      sim.applyAiDecision('tala', 'watch', 'curious_tilt', undefined, 'wave')
      for (let i = 0; i < 16; i++) tick(1 / 30)
      const reply = state('tala').work
      for (let i = 0; i < 6 * 30; i++) tick(1 / 30)
      const resumed = state('tala').work
      cues.length = 0

      // Change only the weather. From the midpoint we can keep the whole
      // path in view, including both ends, without interrupting the walk.
      // Hold high tide to check the return to the same fishing ground.
      start('fishing', 15.55, sim.layout.cavesEdge)
      stand({ x: (sim.layout.cavesEdge.x + fire.x) / 2, z: (sim.layout.cavesEdge.z + fire.z) / 2 }, 32)
      tick(.1)
      const away = distance('tala', fire)
      weather = weatherAt(15.55, 'storm')
      const ids = ['kael', 'tala', 'oru']
      let covered = 0
      let longestStep = 0
      let last = state('tala').position
      for (let i = 0; i < 2500; i++) {
        tick(.1)
        const position = state('tala').position
        longestStep = Math.max(longestStep, last.distanceTo(position))
        last = position
        if (ids.every(id => distance(id, fire) < 3.7)) covered += .1
      }
      const guard = state('kael').activity
      weather = weatherAt(15.55, 'clear')
      cues.length = 0
      for (let i = 0; i < 3000 && !cues.some(([, cue]) => cue === 'bite'); i++) tick(.1)
      return {
        beats, greeting, beforeThreat, threat: threat.state, stopped: !threat.work,
        peak, cooled, away, covered, guard, longestStep, reply, resumed,
        fishingAgain: cues.some(([, cue]) => cue === 'bite') && distance('tala', sim.layout.cavesEdge) < 2,
        patrollingAgain: distance('kael', fire) > 20,
      }
    }, lowPower)
    await page.close()
    // A second cast is interrupted. No second bite should follow it.
    const expected = [
      ['tala', 'cast', .105 * 9], ['tala', 'bite', .65 * 9],
      ['tala', 'cast'], ['tala', 'gather', .47 * 5], ['oru', 'stoke', .52 * 4],
    ]
    assert.deepEqual(result.beats.map(b => b.slice(0, 2)), expected.map(b => b.slice(0, 2)))
    for (const [i, [, cue, time]] of expected.entries()) {
      if (time !== undefined) assert.ok(Math.abs(result.beats[i][2] - time) < .035, 'Mistimed ' + cue)
    }
    assert.ok(result.greeting >= 9 && result.greeting < result.beats[2][2], 'Greeting should wait for a catch')
    assert.equal(result.beforeThreat, 'fish')
    assert.equal(result.reply, 'greet', 'Reply to an early wave')
    assert.equal(result.resumed, 'fish', 'Cast again after replying')
    assert.equal(result.threat, 'wary')
    assert.ok(result.stopped, 'Fishing should stop when threatened')
    assert.ok(result.peak > .95 && result.cooled === 0, 'Stoke impulse')
    assert.ok(result.away > 150 && result.longestStep < .5, 'Walk to camp without jumping')
    assert.ok(result.covered > 30, 'All three should take shelter together')
    assert.equal(result.guard, 'shelter')
    assert.ok(result.fishingAgain && result.patrollingAgain, 'Return to work when skies clear')
    console.log(lowPower ? 'Light' : 'Full', 'island life passed. Three under cover for', Math.round(result.covered), 'seconds.')
  }
} finally {
  await browser?.close()
  await server.close()
}
