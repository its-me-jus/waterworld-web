// node scripts/check-expression.mjs — deterministic checks on the actual islander rigs.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envDir: false, logLevel: 'error',
  cacheDir: 'node_modules/.vite-expression', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-networking'],
  })
  const page = await browser.newPage({ viewport: { width: 450, height: 520 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort())
  for (const quality of ['full', 'light']) {
    await page.goto(base + 'scripts/tribe-lab.html' + (quality === 'light' ? '?low=1' : ''))
    await page.waitForFunction(() => window.labReady, null, { timeout: 50000 })
    const { lines, actors } = await page.evaluate(async () => {
      const { spokenLine } = await import('/src/tribe/expression.ts')
      const { THREE, rigs, ids, step } = window.lab
      const lines = [
        spokenLine('She gestures inland. [Follow me]'),
        spokenLine('He nods. “Oru.” Then "Kael!" [Welcome]', 'Oru.'),
        spokenLine('He waves.', 'Oru.'),
      ]
      const actors = ids.map(id => {
        const rig = rigs[id]
        const body = rig.root.getObjectByName('bodyMesh')
        const jaw = rig.root.getObjectByName('jaw')
        const advance = (seconds, voice = 0) => step(seconds, { ids: [id], motion: { voice, contact: true } })
        const mouth = () => ({ open: -jaw.rotation.x, smile: body.morphTargetInfluences[0], round: body.morphTargetInfluences[1] })

        // Measure both eye axes in world space, including the head tilt and individual convergence.
        rig.setPose('curious_tilt')
        rig.snapPose()
        function gaze(y) {
          const target = rig.root.position.clone().add(new THREE.Vector3(0.55, y, -2))
          rig.lookAt(target)
          advance(1)
          return ['eyeL', 'eyeR'].map(name => {
            const eye = rig.root.getObjectByName(name)
            const toward = target.clone().sub(eye.getWorldPosition(new THREE.Vector3()))
            const axis = new THREE.Vector3(0, 0, -1).transformDirection(eye.matrixWorld)
            return { error: THREE.MathUtils.radToDeg(axis.angleTo(toward)), pitch: axis.y }
          })
        }
        const standing = gaze(1.62)
        const crouched = gaze(1.05)
        rig.setPose('idle')
        rig.snapPose()
        advance(0.1, 1)
        const voiced = mouth()
        advance(0.35)
        const silent = mouth()
        rig.react('accept_offer', lines[1])
        advance(0.24)
        const vowel = mouth()
        advance(0.42, 1)
        const friendly = mouth()
        rig.snapPose()
        advance(1 / 60)
        const reset = mouth()
        const morphs = body.geometry.morphAttributes.position.map(attr => attr.array.some(x => Math.abs(x) > 0.001))
        return { id, standing, crouched, voiced, silent, vowel, friendly, reset, morphs }
      })
      return { lines, actors }
    })
    assert.deepEqual(lines, ['', 'Oru. Kael!', 'Oru.'])
    assert.deepEqual(actors.map(a => a.id).sort(), ['kael', 'oru', 'tala'])
    for (const a of actors) {
      const who = quality + ' ' + a.id
      // Natural glances deliberately shift fixation by up to ~2.6 degrees.
      const error = Math.max(...[...a.standing, ...a.crouched].map(eye => eye.error))
      assert.ok(error < 3.5, who + ' gaze error in degrees ' + error)
      assert.ok(a.crouched.every((eye, i) => eye.pitch < a.standing[i].pitch - 0.12), who + ' lost crouched target')
      assert.deepEqual(a.morphs, [true, true], who + ' missing facial geometry')
      assert.ok(a.voiced.open > 0.2 && a.silent.open < 0.03, who + ' jaw did not follow audio')
      assert.ok(a.vowel.round > 0.35 && a.vowel.open > 0.06, who + ' missed rounded vowel')
      assert.ok(a.friendly.smile > a.silent.smile + 0.5 && a.friendly.open > 0.2, who + ' missed talking smile')
      for (const key of ['open', 'smile', 'round']) {
        assert.ok(Math.abs(a.reset[key] - a.silent[key]) < 0.01, who + ' retained ' + key + ' after snap')
      }
      console.log(who, 'passed, max eye error', error.toFixed(2), 'degrees')
    }
    assert.deepEqual(errors, [])
  }
} finally {
  await browser?.close()
  await server.close()
}
