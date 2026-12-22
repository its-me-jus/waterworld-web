// Stills of an ending as it plays, one picture per second asked for, and all of them on a sheet.
//   node scripts/finale-shot.mjs <ending> <seconds,seconds,...> [--phone] [--reduced] [--no-bag] [--size 1600x900] [--fps]
//   node scripts/finale-shot.mjs smart_escape 1,4,8,13,18,24,31,34
// Saves shots/finale/<ending>[-phone]-01.jpg ... and <ending>[-phone]-sheet.jpg. Starts its own server.
// Any second past the end of the scene shows the end card over the last picture.
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const argv = process.argv.slice(2)
const flag = name => argv.includes('--' + name)
const [ending = 'smart_escape', list = '1,4,8,13,18,24,31,34'] = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--size')
const seconds = list.split(',').map(Number)
if (seconds.some(Number.isNaN)) throw new Error('Seconds should be numbers with commas between: ' + list)
const phone = flag('phone')
const [width, height] = (argv[argv.indexOf('--size') + 1 || argv.length] ?? (phone ? '412x892' : '1600x900')).split('x').map(Number)

const root = fileURLToPath(new URL('..', import.meta.url))
const out = fileURLToPath(new URL('../shots/finale/', import.meta.url))
mkdirSync(out, { recursive: true })
const name = ending + (phone ? '-phone' : '') + (flag('reduced') ? '-reduced' : '')

// A run with each way off the island earned
const friend = (trust, suspicion = 0) => ({ trust, suspicion, met: true, history: [] })
const save = {
  cashAmount: 2370000, bagState: flag('no-bag') ? 'stashed_caves' : 'carried', heldItem: 'none', gossip: [], ending: null,
  inventory: [...(flag('no-bag') ? [] : ['cash_bag']), 'cash_wad', 'salvage_compass', 'radio_battery'],
  relationships: { kael: friend(1, 2), tala: friend(6), oru: friend(5) },
  flags: {
    seenSmoke: true, foundTotem: true, stashedCashInCaves: flag('no-bag'), metTala: true, survivedKael: true, metOru: true,
    salvagedCompass: true, salvagedFlare: ending === 'burn_the_bag', salvagedBattery: true, burnedCash: ending === 'burn_the_bag', timesCaptured: 0,
  },
}

const server = await createServer({
  root, configFile: false, envDir: false, cacheDir: 'node_modules/.vite-finale',
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--force_high_performance_gpu'],
  })
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: phone, isMobile: phone, reducedMotion: flag('reduced') ? 'reduce' : 'no-preference',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', r => r.request().url().startsWith(base) && !r.request().url().includes('/api/') ? r.continue() : r.abort())
  await page.addInitScript(s => localStorage.setItem('waterworld.heist.v1', s), JSON.stringify(save))
  await page.goto(`${base}?boot=1&governor=0&chute=0&place=beach&quality=${phone ? 'light' : 'full'}`, { timeout: 240000 })
  await page.waitForFunction(() => performance.getEntriesByName('ww:shown').length > 0, null, { timeout: 240000 })
  // The game's own opening title goes by first
  await page.waitForTimeout(7000)

  const open = await page.evaluate(() => window.ww.story.availableEndings())
  if (!open.includes(ending)) throw new Error(`${ending} is not open in this save. Open: ${open.join(', ') || 'none'}`)
  await page.evaluate(id => window.ww.story.finish(id), ending)
  if (!(await page.evaluate(() => window.ww.finale.active))) throw new Error(ending + ' has no played scene yet: the card came straight up')

  const shots = []
  for (const [i, s] of seconds.entries()) {
    // Close enough to the moment to save waiting, far enough back for poses and springs to settle
    await page.evaluate(to => { if (window.ww.finale.time < to) window.ww.finale.seek(to) }, s - 1.2)
    await page.waitForFunction(at => window.ww.finale.time >= at, s, { timeout: 120000, polling: 'raf' })
    const file = `${out}${name}-${String(i + 1).padStart(2, '0')}.jpg`
    shots.push({ label: s + ' s', data: (await page.screenshot({ type: 'jpeg', quality: 92, path: file })).toString('base64') })
  }

  const sheet = await (await browser.newContext()).newPage()
  const cols = Math.min(phone ? 7 : 3, shots.length)
  const picture = await sheet.evaluate(async ({ shots, cols, tile }) => {
    const pictures = await Promise.all(shots.map(async s => {
      const image = new Image()
      image.src = 'data:image/jpeg;base64,' + s.data
      await image.decode()
      return image
    }))
    const high = Math.round(tile * pictures[0].height / pictures[0].width)
    const canvas = Object.assign(document.createElement('canvas'), { width: cols * tile, height: Math.ceil(shots.length / cols) * high })
    const g = canvas.getContext('2d')
    g.font = '15px sans-serif'
    pictures.forEach((image, i) => {
      const x = (i % cols) * tile, y = Math.floor(i / cols) * high
      g.drawImage(image, x, y, tile, high)
      g.fillStyle = '#000a'
      g.fillRect(x, y, g.measureText(shots[i].label).width + 12, 22)
      g.fillStyle = '#fff'
      g.fillText(shots[i].label, x + 6, y + 16)
    })
    return canvas.toDataURL('image/jpeg', 0.9)
  }, { shots, cols, tile: phone ? 300 : 800 })
  writeFileSync(`${out}${name}-sheet.jpg`, Buffer.from(picture.split(',')[1], 'base64'))
  console.log(`${shots.length} stills and ${out}${name}-sheet.jpg`)

  if (flag('fps')) {
    const pace = await page.evaluate(async id => {
      const { finale, story } = window.ww
      finale.end()
      finale.play(id, story.getState(), () => {})
      const frames = []
      let last = performance.now()
      const begun = last
      while (performance.now() - begun < 30000) {
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        frames.push(now - last)
        last = now
      }
      frames.sort((a, b) => a - b)
      return { average: Math.round(1000 * frames.length / (last - begun)), slowest1percent: Math.round(1000 / frames[Math.floor(frames.length * 0.99)]), worstMs: Math.round(frames.at(-1)) }
    }, ending)
    console.log('Frames a second through the scene:', pace)
  }
  if (errors.length) {
    console.error('Console errors:\n' + errors.join('\n'))
    process.exitCode = 1
  }
} finally {
  await browser?.close()
  await server.close()
}
