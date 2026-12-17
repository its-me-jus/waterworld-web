// node scripts/check-shoals.mjs — warm a real school, pass through it, then leave.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envDir: false, logLevel: 'error',
  cacheDir: 'node_modules/.vite-shoals', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
  })
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 700)) })
  await page.route('**/*', r => r.request().url() === base ? r.fulfill({ contentType: 'text/html', body: '<body>' })
    : r.request().url().startsWith(base) ? r.continue() : r.abort())
  await page.goto(base)
  for (const lowPower of [true, false]) {
    const r = await page.evaluate(async lowPower => {
      const { createLagoonLife } = await import('/src/lagoon.ts')
      const { createReefGardens, reefEntry } = await import('/src/reef-garden.ts')
      const { setShelter, sampleOcean, oceanState } = await import('/src/waves.ts')
      const { DETAIL_LAYER } = await import('/src/quality.ts')
      const T = await import('/node_modules/three/build/three.module.js')
      const scene = new T.Scene()
      const camera = new T.PerspectiveCamera(66, 16 / 9, 0.05, 200)
      camera.layers.enable(DETAIL_LAYER)
      camera.position.set(reefEntry.x, -2.5, reefEntry.z)
      camera.rotation.set(reefEntry.pitch, reefEntry.yaw, 0, 'YXZ')
      const phone = camera.clone()
      phone.aspect = 430 / 932
      phone.fov = 96
      phone.updateProjectionMatrix()
      phone.updateMatrixWorld()
      let dry = false
      const heightAt = (x, z) => dry ? 1 : -4.25 + Math.sin(x * 0.28) * Math.cos(z * 0.4) * 0.58
      const banks = createReefGardens(new T.Scene(), heightAt, lowPower)
      const { top: reefTop, schools: gardens } = banks
      const reef = gardens[0]
      const opts = { beach: new T.Vector3(773, 1, -523), wreck: new T.Vector3(685, 1, -588), heightAt, reefTop, lowPower, gardens }
      const a = createLagoonLife(scene, opts)
      const b = createLagoonLife(new T.Scene(), opts)
      setShelter(980, -680, 430, 800)
      scene.background = new T.Color('#14738b')
      scene.fog = new T.FogExp2(0x0c5c6b, 0.019)
      const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
      renderer.toneMapping = T.ACESFilmicToneMapping
      renderer.toneMappingExposure = 0.83
      renderer.setSize(960, 540)
      document.body.replaceChildren(renderer.domElement)
      const sun = new T.DirectionalLight(0xfff4dc, 5.6)
      sun.position.set(3, 5, 2)
      scene.add(sun, new T.HemisphereLight(0x91d3e5, 0x186378, 1.16))
      const hero = camera.position.clone()
      const left = camera.clone()
      const m = new T.Matrix4(), n = new T.Matrix4()
      const worms = banks.group.getObjectByName('Christmas tree worms')
      const polyps = banks.group.getObjectByName('Fluorescent polyps')
      const crowns = worms.geometry.attributes.plumeState
      const observer = camera.clone()
      worms.getMatrixAt(0, m)
      observer.position.setFromMatrixPosition(m)
      for (let i = 0; i < 6; i++) banks.update(1 / 30, i / 30, observer, 0, true, 1)
      if (crowns.getX(0) !== 0 || polyps.visible) throw new Error('Worm failed to withdraw or daylight glow leaked')
      observer.position.copy(hero)
      banks.update(1 / 30, 0.7, observer, 1, true, 1)
      if (crowns.getX(0) !== 0 || !polyps.visible) throw new Error('Worm surfaced too early or night glow missing')
      for (let i = 0; i < 120; i++) banks.update(1 / 30, 1 + i / 30, observer, 1, true, 1)
      if (crowns.getX(0) !== 1) throw new Error('Worm failed to emerge after retreat')
      let apart = 0, rejoined = 0, endangered = 0, maxBurst = 0, active = 0, framed = 0, portrait = 0, overCoral = 0
      const dt = 1 / 30
      const point = new T.Vector3()
      for (let frame = 0; frame < 300; frame++) {
        const t = frame * dt
        oceanState.tide = 0.72 * Math.sin(t * 0.76)
        const f = T.MathUtils.smoothstep(t, 0, 1.5) - T.MathUtils.smoothstep(t, 2.5, 3.5)
        camera.position.lerpVectors(hero, new T.Vector3(reef.x, -2.35, reef.z), f)
        a.update(dt, t, camera, 1)
        b.update(dt, t, left, 1)
        if (!frame) renderer.render(scene, camera)
        for (let i = 0; i < a.count; i++) {
          a.fish.getMatrixAt(i, m)
          const [x, y, z] = m.elements.slice(12, 15)
          if (!m.elements.every(Number.isFinite)) throw new Error('non-finite fish pose')
          if (m.elements[0] === 0 && m.elements[1] === 0 && m.elements[2] === 0) continue
          const top = reefTop(x, z)
          if (Number.isFinite(top)) overCoral++
          if (y < Math.max(top, heightAt(x, z)) + 0.24 || y > sampleOcean(x, z, t).y - 0.24) endangered++
          if (Math.hypot(x - reef.x, z - reef.z) >= 5) continue
          if (!frame) {
            active++
            point.set(x, y, z).project(camera)
            if (Math.abs(point.x) < 0.88 && Math.abs(point.y) < 0.88 && point.z < 1) framed++
            point.set(x, y, z).project(phone)
            if (Math.abs(point.x) < 0.88 && Math.abs(point.y) < 0.88 && point.z < 1) portrait++
          }
          b.fish.getMatrixAt(i, n)
          const shift = Math.hypot(x - n.elements[12], z - n.elements[14])
          if (frame === 65) apart += shift
          if (frame === 299) rejoined += shift
          maxBurst = Math.max(maxBurst, a.fish.geometry.attributes.aSwim.getZ(i))
        }
      }
      // No disappearance or sudden jump as daylight passes through twilight.
      let maxTurn = 0
      for (let frame = 0; frame <= 60; frame++) {
        a.fish.getMatrixAt(a.count - 1, m)
        a.update(dt, 10 + frame * dt, camera, 1 - frame / 60)
        a.fish.getMatrixAt(a.count - 1, n)
        if (!a.fish.visible) throw new Error('School disappeared at dusk')
        maxTurn = Math.max(maxTurn, Math.hypot(n.elements[12] - m.elements[12], n.elements[14] - m.elements[14]))
      }
      if (maxTurn > 0.09) throw new Error('Fish jumped at dusk')
      dry = true
      a.update(dt, 13, camera, 1)
      const exposed = Array.from({ length: a.count }, (_, i) => {
        a.fish.getMatrixAt(i, m)
        return m.determinant()
      }).some(Boolean)
      camera.position.set(0, 0, 0)
      a.update(dt, 14, camera, 1)
      return { count: a.count, active, framed, portrait, overCoral, apart: apart / active, rejoined: rejoined / active,
        exposed, endangered, maxBurst, distant: a.fish.visible, calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles }
    }, lowPower)
    assert.deepEqual(errors, [])
    assert.equal(r.calls, 1)
    assert.ok(r.count <= (lowPower ? 84 : 144))
    assert.ok(r.triangles <= (lowPower ? 11000 : 30000))
    assert.ok(r.framed >= 8 && r.framed === r.active)
    assert.ok(r.portrait >= r.active * 0.66)
    assert.ok(r.overCoral > 0)
    assert.equal(r.endangered, 0)
    assert.equal(r.exposed, false)
    assert.equal(r.distant, false)
    assert.ok(r.apart > 0.48 && r.maxBurst > 0.55 && r.rejoined < 0.01)
    console.log(lowPower ? 'light' : 'full', r)
  }
} finally {
  await browser?.close()
  await server.close()
}
