// Run with node scripts/check-walk.mjs. No separate dev server needed.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false, envDir: false, cacheDir: 'node_modules/.vite-walk',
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
  page.setDefaultTimeout(150000)
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
  await page.goto(base + '?place=beach&quality=light&governor=0&storm=0&calm=1&hour=12')
  await page.waitForFunction(() => performance.getEntriesByName('ww:shown').length && window.ww)
  assert.equal(await page.evaluate(() => ww.quality.detail), 'light')

  // Keep the actual player, physics and clock. Drive the two touch surfaces.
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
  })
  async function forward() {
    const rect = await page.locator('.stick-move').boundingBox()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await touch('touchStart', x, y)
    await touch('touchMove', x, y - 50)
  }
  const state = () => page.evaluate(() => {
    const { player: p, climate, oceanMat, scene } = ww
    return {
      t: climate.getElapsed(), x: p.x, z: p.z, mode: p.mode, speed: p.speed,
      depth: p.prevSurfaceY - window.__chute.groundAt(p.x, p.z),
      count: oceanMat.uniforms.uStepCount.value, spray: scene.getObjectByName('Wading spray').visible,
    }
  })
  function quiet(sample) {
    assert.equal(sample.mode, 'walk')
    assert.equal(sample.count, 0, JSON.stringify(sample))
    assert.equal(sample.spray, false)
  }
  async function walk(distance) {
    const start = await state()
    await forward()
    await page.waitForFunction(({ x, z, distance }) =>
      Math.hypot(ww.player.x - x, ww.player.z - z) >= distance, { ...start, distance })
    await touch('touchEnd')
    return state()
  }
  // Capture the rendered frame while the drops are airborne. A screenshot
  // requested from Node can arrive several animation frames too late.
  function saveFrame(name, png) {
    return writeFile('review/walk-' + name + '.png', Buffer.from(png.split(',')[1], 'base64'))
  }
  async function splash(label) {
    await forward()
    const handle = await page.waitForFunction(() => {
      const { player, scene, renderer, oceanMat } = ww
      if (player.mode !== 'walk') throw Error('Reached swimming depth without a foot splash')
      const { uStepCount, uSteps, uStepDir } = oceanMat.uniforms
      const hit = uSteps.value[0]
      if (!uStepCount.value || hit.z < 0.10 || hit.z > 0.18) return false
      // Ignore the transient wash over high sand. Stop somewhere that will
      // still be wet when the player comes to rest.
      if (ww.climate.state.tide - ww.island.sandHeightAt(player.x, player.z) < 0.5) return false
      const spray = scene.getObjectByName('Wading spray')
      return {
        depth: uStepDir.value[0].w, strength: hit.w, age: hit.z, count: uStepCount.value,
        drops: spray.visible ? spray.count : 0, speed: player.speed,
        distance: Math.hypot(player.x - hit.x, player.z - hit.y),
        png: renderer.domElement.toDataURL(),
      }
    })
    await touch('touchEnd')
    const { png, ...sample } = await handle.jsonValue()
    await handle.dispose()
    assert(sample.depth > 0 && sample.depth < 1.55 && sample.distance < 0.6, JSON.stringify(sample))
    assert(sample.drops > 0 && sample.speed > 0 && sample.strength > 0, JSON.stringify(sample))
    await saveFrame('splash-' + label, png)
    return sample
  }

  const dry = await walk(1.4)
  quiet(dry)
  assert(dry.depth < 0 && dry.speed > 0)
  await touch('touchStart', 205, 95)
  await touch('touchMove', 205, 500)
  await touch('touchEnd')
  await page.waitForFunction(() => ww.player.pitch < -1.17)
  await mkdir('review', { recursive: true })
  const wet = await splash('entry')
  await page.screenshot({ path: 'review/walk-ripple.png' })
  const stopped = await state()
  await page.waitForFunction(t => ww.climate.getElapsed() - t >= 2.2, stopped.t)
  const idle = await state()
  quiet(idle)
  assert(idle.speed < 0.01 && idle.depth > 0, JSON.stringify(idle))
  await page.screenshot({ path: 'review/walk-idle.png' })

  // Start a fresh ripple and travel before it can fade naturally.
  const resumed = await splash('resumed')
  await page.locator('#world-toggle').tap()
  const leaving = await state()
  assert(leaving.count > 0)
  await page.getByRole('button', { name: 'Rainforest', exact: true }).tap()
  // Travel immediately changes position but physics runs on the next frame.
  await page.waitForFunction(({ x, z }) =>
    Math.hypot(ww.player.x - x, ww.player.z - z) > 60 && Number.isFinite(ww.player.prevSurfaceY), leaving)
  const arrival = await state()
  assert(arrival.t - leaving.t < 1, 'Ripple had time to fade before the travel check')
  quiet(arrival)
  await saveFrame('forest-arrival', await page.evaluate(() =>
    new Promise(resolve => requestAnimationFrame(() => resolve(ww.renderer.domElement.toDataURL())))))
  const forest = await walk(2)
  quiet(forest)
  assert(forest.depth < 0 && forest.speed > 0, JSON.stringify(forest))
  await page.screenshot({ path: 'review/walk-forest.png' })
  assert.deepEqual(errors, [])
  console.log('Phone walk passed', { dry, wet, idle, resumed, arrival, forest })
} finally {
  await browser?.close()
  await server.close()
}
