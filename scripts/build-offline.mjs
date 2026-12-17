// Local review build. Keep the normal Vite build, PWA metadata and API unchanged.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { build } from 'vite'

const islanders = process.argv.includes('--islanders')
const reef = process.argv.includes('--reef')
const weather = process.argv.includes('--weather')
const life = process.argv.includes('--life')
if ([life, weather, reef, islanders].filter(Boolean).length > 1) throw new Error('Choose one opening view, --life, --weather, --reef or --islanders')
const destination = life ? 'review/life-local/WaterWorld-Island-Life.html'
  : weather ? 'review/weather-local/WaterWorld-Weather.html'
  : reef ? 'review/reef-local/WaterWorld-Reef.html'
  : islanders ? 'review/tribe-local/WaterWorld-Islanders.html' : 'review/WaterWorld-Island.html'
const uri = (file, type) => 'data:' + type + ';base64,' + readFileSync(file).toString('base64')
const voices = Object.fromEntries(readdirSync('public/audio/voices')
  .filter(name => name.endsWith('.mp3'))
  .map(name => [basename(name, '.mp3'), uri('public/audio/voices/' + name, 'audio/mpeg')]))

// The model imports and sky atlas use Vite's asset handling. Only absolute
// public paths and the optional conversation service need special handling.
const standalone = {
  name: 'waterworld-offline',
  enforce: 'pre',
  transform(code, id) {
    const file = id.replaceAll('\\', '/')
    if ((life || weather || reef || islanders) && file.endsWith('/src/main.ts')) {
      const start = life ? '?place=fishing' : weather ? '?place=sunset&weather=clear' : reef ? '?place=reef&hour=10' : '?cast=tala'
      const target = 'const params = new URLSearchParams(location.search)'
      if (!code.includes(target)) throw new Error('Missing startup parameters in main.ts')
      return code.replace(target, `const params = new URLSearchParams(location.search || '${start}')`)
    }
    if (file.endsWith('/src/spar.ts')) {
      return code.replace('`${import.meta.env.BASE_URL}props/spar-buoy.glb`',
        JSON.stringify(uri('public/props/spar-buoy.glb', 'model/gltf-binary')))
    }
    if (file.endsWith('/src/swimmer.ts')) {
      return code.replace("'/hands/right.glb'", JSON.stringify(uri('public/hands/right.glb', 'model/gltf-binary')))
    }
    if (file.endsWith('/src/audio.ts')) {
      return code.replace(/['"](\/audio\/[\w-]+\.mp3)['"]/g,
        (_, path) => JSON.stringify(uri('public' + path, 'audio/mpeg')))
    }
    if (file.endsWith('/src/tribe/tribe-sound.ts')) {
      return code.replace(/fetch\(.\/audio\/voices\/[^,]+,/, () => 'fetch((' + JSON.stringify(voices) + ')[name],')
    }
    if (file.endsWith('/src/ai/npc-brain.ts')) {
      return code.replace('if (Date.now() >= retryAfter)', 'if (false)')
    }
  },
}

const result = await build({
  configFile: false, envDir: false, publicDir: false, plugins: [standalone],
  build: {
    write: false, cssCodeSplit: false, modulePreload: false, assetsInlineLimit: 4_000_000,
    chunkSizeWarningLimit: 12000,
    rolldownOptions: { input: 'src/boot.ts', output: { codeSplitting: false } },
  },
})
const { output } = Array.isArray(result) ? result[0] : result
const js = output.find(f => f.type === 'chunk')?.code
const css = output.find(f => f.fileName.endsWith('.css'))?.source
if (!js || !css || output.length !== 2 || /\/api\/npc|\/audio\/|\/hands\/right\.glb|props\/spar-buoy\.glb/.test(js)) {
  throw new Error('Unexpected standalone dependencies. Check ' + output.map(f => f.fileName).join(', '))
}
const html = readFileSync('index.html', 'utf8')
  .replace(/\s*<link\b[^>]*>/g, '')
  .replace('</head>', () => '<style>' + css + '</style></head>')
  .replace('<script type="module" src="/src/boot.ts"></script>',
    () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
if (!html.includes(js.slice(0, 80))) throw new Error('Missing boot script in the standalone page')
mkdirSync(dirname(destination), { recursive: true })
writeFileSync(destination, html)
console.log('Wrote ' + destination + ' (' + (Buffer.byteLength(html) / 1e6).toFixed(2) + ' MB)')
