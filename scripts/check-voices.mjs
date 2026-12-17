// Compare facial cues against audio rendered entirely offline in Chrome.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envDir: false,
  cacheDir: 'node_modules/.vite-voices', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  })
  const page = await browser.newPage()
  await page.route('**/*', r => r.request().url() === base ? r.fulfill({ contentType: 'text/html', body: '<body>' })
    : r.request().url().startsWith(base) ? r.continue() : r.abort())
  await page.goto(base)
  for (const rate of [44100, 48000]) {
    const probes = await page.evaluate(async rate => {
      const { VOICES, bankJobs, createEngine, prepareVoiceFile } = await import('/src/tribe/tribe-sound.ts')
      const { VOICE_FILES } = await import('/src/tribe/voice-files.ts')
      const ctx = new OfflineAudioContext(1, rate * 50, rate)
      const { banks, jobs } = bankJobs(ctx, true)
      jobs.forEach(build => build())
      const engine = createEngine(ctx, ctx.destination, banks)
      const [kael, tala] = engine.people
      engine.knock(kael, true, 0)
      engine.step(kael, 'sand', 1, 0, 1, 0)
      if (engine.say(tala, 'tala-laugh', 0, 0)) throw Error('Shot cap bypassed')
      const clips = []
      let start = 1
      for (const bank of ['fallback', 'recorded']) {
        for (const who of engine.people) for (const name of VOICES[who.id]) {
          if (bank === 'recorded') {
            if (!VOICE_FILES.includes(name)) continue
            const res = await fetch('/audio/voices/' + name + '.mp3')
            banks.voices[name] = prepareVoiceFile(ctx, await ctx.decodeAudioData(await res.arrayBuffer()))
          }
          if (!engine.say(who, name, start, Infinity)) throw Error(name + ' dropped')
          const stop = start + banks.voices[name].duration / 0.97
          clips.push({ who, start, stop, label: bank + ' ' + name })
          start = stop + 0.12
        }
      }
      // Probe before rendering, when all takes are still scheduled. The
      // first bank must remain in sync even after the second replaces it.
      const points = []
      for (let t = 0; t < start; t += 0.01) {
        const clip = clips.find(c => t >= c.start && t < c.stop)
        for (const who of engine.people) {
          const v = engine.voiceLevel(who.id, t)
          if (!(v >= 0 && v <= 1)) throw Error('Invalid opening')
          if (clip?.who === who) points.push({ t, v, label: clip.label })
          else if (v !== 0) throw Error('Unexpected motion from ' + who.id + ' at ' + t)
        }
      }
      const audio = (await ctx.startRendering()).getChannelData(0)
      return clips.map(({ label }) => {
        let jaw = 0, sound = 0, dot = 0
        for (const { t, v, label: id } of points) {
          if (id !== label) continue
          let e = 0
          for (let i = Math.round((t - 0.02) * rate); i < Math.round((t + 0.02) * rate); i++) e += audio[i] ** 2
          jaw += v * v
          sound += e
          dot += Math.sqrt(e) * v
        }
        return { label, alignment: dot / Math.sqrt(jaw * sound) }
      })
    }, rate)
    for (const p of probes) assert(p.alignment > 0.87, JSON.stringify(p))
    console.log(rate, probes.length, 'clips aligned. Lowest envelope match', Math.min(...probes.map(p => p.alignment)))
  }
} finally {
  await browser?.close()
  await server.close()
}
