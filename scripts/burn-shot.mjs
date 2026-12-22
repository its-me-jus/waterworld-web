/**
 * Money on the camp fire, and what the camp makes of it: strips of stills as contact sheets.
 *
 *   node scripts/burn-shot.mjs                            9:00, light, one burn
 *   node scripts/burn-shot.mjs hour=19.5 burns=3 every=12  three burns, twelve seconds apart
 *
 * hour, quality, burns, every (s between burns), frames, step (s between stills), storm, back (m from the fire),
 * side (degrees round it from the way in), out (name of the sheet)
 * crop=1 keeps the middle of each still, close up (x, y move it); from=20 starts keeping stills at 20 s
 * flare=1 with the flare in the pack, phone=1 on a 390 x 844 screen
 * No dev server, no network, no live calls. Stills go to shots/camp.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const arg = Object.fromEntries(process.argv.slice(2).map(a => a.split('=')))
const num = (name, fallback) => arg[name] === undefined ? fallback : Number(arg[name])
const hour = num('hour', 9), burns = num('burns', 1), every = num('every', 12), storm = num('storm', 0)
const quality = arg.quality ?? 'light', step = num('step', 1), frames = num('frames', burns > 1 ? burns * 8 : 12)
const name = arg.out ?? `burn-${String(hour).replace('.', '_')}-${quality}`
const root = fileURLToPath(new URL('..', import.meta.url))
mkdirSync(root + 'shots/camp', { recursive: true })

const server = await createServer({
  root, configFile: false, envDir: false, logLevel: 'error', cacheDir: 'node_modules/.vite-burn',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu', '--disable-background-networking'],
  })
  const page = await browser.newPage({ viewport: arg.phone ? { width: 390, height: 844 } : { width: 1120, height: 630 }, hasTouch: !!arg.phone, isMobile: !!arg.phone })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', r => r.request().url().startsWith(base) && !r.request().url().includes('/api/') ? r.continue() : r.abort())
  await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }))
  await page.goto(`${base}?boot=1&governor=0&chute=0&place=camp&hour=${hour}&storm=${storm}&quality=${quality}`, { timeout: 240000 })
  await page.waitForFunction(() => window.ww?.tribe?.getNpcState('oru').clock > 1.5, null, { timeout: 240000 })
  await page.evaluate(({ back, side, flare }) => {
    const { player, places, tribe, heistProps, story } = window.ww
    if (flare) story.acquire('salvage_flare')
    const { approachX: ax, approachZ: az } = tribe.layout, f = places.campFire
    const a = side * Math.PI / 180
    const at = (deg, r) => [f.x + (ax * Math.cos(deg) - az * Math.sin(deg)) * r, f.z + (az * Math.cos(deg) + ax * Math.sin(deg)) * r]
    const [x, z] = at(a, back)
    player.x = x; player.z = z
    player.yaw = Math.atan2(-(f.x - x), -(f.z - z)); player.pitch = -0.12
    // The wiring main.ts is to have, so the real button does it all
    let count = story.getState().flags.burnedCash ? 1 : 0
    const burn = heistProps.burnCashBills
    heistProps.burnCashBills = (origin, n) => {
      const thrown = burn(origin, n)
      if (n === 24) tribe.witness({ kind: 'burn', count: ++count, x: f.x, z: f.z })
      return thrown
    }
  }, { back: num('back', 2.7), side: num('side', 0), flare: !!arg.flare })
  await page.waitForTimeout(num('wait', 2500))
  const look = () => page.evaluate(() => {
    const { tribe, story } = window.ww
    const one = id => { const s = tribe.getNpcState(id); return `${id}: ${s.state}/${s.activity} ${s.pose} “${s.doing}” sees ${s.look} at ${s.distance.toFixed(1)}m${s.witnessing ? ' W' + s.witnessing : ''}` }
    const said = document.querySelector('#whisper')
    return { clock: tribe.getNpcState('oru').clock, all: ['oru', 'kael', 'tala'].map(one), whisper: said?.classList.contains('on') ? said.textContent : '',
      dock: document.querySelector('.ww-dock:not([hidden])')?.innerText.replace(/\s+/g, ' ') ?? '', open: story.availableEndings() }
  })
  const before = await look()
  console.log('before', JSON.stringify(before, null, 1))
  // A light that comes or goes rebuilds every shader and freezes the game: count both, and the worst frame round each burn
  const cost = () => page.evaluate(() => {
    let lights = 0
    window.ww.scene.traverseVisible(o => { if (o.isLight) lights++ })
    return { lights, programs: window.ww.renderer.info.programs.length }
  })
  const costBefore = await cost()
  await page.evaluate(() => {
    window.__gaps = []
    let last = performance.now()
    const tick = () => { const at = performance.now(); if (window.__burning && at - window.__burning < 900) window.__gaps.push(at - last); last = at; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  })
  const shots = []
  let t0 = before.clock, done = 0
  const burnNow = async () => {
    const ok = await page.evaluate(() => {
      window.__burning = performance.now()
      const b = [...document.querySelectorAll('.ww-dock button')].find(b => b.textContent.includes('Burn $10k'))
      if (b && !b.disabled) { b.click(); return 'button' }
      const { story, heistProps, places } = window.ww
      if (story.burnCash()) heistProps.burnCashBills(places.campFire, 24)
      return 'called'
    })
    done++
    console.log('burn', done, ok)
  }
  for (let i = 0; i < frames; i++) {
    const due = i * step
    while (true) {
      const { clock } = await look()
      if (i === 0 || clock - t0 >= due) break
      await page.waitForTimeout(Math.max(10, (due - (clock - t0)) * 900))
    }
    if (done < burns && due >= done * every - 1e-6) { await burnNow(); await page.waitForTimeout(260) }
    const s = await look()
    if (s.clock - t0 < num('from', 0)) continue
    const png = await page.screenshot({ type: 'jpeg', quality: 86, ...(arg.crop ? { clip: { x: num('x', 330), y: num('y', 130), width: 460, height: 400 } } : {}) })
    if (arg.keep) writeFileSync(`${root}shots/camp/${name}-${String(i).padStart(2, '0')}.jpg`, png)
    shots.push({ src: 'data:image/jpeg;base64,' + png.toString('base64'), label: `${(s.clock - t0).toFixed(1)} s · burns ${done}` })
    console.log((s.clock - t0).toFixed(1), s.all.join(' | '), s.whisper ? '\n     whisper: ' + s.whisper : '', i % 6 === 1 ? '\n     dock: ' + s.dock : '')
  }
  console.log('lights and shader programs', costBefore, '->', await cost(), 'worst frame round a burn', Math.round(await page.evaluate(() => Math.max(...window.__gaps))), 'ms (stills being taken)')
  const cols = num('cols', arg.crop ? 4 : 3)
  const sheet = await browser.newPage({ viewport: { width: cols * (arg.crop ? 460 : arg.phone ? 390 : 620), height: 400 } })
  await sheet.setContent(`<body style="margin:0;background:#111;color:#fff;font:15px sans-serif;display:grid;grid-template-columns:repeat(${cols},1fr);gap:4px">` +
    shots.map(s => `<div style="position:relative"><img src="${s.src}" style="width:100%;display:block"><b style="position:absolute;left:6px;top:4px;text-shadow:0 0 4px #000">${s.label}</b></div>`).join(''))
  await sheet.screenshot({ path: `${root}shots/camp/${name}.jpg`, type: 'jpeg', quality: 80, fullPage: true })
  console.log('sheet', `${root}shots/camp/${name}.jpg`)
  if (errors.length) console.log('PAGE ERRORS', errors)
} finally {
  await browser?.close()
  await server.close()
}
