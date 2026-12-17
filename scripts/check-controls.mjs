// node scripts/check-controls.mjs — real touch events against the running game.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false, envDir: false, cacheDir: 'node_modules/.vite-controls',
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
  const portrait = { width: 360, height: 640 }
  const landscape = { width: 568, height: 320 }
  const page = await browser.newPage({ viewport: portrait, hasTouch: true, isMobile: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort())
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
  await page.goto(base + '?place=beach&quality=light&governor=0&storm=0&calm=1&hour=12')
  await page.waitForFunction(() => performance.getEntriesByName('ww:shown').length && window.ww, null, { timeout: 150000 })

  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type: 'touch' + type, touchPoints })
  const action = name => '[data-act="' + name + '"]'
  const stick = '.stick-move', stance = action('stance')
  const center = async selector => {
    const box = await page.locator(selector).boundingBox()
    assert(box, selector + ' missing')
    return { id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  // Measure after simulated time, not a fixed wall-clock sleep on a slow GPU.
  const sample = (seconds = 0.08) => page.evaluate(seconds => new Promise(resolve => {
    const { player, input } = window.__chute
    const start = ww.climate.getElapsed()
    let fell = false
    function frame() {
      fell ||= player.fallFrom !== null
      if (ww.climate.getElapsed() - start < seconds) return requestAnimationFrame(frame)
      resolve({ ...input, ...player, fell })
    }
    requestAnimationFrame(frame)
  }), seconds)
  async function layout(...selectors) {
    for (const viewport of [landscape, portrait]) {
      await page.setViewportSize(viewport)
      await page.waitForFunction(width => innerWidth === width, viewport.width)
      const boxes = []
      for (const selector of [stick, ...selectors, '#world-toggle', '#sea-help', '.ww-heist']) {
        const a = await page.locator(selector).boundingBox()
        assert(a && a.x >= 0 && a.y >= 0 && a.x + a.width <= viewport.width && a.y + a.height <= viewport.height, selector)
        for (const b of boxes) {
          assert(a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height,
            selector + ' overlaps ' + b.selector)
        }
        boxes.push({ ...a, selector })
      }
    }
  }

  await layout(stance)
  const standing = await sample()
  await page.locator(stance).tap()
  const low = await sample(0.5)
  assert(!low.fell && standing.y - low.y > 0.4, 'Crouch must lower the player without a fall')
  assert.match(await page.locator(stance).textContent(), /stand/i)
  await page.locator(stance).tap()
  const tall = await sample(0.5)
  assert(!tall.fell && Math.abs(standing.y - tall.y) < 0.05, 'Stand did not restore eye height')
  assert.match(await page.locator(stance).textContent(), /crouch/i)

  const origin = await center(stick)
  const forward = { ...origin, y: origin.y - 52 }
  const look = { x: 180, y: 205, id: 2 }
  const turn = { ...look, x: look.x + 90 }
  await touch('Start', origin)
  await touch('Move', { ...origin, y: origin.y - 3 })
  assert.equal((await sample()).speed, 0, 'Resting thumb moved the player')
  await touch('Move', { ...origin, y: origin.y - 24 })
  const partial = await sample()
  assert(partial.moveForward > 0.05 && partial.moveForward < 0.6, 'Missing fine movement')
  await touch('Start', look)
  await touch('Move', forward, turn)
  const both = await sample()
  const angle = partial.yaw - both.yaw
  assert(angle > 0.3 && both.moveForward > 0.9 && both.speed > partial.speed)
  await touch('End', forward)
  await touch('Move', look)
  const stopped = await sample(0.4)
  assert(stopped.speed < 0.1 && Math.abs(stopped.yaw - partial.yaw) < 0.03, 'Look lost after stick release')
  await touch('Start', origin)
  await touch('Move', forward)
  await touch('End', look)
  assert((await sample()).moveForward > 0.9, 'Look release stopped the stick')

  // The shortcut opens the same modal without releasing our first touch.
  await page.keyboard.press('g')
  await page.locator('#world-panel').waitFor()
  await sample()
  await page.keyboard.press('Escape')
  await page.locator('#world-panel').waitFor({ state: 'hidden' })
  await touch('Move', { ...forward, x: forward.x + 4 })
  assert.equal((await sample()).moveForward, 0, 'Stale stick resumed after closing World')
  await touch('End')
  await page.locator('#world-toggle').tap()
  const slider = page.locator('#look-speed')
  await slider.scrollIntoViewIfNeeded()
  const box = await slider.boundingBox()
  await page.touchscreen.tap(box.x + box.width - 8, box.y + box.height / 2)
  assert(Number(await slider.inputValue()) > 130)
  await page.locator('.world-close').tap()
  await touch('Start', look)
  await touch('Move', turn)
  await touch('End')
  assert(stopped.yaw - (await sample()).yaw > 1.25 * angle, 'Look speed did not affect the swipe')

  // Mobile browsers may suppress click from the second thumb while walking.
  const knee = { ...await center(stance), id: 2 }
  await touch('Start', origin)
  await touch('Move', { ...origin, y: origin.y - 24 })
  await touch('Start', knee)
  await touch('End', knee)
  const sneaking = await sample(0.4)
  assert(sneaking.moveForward > 0 && sneaking.crouch > 0.9, 'Stance failed mid-walk')
  await touch('End')
  await page.locator('#world-toggle').tap()
  await page.getByRole('button', { name: 'Lagoon', exact: true }).tap()
  await page.waitForFunction(() => ww.player.mode === 'swim')
  assert.equal((await sample()).crouch, 0)
  assert(await page.locator(stance).isHidden())
  await layout(action('dive'), action('rise'))
  for (const name of ['dive', 'rise']) {
    const point = await center(action(name))
    await touch('Start', point)
    assert((await sample(0.25))[name], name + ' failed to hold')
    await touch('End')
    assert(!(await sample())[name], name + ' stuck after release')
  }
  // Enter by the same menu a player uses. Let go of both thumbs and wait
  // long enough for ordinary open-water buoyancy to have surfaced us.
  await page.locator('#world-toggle').tap()
  await page.getByRole('button', { name: 'Coral gardens', exact: true }).tap()
  const entry = await sample(0.9)
  assert.equal(entry.mode, 'swim')
  assert.ok(entry.y < -2 && entry.submersion === 1, 'Garden dive surfaced on its own')
  const paddle = await center(stick)
  await touch('Start', paddle)
  await touch('Move', { ...paddle, y: paddle.y - 52 })
  const along = await sample(1.25)
  await touch('End')
  assert.ok(Math.hypot(along.x - entry.x, along.z - entry.z) > 2 && along.y < -2, 'Blocked channel')
  await touch('Start', await center(action('rise')))
  const up = await sample(1.5)
  await touch('End')
  assert.ok(up.submersion === 0, 'Rise failed to leave the garden')
  assert.deepEqual(errors, [])
  console.log('Phone controls passed. Checked stance, thumb precision, two fingers, World, look speed, swimming, reef entry, surfacing and rotation.')
} finally {
  await browser?.close()
  await server.close()
}
