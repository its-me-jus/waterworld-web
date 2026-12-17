// Run with node scripts/check-arrival.mjs. No separate dev server needed.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false, envDir: false, cacheDir: 'node_modules/.vite-arrival',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const page = await browser.newPage({
    viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, reducedMotion: 'no-preference',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort())
  // The normal screenshot path omits the story. Exercise the actual visitor UI.
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
  await page.goto(base + '?quality=light&governor=0&storm=0', { timeout: 240000 })
  await page.locator('.heist-title.heist-on').waitFor({ timeout: 240000 })

  async function checkSpacing(selectors) {
    const boxes = await Promise.all(selectors.map(selector => page.locator(selector).boundingBox()))
    for (const [i, a] of boxes.entries()) {
      assert(a, selectors[i] + ' missing')
      for (let j = 0; j < i; j++) {
        const b = boxes[j]
        assert(a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height,
          selectors[i] + ' overlaps ' + selectors[j])
      }
    }
  }
  const hud = ['#skip-chute', '#world-toggle', '#sea-help', '#depth']
  await checkSpacing([...hud, '#heist-skip', '.heist-title h1'])
  await page.locator('#heist-skip').tap()
  await page.locator('#heist-intro').waitFor({ state: 'detached' })
  assert(await page.evaluate(() => window.__chute.chute.active), 'Skipping the story ended flight')
  await checkSpacing([...hud, '.ww-heist'])
  await page.setViewportSize({ width: 568, height: 320 })
  await checkSpacing([...hud, '.ww-heist'])

  // Skip the uneventful stretch, then let main.ts frame the final approach.
  // Use altitude instead of a wall-clock delay so a slow GPU works too.
  const highPitch = await page.evaluate(() => {
    const { chute, player, camera, input, groundAt } = window.__chute
    const pitch = player.pitch
    for (let i = 0; i < 6000 && chute.active && player.y > 30; i++) {
      chute.update(0.05, i * 0.05, player, camera, input, groundAt)
    }
    return pitch
  })
  await page.waitForFunction(high => window.ww.player.pitch > high + 0.05, highPitch)
  const before = await page.evaluate(() => {
    const { pitch, yaw } = window.ww.player
    return { pitch, yaw }
  })
  // Dispatch a genuine touch sequence on the look pad, away from the stick.
  const cdp = await page.context().newCDPSession(page)
  for (const [type, x, y] of [['touchStart', 240, 170], ['touchMove', 320, 130], ['touchEnd']]) {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] })
  }
  await page.waitForFunction(({ pitch, yaw }) => {
    const p = window.ww.player
    return p.pitch > pitch + 0.08 && p.yaw < yaw - 0.1
  }, before)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => {
    const { camera, player, scene } = window.ww
    return !scene.getObjectByName('Departing floatplane') && camera.rotation.z === 0 && camera.rotation.x === player.pitch
  })
  assert(await page.evaluate(() => window.__chute.chute.active), 'Touch or motion change ended flight')
  await page.locator('#skip-chute').tap()
  await page.locator('#skip-chute').waitFor({ state: 'hidden' })
  await checkSpacing(['.ww-heist', '#world-toggle', '#sea-help'])
  const missing = await page.evaluate(() => ['West_caldera', 'Cove_bark', 'Cove_crown']
    .filter(name => !window.ww.island.group.getObjectByName(name)?.geometry.attributes.position.count))
  assert.deepEqual(missing, [], 'Missing island meshes: ' + missing.join(', '))

  // Check all the generated ground cover, including batches culled from the
  // landing camera. The palms and their shadows belong at the beach edge.
  const planting = await page.evaluate(() => {
    const { island } = window.ww
    const layers = new Set(['grassParts', 'scrubParts', 'scrubLeaves', 'bloomParts', 'fernParts', 'broadTrunks', 'jungleTrunks'])
    const intrusions = new Set()
    let inlandGrass = 0
    for (const m of island.group.children) {
      if (m.name === 'reedParts' || m.name === 'wrackParts') intrusions.add(m.name)
      if (!layers.has(m.name)) continue
      const p = m.geometry.attributes.position
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + island.centre.x, z = p.getZ(i) + island.centre.z
        const y = island.sandHeightAt(x, z)
        if (Number.isFinite(y) && Math.abs(p.getY(i) - y) <= 1) intrusions.add(m.name)
        if (!Number.isFinite(y) && m.name === 'grassParts') inlandGrass++
      }
    }
    return { intrusions: [...intrusions], inlandGrass }
  })
  assert.deepEqual(planting.intrusions, [], 'Ground vegetation intersects open sand')
  assert(planting.inlandGrass > 0, 'Missing inland ground cover')

  // Replay just the physics between draws. Both approaches should reach the
  // same strip of dry beach, even when the pilot uses the brakes to flare.
  const results = await page.evaluate(() => {
    const { player, chute, camera, groundAt, input, chuteStart } = window.__chute
    const { x, z } = player
    const tide = window.ww.climate.state.tide
    const skip = { walking: !chute.active && player.mode === 'walk', height: groundAt(x, z) }
    function land(flare) {
      chute.begin(player, chuteStart, 0)
      Object.assign(input, { moveForward: 0, moveStrafe: 0, dive: false, lookDeltaX: 0, lookDeltaY: 0 })
      for (let step = 1; step <= 6000; step++) {
        input.rise = flare && step > 1 && chute.height < 8
        const { touchdown } = chute.update(0.05, step * 0.05, player, camera, input, groundAt)
        if (touchdown) return {
          ...touchdown, height: groundAt(player.x, player.z), distance: Math.hypot(player.x - x, player.z - z),
        }
      }
      throw new Error('No touchdown')
    }
    return { skip, tide, glide: land(false), flare: land(true) }
  })
  const { skip, tide, glide, flare } = results
  assert(skip.walking && skip.height > tide, 'Beach skip did not put the player on dry ground')
  for (const landing of [glide, flare]) {
    assert(landing.kind === 'land' && landing.height > tide && landing.distance < 10, JSON.stringify(landing))
  }
  assert(flare.sink < glide.sink && flare.sink < 1.5, 'Flaring should soften the landing')
  assert.deepEqual(errors, [])
  console.log('Arrival passed: island meshes, phone layout, drag, reduced motion, skips, glide and flare.', results)
} finally {
  await browser?.close()
  await server.close()
}
