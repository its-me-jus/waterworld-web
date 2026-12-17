/**
 * Live ocean sound: procedural water + weather + footsteps, with optional
 * offline-baked beds/SFX under `/audio/`.
 *
 * Reactive layers (crossfades, splash, bubbles, vitals, thunder timing, stride
 * hits) are synthesised in Web Audio every frame. If Lyria/ElevenLabs MP3s
 * exist they layer underneath; missing files fail soft so the procedural bed
 * still runs.
 *
 * Browsers refuse AudioContext until a user gesture — `unlock` is bound to the
 * first pointer/key/touch event (and again when pointer-lock engages).
 */

import { isLowPowerDevice } from './input'
import { createMovementFoley, crossedPhase, plantedFoot } from './foley'

const damp = (current: number, target: number, lambda: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-lambda * dt))

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

export type AudioGround = 'water' | 'sand' | 'wet-sand' | 'rock' | 'scrub'

export type AudioFrame = {
  dt: number
  submersion: number
  depth: number
  heave: number
  storm: number
  rain: number
  /** 0 open water … 1 standing in the wash / on the beach lip. */
  shore: number
  onLand: boolean
  /** swim ⇄ walk — enter/exit water fire on this flip. */
  mode: 'swim' | 'walk'
  walking: boolean
  moving: number
  speed: number
  /** Stride / stroke phase — footfalls fire on rising zero-crossings ashore. */
  stroke: number
  ground: AudioGround
  /** Climate lightning residual (visual); thunder one-shot is separate. */
  lightning: number
  /** One-shot clap intensity this frame (0 most of the time). */
  thunder: number
  /** Bearing relative to the listener when the sound arrives, and range in metres. */
  thunderPan?: number
  thunderDistance?: number
  /**
   * Climate daylight, 0 clear night … 1 noon. Only the quiet music bed reads
   * it; left out, the bed stays on its daytime pick.
   */
  grounded?: boolean
  waterDepth?: number
  daylight?: number
  /** How far the listener is inside the roofed tidal chamber. */
  chamber?: number
}

/** Very quiet Lyria beds under the sea sound. Storm-bed is deliberately not
 *  here — the world goes silent of music in a storm, so it is never fetched. */
const MUSIC_URLS = {
  surface: '/audio/surface-bed.mp3',
  shore: '/audio/shore-bed.mp3',
  under: '/audio/underwater-bed.mp3',
} as const
type MusicKey = keyof typeof MUSIC_URLS
/** Peak level of a single bed on its own bus (the sea wash sits around 0.4). */
const MUSIC_LEVEL = 0.07
/** Crossfade rate (1/seconds) — about a 6 s time constant, ~20 s to settle. */
const MUSIC_FADE = 0.17

/** Skip the ~2 MB of music on phones, small screens, data saver and slow links. */
function musicAllowed() {
  if (isLowPowerDevice()) return false
  const conn = (
    navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }
  ).connection
  if (conn?.saveData) return false
  if (conn?.effectiveType && /^(slow-2g|2g|3g)$/.test(conn.effectiveType)) return false
  return true
}

function noiseBuffer(ctx: AudioContext, seconds = 3) {
  const length = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch)
    let last = 0
    for (let i = 0; i < length; i++) {
      // Brown-ish noise — closer to water/wind than white
      const white = Math.random() * 2 - 1
      last = (last + 0.02 * white) / 1.02
      data[i] = last * 3.5
    }
  }
  return buffer
}

function startNoise(ctx: AudioContext, buffer: AudioBuffer, dest: AudioNode) {
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.loop = true
  const gain = ctx.createGain()
  gain.gain.value = 0
  src.connect(gain)
  gain.connect(dest)
  src.start(0)
  return { src, gain }
}

async function tryLoadSample(ctx: AudioContext, url: string) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    // The dev server's SPA fallback answers missing files with index.html —
    // without this gate we try to decode markup and boot() rejects, which
    // leaves `ready` false and kills the whole procedural layer too
    const type = res.headers.get('content-type') ?? ''
    if (!type.startsWith('audio')) return null
    return await ctx.decodeAudioData(await res.arrayBuffer())
  } catch {
    return null
  }
}

function startBed(ctx: AudioContext, buffer: AudioBuffer, dest: AudioNode) {
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.loop = true
  const gain = ctx.createGain()
  gain.gain.value = 0
  src.connect(gain)
  gain.connect(dest)
  src.start(0)
  return { src, gain }
}

function playBuffer(
  ctx: AudioContext,
  master: AudioNode,
  buffer: AudioBuffer,
  opts: { gain?: number; playbackRate?: number; filterFreq?: number; filterQ?: number } = {},
) {
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.playbackRate.value = opts.playbackRate ?? 1
  let node: AudioNode = src
  if (opts.filterFreq) {
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = opts.filterFreq
    filter.Q.value = opts.filterQ ?? 0.8
    src.connect(filter)
    node = filter
  }
  const gain = ctx.createGain()
  gain.gain.value = opts.gain ?? 0.5
  node.connect(gain)
  gain.connect(master)
  src.start(0)
  return src
}

export function createOceanAudio() {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let ambientBus: GainNode | null = null
  let weatherBus: GainNode | null = null
  let foleyBus: GainNode | null = null
  let caveEcho: GainNode | null = null
  let lastChamber = 0
  let lastEcho = 0
  let movement: ReturnType<typeof createMovementFoley> | null = null
  let ready = false
  let unlocking: Promise<void> | null = null

  // Procedural ocean chain
  let surfaceNoise: { gain: GainNode } | null = null
  let underNoise: { gain: GainNode } | null = null
  let bobNoise: { gain: GainNode } | null = null
  let shoreNoise: { gain: GainNode } | null = null
  let rainNoise: { gain: GainNode } | null = null
  let windNoise: { gain: GainNode } | null = null
  let landNoise: { gain: GainNode } | null = null
  let surfaceFilter: BiquadFilterNode | null = null
  let underFilter: BiquadFilterNode | null = null
  let bobFilter: BiquadFilterNode | null = null
  let shoreFilter: BiquadFilterNode | null = null
  let rainFilter: BiquadFilterNode | null = null
  let windFilter: BiquadFilterNode | null = null
  let landFilter: BiquadFilterNode | null = null
  let underRumble: OscillatorNode | null = null
  let rumbleGain: GainNode | null = null
  let bubbleTimer = 0
  let chirpTimer = 18 + Math.random() * 20

  // Optional baked beds / one-shots
  let shoreLapBed: { gain: GainNode } | null = null
  let rainBed: { gain: GainNode } | null = null
  let windBed: { gain: GainNode } | null = null
  let heavySurfBed: { gain: GainNode } | null = null
  const samples: Partial<Record<string, AudioBuffer>> = {}

  let seaWeight = 1

  // Quiet in-world music bed (lazy, post-gesture, desktop only)
  let musicBus: GainNode | null = null
  let musicTone: BiquadFilterNode | null = null
  const music: Partial<Record<MusicKey, { gain: GainNode }>> = {}
  const gMusic: Record<MusicKey, number> = { surface: 0, shore: 0, under: 0 }
  let musicStarted = false

  // Parachute wind rush — level is set from outside, applied once the graph exists
  let windRushLevel = 0
  let windRushGain: GainNode | null = null
  let gWindRush = 0

  // Tab hidden → suspend the context so nothing runs in the background
  let hiddenSuspend = false

  let headUnder = false
  let lastSub = 0
  let lastMode: 'swim' | 'walk' | null = null
  let splashCool = 0
  let enterCool = 0
  let exitCool = 0
  let diveCool = 0
  let breachCool = 0
  let strokeSplashCool = 0
  let resumeCool = 0
  let lastStroke = 0
  let footCool = 0
  let earMuffle = 0
  let earFilter: BiquadFilterNode | null = null
  let wetFromExit = 0

  let gSurface = 0
  let gUnder = 0
  let gBob = 0
  let gShore = 0
  let gRain = 0
  let gWind = 0
  let gLand = 0
  let gMaster = 0
  let gHeavySurf = 0
  let underCutoff = 900

  async function boot() {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    ctx = new AC()
    void ctx.resume() // resume inside the initiating gesture, before any downloads
    master = ctx.createGain()
    master.gain.value = 0
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -6
    limiter.knee.value = 9
    limiter.ratio.value = 8
    limiter.attack.value = 0.003
    limiter.release.value = 0.18
    master.connect(limiter).connect(ctx.destination)

    ambientBus = ctx.createGain()
    ambientBus.gain.value = 1
    // Ear-pressure muffling after a dive — ambient ducks through a lowpass
    earFilter = ctx.createBiquadFilter()
    earFilter.type = 'lowpass'
    earFilter.frequency.value = 18000
    earFilter.Q.value = 0.5
    ambientBus.connect(earFilter)
    earFilter.connect(master)
    weatherBus = ctx.createGain()
    weatherBus.gain.value = 1
    weatherBus.connect(master)
    foleyBus = ctx.createGain()
    foleyBus.gain.value = 1
    foleyBus.connect(master)
    // An early reflection and a short, dark tail. Only sounds made inside
    // the chamber feed the delay, including the swimmer's own strokes.
    caveEcho = ctx.createGain()
    caveEcho.gain.value = 0
    const delay = ctx.createDelay(0.5)
    delay.delayTime.value = 0.145
    const stone = ctx.createBiquadFilter()
    stone.type = 'lowpass'
    stone.frequency.value = 2150
    const decay = ctx.createGain()
    decay.gain.value = 0.36
    foleyBus.connect(caveEcho).connect(delay).connect(stone).connect(master)
    stone.connect(decay).connect(delay)
    movement = createMovementFoley(ctx, foleyBus)

    const noise = noiseBuffer(ctx, 4)

    // —— surface wash ————————————————————————————————
    surfaceFilter = ctx.createBiquadFilter()
    surfaceFilter.type = 'bandpass'
    surfaceFilter.frequency.value = 780
    surfaceFilter.Q.value = 0.55
    surfaceFilter.connect(ambientBus)
    surfaceNoise = startNoise(ctx, noise, surfaceFilter)

    // —— close-mic bob / ear water ————————————————————
    bobFilter = ctx.createBiquadFilter()
    bobFilter.type = 'lowpass'
    bobFilter.frequency.value = 420
    bobFilter.Q.value = 0.8
    bobFilter.connect(ambientBus)
    bobNoise = startNoise(ctx, noise, bobFilter)

    // —— underwater hush ——————————————————————————————
    underFilter = ctx.createBiquadFilter()
    underFilter.type = 'lowpass'
    underFilter.frequency.value = 900
    underFilter.Q.value = 0.6
    underFilter.connect(ambientBus)
    underNoise = startNoise(ctx, noise, underFilter)

    rumbleGain = ctx.createGain()
    rumbleGain.gain.value = 0
    rumbleGain.connect(ambientBus)
    underRumble = ctx.createOscillator()
    underRumble.type = 'sine'
    underRumble.frequency.value = 42
    underRumble.connect(rumbleGain)
    underRumble.start(0)

    // —— shoreline lap (close waterline character) ——————
    shoreFilter = ctx.createBiquadFilter()
    shoreFilter.type = 'bandpass'
    shoreFilter.frequency.value = 520
    shoreFilter.Q.value = 0.7
    shoreFilter.connect(ambientBus)
    shoreNoise = startNoise(ctx, noise, shoreFilter)

    // —— rain hiss ————————————————————————————————————
    rainFilter = ctx.createBiquadFilter()
    rainFilter.type = 'highpass'
    rainFilter.frequency.value = 1800
    rainFilter.Q.value = 0.4
    rainFilter.connect(weatherBus)
    rainNoise = startNoise(ctx, noise, rainFilter)

    // —— storm wind ———————————————————————————————————
    windFilter = ctx.createBiquadFilter()
    windFilter.type = 'bandpass'
    windFilter.frequency.value = 320
    windFilter.Q.value = 0.45
    windFilter.connect(weatherBus)
    windNoise = startNoise(ctx, noise, windFilter)

    // —— inland hush: soft canopy / leaf bed (hills, not beach) ————
    // Kept very quiet on purpose — the island can stay contemplative.
    landFilter = ctx.createBiquadFilter()
    landFilter.type = 'bandpass'
    landFilter.frequency.value = 2100
    landFilter.Q.value = 0.55
    landFilter.connect(ambientBus)
    landNoise = startNoise(ctx, noise, landFilter)

    // —— parachute wind rush: air past the canopy ————————————————
    // Band-passed noise whose level and colour drift on two slow, unrelated
    // gusts. Silent (gain 0) until setWindRush() raises it.
    {
      const rushFilter = ctx.createBiquadFilter()
      rushFilter.type = 'bandpass'
      rushFilter.frequency.value = 620
      rushFilter.Q.value = 0.5
      const rushSoft = ctx.createBiquadFilter()
      rushSoft.type = 'lowpass'
      rushSoft.frequency.value = 2600
      rushSoft.Q.value = 0.3
      const gust = ctx.createGain()
      gust.gain.value = 0.72
      windRushGain = ctx.createGain()
      windRushGain.gain.value = 0
      rushFilter.connect(rushSoft)
      rushSoft.connect(gust)
      gust.connect(windRushGain)
      windRushGain.connect(weatherBus)
      startNoise(ctx, noise, rushFilter).gain.gain.value = 1
      const lfo = (hz: number, depth: number, target: AudioParam) => {
        const osc = ctx!.createOscillator()
        osc.frequency.value = hz
        const amt = ctx!.createGain()
        amt.gain.value = depth
        osc.connect(amt)
        amt.connect(target)
        osc.start(0)
      }
      lfo(0.13, 0.2, gust.gain)
      lfo(0.37, 0.08, gust.gain)
      lfo(0.09, 260, rushFilter.frequency)
      lfo(0.23, 120, rushFilter.frequency)
    }

    // —— music bed bus ————————————————————————————————————
    musicBus = ctx.createGain()
    musicBus.gain.value = 1
    musicTone = ctx.createBiquadFilter()
    musicTone.type = 'lowpass'
    musicTone.frequency.value = 7000
    musicTone.Q.value = 0.4
    musicBus.connect(musicTone)
    musicTone.connect(master)

    // Optional beds / one-shots (generated offline — fail soft)
    const urls: [string, string][] = [
      ['rainBed', '/audio/rain.mp3'],
      ['windBed', '/audio/wind.mp3'],
      ['heavySurf', '/audio/heavy-surf.mp3'],
      ['splash', '/audio/splash.mp3'],
      ['enter', '/audio/enter-water.mp3'],
      ['exit', '/audio/exit-water.mp3'],
      ['dive', '/audio/dive.mp3'],
      ['breach', '/audio/breach.mp3'],
      ['thunder', '/audio/thunder.mp3'],
      ['bush', '/audio/bush-rustle.mp3'],
      ['shoreLap', '/audio/shore-lap.mp3'],
    ]
    ready = true // optional downloads must never hold the live mix hostage
    const loaded = await Promise.all(urls.map(async ([key, url]) => [key, await tryLoadSample(ctx!, url)] as const))
    for (const [key, buf] of loaded) {
      if (!buf) continue
      if (key === 'rainBed') rainBed = startBed(ctx, buf, weatherBus)
      else if (key === 'windBed') windBed = startBed(ctx, buf, weatherBus)
      else if (key === 'heavySurf') heavySurfBed = startBed(ctx, buf, ambientBus)
      else if (key === 'shoreLap') {
        samples.shoreLap = buf
        shoreLapBed = startBed(ctx, buf, ambientBus)
      } else samples[key] = buf
    }

    ready = true
    void loadMusic()
  }

  /**
   * Fetch the Lyria beds one at a time after everything else is up, so they
   * never compete with the SFX for bandwidth. Failure just means no music.
   */
  async function loadMusic() {
    if (musicStarted || !ctx || !musicBus || !musicAllowed()) return
    musicStarted = true
    const order: MusicKey[] = ['surface', 'shore', 'under']
    for (const key of order) {
      if (!ctx || !musicBus) return
      const buf = await tryLoadSample(ctx, MUSIC_URLS[key])
      if (!buf || !ctx || !musicBus) continue
      music[key] = startBed(ctx, buf, musicBus)
    }
  }

  function onVisibility() {
    if (!ctx) return
    if (document.hidden) {
      if (ctx.state === 'running') {
        hiddenSuspend = true
        void ctx.suspend()
      }
    } else if (hiddenSuspend) {
      hiddenSuspend = false
      void ctx.resume()
    }
  }

  /**
   * Gentle rushing wind for a parachute descent: 0 off … 1 full. Safe to call
   * at any time, including before the first click — the level is held and
   * eased in once sound is running.
   */
  function setWindRush(level: number) {
    windRushLevel = Number.isFinite(level) ? clamp01(level) : 0
  }

  function unlock() {
    if (ctx?.state === 'suspended') void ctx.resume()
    if (ready || unlocking) return unlocking ?? Promise.resolve()
    unlocking = boot()
      .then(async () => {
        if (ctx?.state === 'suspended') await ctx.resume()
      })
      .catch((err) => {
        console.warn('[audio]', err)
        unlocking = null
      })
    return unlocking
  }

  function bindUnlock() {
    const once = () => {
      void unlock()
      window.removeEventListener('pointerdown', once)
      window.removeEventListener('keydown', once)
      window.removeEventListener('touchstart', once)
    }
    window.addEventListener('pointerdown', once, { passive: true })
    window.addEventListener('keydown', once)
    window.addEventListener('touchstart', once, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
  }

  function noiseBurst(
    dest: AudioNode,
    opts: {
      duration: number
      gain: number
      freq: number
      q?: number
      type?: BiquadFilterType
      brown?: number
    },
  ) {
    if (!ctx) return
    const length = Math.floor(ctx.sampleRate * opts.duration)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    const brown = opts.brown ?? 0.04
    for (let i = 0; i < length; i++) {
      const t = i / length
      const env = Math.exp(-t * (2.8 + (1 - opts.gain) * 4)) * (1 - t * 0.25)
      const white = Math.random() * 2 - 1
      last = (last + brown * white) / (1 + brown)
      data[i] = last * 4.2 * env
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = opts.type ?? 'bandpass'
    filter.frequency.value = opts.freq
    filter.Q.value = opts.q ?? 0.7
    const gain = ctx.createGain()
    gain.gain.value = opts.gain
    src.connect(filter)
    filter.connect(gain)
    gain.connect(dest)
    src.start(0)
  }

  function toneWhoomp(dest: AudioNode, intensity: number, startHz: number, endHz: number, dur = 0.35) {
    if (!ctx) return
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(startHz, now)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), now + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, now)
    g.gain.exponentialRampToValueAtTime(0.55 * intensity, now + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    osc.connect(g)
    g.connect(dest)
    osc.start(now)
    osc.stop(now + dur + 0.05)
  }

  function bubbleCascade(dest: AudioNode, intensity: number, count = 6) {
    if (!ctx) return
    const now = ctx.currentTime
    for (let i = 0; i < count; i++) {
      const at = now + i * (0.04 + Math.random() * 0.06)
      const duration = 0.06 + Math.random() * 0.1
      const length = Math.floor(ctx.sampleRate * duration)
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      const freq = 350 + Math.random() * 1100
      for (let n = 0; n < length; n++) {
        const t = n / ctx.sampleRate
        data[n] = Math.sin(2 * Math.PI * freq * t * (1 + t * 3)) * Math.exp(-t * 30) * 0.35
      }
      const src = ctx.createBufferSource()
      src.buffer = buffer
      const g = ctx.createGain()
      g.gain.value = (0.12 + Math.random() * 0.14) * intensity
      src.connect(g)
      g.connect(dest)
      src.start(at)
    }
  }

  /** Soft water leaving skin — brown noise ticks, never tonal (tones read as lasers). */
  function waterShed(dest: AudioNode, intensity: number) {
    if (!ctx) return
    noiseBurst(dest, {
      duration: 0.35,
      gain: 0.18 * intensity,
      freq: 1100,
      q: 0.4,
      type: 'bandpass',
      brown: 0.07,
    })
    // A couple of soft wet ticks — filtered noise pops, not sine beeps
    const now = ctx.currentTime
    for (let i = 0; i < 3; i++) {
      const at = now + 0.08 + i * 0.11
      const length = Math.floor(ctx.sampleRate * 0.04)
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let n = 0; n < length; n++) {
        const t = n / length
        data[n] = (Math.random() * 2 - 1) * Math.exp(-t * 18) * 0.5
      }
      const src = ctx.createBufferSource()
      src.buffer = buffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = 700 + Math.random() * 500
      filter.Q.value = 1.2
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(0.1 * intensity * (1 - i * 0.25), at + 0.005)
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05)
      src.connect(filter)
      filter.connect(g)
      g.connect(dest)
      src.start(at)
    }
  }

  type WaterMoment = 'splash' | 'enter' | 'exit' | 'dive' | 'breach' | 'wade' | 'stroke'

  function playWaterMoment(kind: WaterMoment, intensity = 0.7, storm = 0) {
    if (!ctx || !master) return
    const dest = foleyBus ?? master
    const i = clamp01(intensity + storm * 0.15)

    const sampleKey =
      kind === 'enter'
        ? 'enter'
        : kind === 'exit'
          ? 'exit'
          : kind === 'dive'
            ? 'dive'
            : kind === 'breach'
              ? 'breach'
              : kind === 'splash' || kind === 'wade' || kind === 'stroke'
                ? 'splash'
                : null
    if (sampleKey && samples[sampleKey]) {
      const rate =
        kind === 'dive'
          ? 0.82 + Math.random() * 0.1
          : kind === 'breach'
            ? 1.05 + Math.random() * 0.12
            : kind === 'exit'
              ? 0.95 + Math.random() * 0.1
              : kind === 'stroke'
                ? 1.15 + Math.random() * 0.2
                : 0.9 + Math.random() * 0.18
      playBuffer(ctx, dest, samples[sampleKey]!, {
        gain: (kind === 'stroke' ? 0.22 : kind === 'wade' ? 0.28 : 0.5) * i,
        playbackRate: rate,
      })
    }

    if (kind === 'enter') {
      // Body hits the wash — heavy mid splash + low shove + bubble rush
      if (!samples.enter) {
        noiseBurst(dest, { duration: 0.7, gain: 0.7 * i, freq: 520 + storm * 180, q: 0.55, brown: 0.035 })
        noiseBurst(dest, { duration: 0.45, gain: 0.35 * i, freq: 1400, q: 0.5, type: 'highpass', brown: 0.06 })
      }
      toneWhoomp(dest, i * 0.85, 160, 38, 0.42)
      bubbleCascade(dest, i, 8 + Math.floor(storm * 4))
      earMuffle = Math.max(earMuffle, 0.35 + i * 0.25)
      wetFromExit = 0
    } else if (kind === 'exit') {
      // Climbing out — one shed of water, then bare feet take over. No drip loop.
      if (!samples.exit) {
        noiseBurst(dest, { duration: 0.45, gain: 0.32 * i, freq: 680, q: 0.55, brown: 0.045 })
      }
      waterShed(dest, i * 0.7)
      earMuffle = 0
      wetFromExit = 0
    } else if (kind === 'dive') {
      // Head goes under — pressure whoomp, muffling, bubbles in the ear
      if (!samples.dive) {
        noiseBurst(dest, { duration: 0.5, gain: 0.55 * i, freq: 380, q: 0.8, brown: 0.03 })
      }
      toneWhoomp(dest, i, 95, 28, 0.5)
      bubbleCascade(dest, i * 1.1, 10)
      earMuffle = Math.max(earMuffle, 0.75 + i * 0.25)
    } else if (kind === 'breach') {
      // Burst back to air — splash + brief shed, no laser drips
      if (!samples.breach) {
        noiseBurst(dest, { duration: 0.55, gain: 0.65 * i, freq: 720 + storm * 200, q: 0.55, brown: 0.035 })
      }
      toneWhoomp(dest, i * 0.55, 200, 55, 0.22)
      waterShed(dest, i * 0.55)
      bubbleCascade(dest, i * 0.55, 4)
      earMuffle = 0
      wetFromExit = 0
    } else if (kind === 'wade') {
      if (!samples.splash) {
        noiseBurst(dest, { duration: 0.22, gain: 0.28 * i, freq: 640, q: 0.9, brown: 0.05 })
      }
    } else if (kind === 'stroke') {
      if (!samples.splash) {
        noiseBurst(dest, { duration: 0.18, gain: 0.18 * i, freq: 900, q: 0.7, brown: 0.055 })
      }
      if (Math.random() > 0.55) bubbleCascade(dest, i * 0.35, 2)
    } else {
      // generic splash
      if (!samples.splash) {
        noiseBurst(dest, { duration: 0.55, gain: 0.55 * i, freq: 650 + i * 400, q: 0.7, brown: 0.035 })
      }
    }
  }

  /** Distant→close thunder clap after a lightning flash. */
  function playThunder(intensity: number, pan: number, distance: number, submerged: number) {
    if (!ctx || !master || intensity <= 0) return
    // Roll off the crack over long distances. A dive in the gap between
    // flash and clap leaves a muted rumble through the water.
    const far = clamp01((distance - 550) / 650)
    const dest = ctx.createBiquadFilter()
    dest.type = 'lowpass'
    dest.frequency.value = (6900 - far * 4700) * (1 - 0.92 * submerged)
    const direction = ctx.createStereoPanner()
    direction.pan.value = pan * (0.7 - 0.45 * submerged)
    dest.connect(direction).connect(weatherBus ?? master)
    intensity *= 1 - 0.58 * submerged

    if (samples.thunder) {
      playBuffer(ctx, dest, samples.thunder, {
        gain: 0.55 * intensity,
        playbackRate: 0.88 + Math.random() * 0.2,
      })
      return
    }

    const now = ctx.currentTime
    // Low boom
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(55 + Math.random() * 25, now)
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.9)
    const og = ctx.createGain()
    og.gain.setValueAtTime(0.0001, now)
    og.gain.exponentialRampToValueAtTime(0.7 * intensity, now + 0.04)
    og.gain.exponentialRampToValueAtTime(0.0001, now + 1.6)
    osc.connect(og)
    og.connect(dest)
    osc.start(now)
    osc.stop(now + 1.8)

    // Crackling rumble tail
    const duration = 1.4 + Math.random() * 0.8
    const length = Math.floor(ctx.sampleRate * duration)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < length; i++) {
      const t = i / length
      const env = Math.exp(-t * 2.2) * (0.4 + 0.6 * Math.sin(t * Math.PI))
      const white = Math.random() * 2 - 1
      last = (last + 0.04 * white) / 1.04
      data[i] = last * 3.8 * env
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 180 + intensity * 220
    const ng = ctx.createGain()
    ng.gain.value = 0.55 * intensity
    src.connect(filter)
    filter.connect(ng)
    ng.connect(dest)
    src.start(now)
  }

  /** 0 calm → 1 heavy: the surface wash wears the sea state. */
  function setSeaWeight(w: number) {
    seaWeight = w
  }

  function playCaveDrop(level: number, pan: number) {
    if (!ctx || !ready || !foleyBus || ctx.state !== 'running') return
    const at = ctx.currentTime
    const tone = ctx.createOscillator()
    const gain = ctx.createGain()
    const side = ctx.createStereoPanner()
    const pitch = 680 + Math.random() * 310
    tone.frequency.setValueAtTime(pitch, at)
    tone.frequency.exponentialRampToValueAtTime(pitch * 1.95, at + 0.028)
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.23 * level, at + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.13)
    side.pan.value = pan
    tone.connect(gain).connect(side).connect(foleyBus)
    tone.onended = () => { tone.disconnect(); gain.disconnect(); side.disconnect() }
    tone.start(at)
    tone.stop(at + 0.14)
  }

  /** Occasional tiny bubble ticks while submerged. */
  function tickBubble() {
    if (!ctx || !master) return
    const duration = 0.08 + Math.random() * 0.12
    const length = Math.floor(ctx.sampleRate * duration)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    const freq = 400 + Math.random() * 900
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate
      const env = Math.exp(-t * 28)
      data[i] = Math.sin(2 * Math.PI * freq * t * (1 + t * 2)) * env * 0.22
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = 0.18 + Math.random() * 0.2
    src.connect(gain)
    gain.connect(ambientBus ?? master)
    src.start(0)
  }

  /**
   * A sparse inland chirp — short sine with a little bend so it reads as a bird
   * without looping. Gain stays tiny; storms and the beach stay quiet.
   */
  function tickChirp() {
    if (!ctx || !master || !ambientBus) return
    const duration = 0.09 + Math.random() * 0.14
    const length = Math.floor(ctx.sampleRate * duration)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    const f0 = 1800 + Math.random() * 2200
    const bend = 0.7 + Math.random() * 0.9
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate
      const env = Math.sin(Math.PI * Math.min(1, t / duration)) ** 1.6
      const freq = f0 * (1 + bend * t)
      data[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.55
      // Soft second partial — less whistle, more throat
      data[i] += Math.sin(2 * Math.PI * freq * 1.5 * t) * env * 0.12
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = f0
    filter.Q.value = 4
    const gain = ctx.createGain()
    gain.gain.value = 0.045 + Math.random() * 0.05
    src.connect(filter)
    filter.connect(gain)
    gain.connect(ambientBus)
    src.start(0)
  }

  function update(frame: AudioFrame) {
    const {
      dt,
      submersion,
      depth,
      heave,
      storm,
      rain,
      shore,
      onLand,
      mode,
      walking,
      moving,
      speed,
      stroke,
      ground,
      thunder,
    } = frame

    splashCool = Math.max(0, splashCool - dt)
    enterCool = Math.max(0, enterCool - dt)
    exitCool = Math.max(0, exitCool - dt)
    diveCool = Math.max(0, diveCool - dt)
    breachCool = Math.max(0, breachCool - dt)
    strokeSplashCool = Math.max(0, strokeSplashCool - dt)
    footCool = Math.max(0, footCool - dt)
    wetFromExit = Math.max(0, wetFromExit - dt)
    earMuffle = damp(earMuffle, mode === 'swim' && submersion > 0.55 ? Math.max(earMuffle, 0.15) : 0, 1.8, dt)

    // —— water moments: enter / exit / dive / breach ——————————
    if (ready) {
      if (lastMode === 'walk' && mode === 'swim' && enterCool <= 0) {
        const inten = 0.55 + Math.min(0.45, speed / 5) + storm * 0.2
        playWaterMoment('enter', inten, storm)
        enterCool = 1.1
        diveCool = 0.6 // don't double with an immediate dive
      }
      if (lastMode === 'swim' && mode === 'walk' && exitCool <= 0) {
        playWaterMoment('exit', 0.55 + shore * 0.25 + storm * 0.15, storm)
        exitCool = 1.1
        headUnder = false
        breachCool = 0.5
      }
      // Head under / back to air while already swimming
      if (mode === 'swim') {
        if (!headUnder && submersion >= 0.58 && diveCool <= 0) {
          playWaterMoment(
            'dive',
            0.5 + Math.min(0.45, Math.abs(submersion - lastSub)) + storm * 0.2,
            storm,
          )
          headUnder = true
          diveCool = 0.95
        }
        if (headUnder && submersion <= 0.4 && breachCool <= 0) {
          playWaterMoment(
            'breach',
            0.55 + Math.min(0.4, Math.abs(submersion - lastSub)) + storm * 0.25,
            storm,
          )
          headUnder = false
          breachCool = 0.95
        }
        // Contact follows the actual crawl entry and simultaneous breaststroke
        // catch. Underwater pulls are muffled water displacement, never splash MP3s.
        if (lastMode === mode && moving > 0.2 && speed > 0.45 && strokeSplashCool <= 0) {
          const breast = submersion > 0.55
          const right = crossedPhase(lastStroke, stroke, breast ? 0.2 : 0)
          const left = !breast && crossedPhase(lastStroke, stroke, 0.5)
          if (right || left) {
            movement?.play(breast ? 'pull' : 'stroke', 0.35 + moving * 0.4,
              breast ? 0 : right ? 1 : -1, submersion)
            strokeSplashCool = 0.18
          }
        }
      }
    }
    lastSub = submersion

    if (thunder > 0) playThunder(thunder, frame.thunderPan ?? 0, frame.thunderDistance ?? 800, submersion)

    // Two contacts per stride; transition/airborne frames cannot plant a foot.
    if (ready && lastMode === 'walk' && walking && frame.grounded !== false && moving > 0.15 && speed > 0.3 && footCool <= 0) {
      const side = plantedFoot(lastStroke, stroke)
      if (side) {
        const intensity = clamp01(0.3 + speed / 5) * (0.88 + Math.random() * 0.12)
        // Keep wet sand distinct. As the water reaches the knee, soften the
        // ground contact and let the slower, fuller splash take over.
        const wadeMix = clamp01(((frame.waterDepth ?? 0) - 0.045) / 0.5)
        if (ground !== 'water') movement?.play(ground, intensity * (1 - 0.66 * wadeMix), side)
        if (wadeMix > 0) {
          movement?.play('wade', intensity * 0.8 * Math.sqrt(wadeMix), side, submersion, wadeMix)
        }
        footCool = 0.18
      }
    }
    lastStroke = stroke
    lastMode = mode

    if (!ready || !ctx || !master || !surfaceNoise || !underNoise || !bobNoise) return
    // Recovery from a mid-session browser suspension — throttled: without a
    // user gesture every attempt just logs a Chrome warning, per frame
    resumeCool -= dt
    if (ctx.state === 'suspended' && !document.hidden && resumeCool <= 0) {
      resumeCool = 1
      void ctx.resume()
    }

    const underW = Math.min(1, Math.max(0, (submersion - 0.12) / 0.72))
    const surfaceW = 1 - underW
    const chamber = frame.chamber ?? 0
    if (chamber !== lastChamber) {
      ambientBus?.gain.setTargetAtTime(1 - 0.78 * chamber, ctx.currentTime, 0.23)
      weatherBus?.gain.setTargetAtTime(1 - 0.94 * chamber, ctx.currentTime, 0.28)
      lastChamber = chamber
    }
    const echo = chamber * (0.10 + surfaceW * 0.45)
    if (echo !== lastEcho) {
      caveEcho?.gain.setTargetAtTime(echo, ctx.currentTime, 0.12)
      lastEcho = echo
    }
    const bobW =
      Math.max(0, 1 - submersion * 2.4) * (0.28 + Math.min(0.7, Math.abs(heave) * 1.1))
    const murk = Math.min(1, depth / 22)
    const wind = 1 + storm * 1.35

    // Dry land ducks the open-ocean wash; shore proximity keeps a lap alive
    const landDuck = onLand ? 0.12 + shore * 0.35 : 1
    const shoreW = shore * surfaceW * (onLand ? 0.85 : 0.55)
    const rainAir = rain * (1 - underW * 0.85) * (onLand ? 0.9 : 0.7)
    const windAir = clamp01((storm - 0.25) / 0.6) * (1 - underW * 0.75)

    // A glassed-off sea is quiet; a squall whips the wash up. Storm (minutes)
    // and sea weight (hours) stay independent multipliers.
    const seaLoud = 0.3 + 0.7 * seaWeight
    gSurface = damp(gSurface, surfaceW * 0.42 * wind * seaLoud * landDuck, 3.4, dt)
    gUnder = damp(gUnder, underW * (0.55 + murk * 0.15), 3.4, dt)
    gBob = damp(gBob, bobW * 0.5 * (1 + storm * 0.4) * seaLoud * (onLand ? 0.15 : 1), 5, dt)
    gShore = damp(gShore, shoreW * 0.38 * (0.7 + seaLoud * 0.3), 3.2, dt)
    gRain = damp(gRain, rainAir * 0.32, 2.4, dt)
    gWind = damp(gWind, windAir * 0.28 * (0.5 + seaLoud * 0.5), 2.2, dt)
    // Inland only — scrub/rock hills get a soft canopy bed; beach stays ocean-led.
    const inland =
      onLand &&
      underW < 0.15 &&
      shore < 0.35 &&
      storm < 0.45 &&
      (ground === 'scrub' || ground === 'rock')
    gLand = damp(gLand, inland ? 0.07 + (1 - shore) * 0.04 : 0, 2.6, dt)
    gMaster = damp(gMaster, 0.9 + storm * 0.08, 2.2, dt)
    gHeavySurf = damp(
      gHeavySurf,
      surfaceW * landDuck * clamp01((storm - 0.35) / 0.5) * 0.28 * seaLoud,
      2.3,
      dt,
    )
    underCutoff = damp(underCutoff, 1050 - murk * 650, 2.6, dt)

    // —— music bed: by place and time of day, ducked under a big sea ————
    // Open sea by day → surface bed. Dusk, night and anywhere near land →
    // shore bed (warm, calm; darker at night). Head under → underwater bed.
    // Storms and squalls fade all of it out, and a heavy sea ducks it too.
    const daylight = clamp01(frame.daylight ?? 1)
    const stormQuiet = 1 - clamp01(storm / 0.22)
    const seaDuck = 1 - 0.55 * seaWeight
    const landward = onLand ? 1 : clamp01(shore * 1.4)
    const dayW = clamp01((daylight - 0.35) / 0.4)
    const musicGate = stormQuiet * seaDuck * (1 - 0.5 * windRushLevel) * (1 - 0.78 * chamber) * MUSIC_LEVEL
    const wantSurface = surfaceW * dayW * (1 - landward)
    const wantShore = surfaceW * Math.max(1 - dayW, landward)
    gMusic.surface = damp(gMusic.surface, wantSurface * musicGate, MUSIC_FADE, dt)
    gMusic.shore = damp(gMusic.shore, wantShore * musicGate * (0.8 + 0.2 * dayW), MUSIC_FADE, dt)
    gMusic.under = damp(gMusic.under, underW * musicGate * 1.2, MUSIC_FADE, dt)

    // Parachute wind rush — eased so a sudden 0→1 never snaps
    gWindRush = damp(gWindRush, windRushLevel * 0.4, 1.6, dt)

    const now = ctx.currentTime
    for (const key of Object.keys(music) as MusicKey[]) {
      music[key]!.gain.gain.setTargetAtTime(gMusic[key], now, 0.3)
    }
    if (musicTone) musicTone.frequency.setTargetAtTime(2600 + 4400 * daylight, now, 2)
    if (windRushGain) windRushGain.gain.setTargetAtTime(gWindRush, now, 0.25)
    surfaceNoise.gain.gain.setTargetAtTime(gSurface, now, 0.05)
    underNoise.gain.gain.setTargetAtTime(gUnder, now, 0.05)
    bobNoise.gain.gain.setTargetAtTime(gBob, now, 0.04)
    if (shoreNoise) shoreNoise.gain.gain.setTargetAtTime(gShore, now, 0.05)
    if (rainNoise) rainNoise.gain.gain.setTargetAtTime(gRain, now, 0.06)
    if (windNoise) windNoise.gain.gain.setTargetAtTime(gWind, now, 0.06)
    if (landNoise) landNoise.gain.gain.setTargetAtTime(gLand, now, 0.08)
    master.gain.setTargetAtTime(gMaster, now, 0.05)
    // Dive muffles the world through your ears for a beat
    if (earFilter) {
      const cut = 18000 - earMuffle * 15500
      earFilter.frequency.setTargetAtTime(cut, now, 0.06)
    }
    if (underFilter) underFilter.frequency.setTargetAtTime(underCutoff, now, 0.08)
    if (rumbleGain) rumbleGain.gain.setTargetAtTime(underW * (0.08 + murk * 0.1), now, 0.08)
    if (shoreLapBed) shoreLapBed.gain.gain.setTargetAtTime(gShore * 0.9, now, 0.08)
    if (rainBed) rainBed.gain.gain.setTargetAtTime(gRain * 0.85, now, 0.08)
    if (windBed) windBed.gain.gain.setTargetAtTime(gWind * 0.85, now, 0.08)
    if (heavySurfBed) heavySurfBed.gain.gain.setTargetAtTime(gHeavySurf, now, 0.08)

    // Swell breathing on the surface filter — storms push it brighter / windier
    if (surfaceFilter) {
      const breath = 720 + Math.sin(now * 0.35) * 90 + heave * 40 + storm * 380
      surfaceFilter.frequency.setTargetAtTime(breath, now, 0.1)
      surfaceFilter.Q.setTargetAtTime(0.55 + storm * 0.35, now, 0.12)
    }
    if (bobFilter) {
      bobFilter.frequency.setTargetAtTime(360 + Math.abs(heave) * 80 + storm * 60, now, 0.08)
    }
    if (shoreFilter) {
      shoreFilter.frequency.setTargetAtTime(480 + Math.sin(now * 0.55) * 70 + storm * 120, now, 0.1)
    }
    if (rainFilter) {
      rainFilter.frequency.setTargetAtTime(1600 + rain * 900, now, 0.12)
    }
    if (windFilter) {
      windFilter.frequency.setTargetAtTime(260 + storm * 220 + Math.sin(now * 0.2) * 40, now, 0.1)
    }
    if (landFilter) {
      landFilter.frequency.setTargetAtTime(1800 + Math.sin(now * 0.15) * 280, now, 0.15)
    }

    if (underW > 0.35) {
      bubbleTimer -= dt
      if (bubbleTimer <= 0) {
        tickBubble()
        bubbleTimer = 0.9 + Math.random() * 2.4
      }
    } else {
      bubbleTimer = 0.4
    }

    // Sparse bird chirps inland — long gaps so the hill can stay contemplative
    if (gLand > 0.04 && underW < 0.1 && storm < 0.4) {
      chirpTimer -= dt
      if (chirpTimer <= 0) {
        tickChirp()
        chirpTimer = 14 + Math.random() * 28
      }
    } else {
      chirpTimer = Math.max(chirpTimer, 8)
    }
  }

  bindUnlock()

  /**
   * Pressurised surface spout when a whale exhales nearby — hollow low breath
   * under an airy spray plume, softened with distance and muffled underwater.
   */
  function playWhaleBlow(distance: number) {
    if (!ctx || !master || !ambientBus || !ready) return
    const atten = 1 / (1 + Math.max(0, distance) / 55)
    if (atten < 0.04) return
    const airW = Math.max(0.15, 1 - lastSub * 0.85)
    const level = 0.34 * atten * airW
    const now = ctx.currentTime
    const dur = 1.15 + Math.random() * 0.25

    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(76 + Math.random() * 10, now)
    osc.frequency.exponentialRampToValueAtTime(42, now + dur * 0.85)
    const oscFilter = ctx.createBiquadFilter()
    oscFilter.type = 'lowpass'
    oscFilter.frequency.value = 180
    const og = ctx.createGain()
    og.gain.setValueAtTime(0.0001, now)
    og.gain.linearRampToValueAtTime(level * 0.38, now + 0.06)
    og.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.9)
    osc.connect(oscFilter)
    oscFilter.connect(og)
    og.connect(ambientBus)
    osc.start(now)
    osc.stop(now + dur)

    const len = Math.floor(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buf.getChannelData(0)
    let last = 0
    for (let i = 0; i < len; i++) {
      const u = i / len
      const env = u < 0.14 ? Math.sin((u / 0.14) * Math.PI * 0.5) : Math.exp(-(u - 0.14) * 2.8)
      const w = Math.random() * 2 - 1
      last = (last + 0.08 * w) / 1.08
      data[i] = (last * 2.4 + w * 0.22) * env * 0.85
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(920, now)
    bp.frequency.exponentialRampToValueAtTime(360, now + dur)
    bp.Q.value = 0.85
    const ng = ctx.createGain()
    ng.gain.value = level
    src.connect(bp)
    bp.connect(ng)
    ng.connect(ambientBus)
    src.start(now)
  }

  /**
   * Distant humpback call — carries far through the water column when submerged
   * and arrives as a faint muffled resonance from the surface.
   */
  function playWhaleSong(distance: number) {
    if (!ctx || !master || !ambientBus || !ready) return
    const underBoost = 0.18 + clamp01(lastSub) * 0.82
    const atten = 1 / (1 + Math.max(0, distance) / 110)
    const level = 0.22 * atten * underBoost
    if (level < 0.015) return

    const now = ctx.currentTime
    const highCall = Math.random() > 0.55
    const dur = highCall ? 2.4 + Math.random() * 0.7 : 3.1 + Math.random() * 0.9
    const fStart = highCall ? 310 + Math.random() * 70 : 108 + Math.random() * 24
    const fPeak = highCall ? fStart * 1.28 : fStart * 1.55
    const fEnd = highCall ? fStart * 0.68 : fStart * 0.78

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = lastSub > 0.45 ? 950 : 340
    filter.Q.value = 1.4
    const out = ctx.createGain()
    out.gain.setValueAtTime(0.0001, now)
    out.gain.linearRampToValueAtTime(level, now + dur * 0.24)
    out.gain.setValueAtTime(level * 0.85, now + dur * 0.58)
    out.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    filter.connect(out)
    out.connect(ambientBus)

    const partials: [number, number][] = [
      [1, 0.65],
      [2, 0.24],
      [3, 0.1],
    ]
    for (const [mult, amp] of partials) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(fStart * mult, now)
      osc.frequency.exponentialRampToValueAtTime(fPeak * mult, now + dur * 0.38)
      osc.frequency.exponentialRampToValueAtTime(fEnd * mult, now + dur)
      const pg = ctx.createGain()
      pg.gain.value = amp
      osc.connect(pg)
      pg.connect(filter)
      osc.start(now)
      osc.stop(now + dur + 0.05)
    }
  }

  /**
   * Bright cliff-bird / tropicbird call overhead — short arched harmonic cry,
   * only audible above water and softened by range.
   */
  function playSeabirdCry(distance: number) {
    if (!ctx || !master || !ambientBus || !ready || lastSub > 0.35) return
    const atten = 1 / (1 + Math.max(0, distance) / 48)
    if (atten < 0.06) return
    const now = ctx.currentTime
    const notes = Math.random() > 0.45 ? 2 : 1
    for (let n = 0; n < notes; n++) {
      const t0 = now + n * 0.19
      const dur = 0.13 + Math.random() * 0.05
      const len = Math.floor(ctx.sampleRate * dur)
      const buf = ctx.createBuffer(1, len, ctx.sampleRate)
      const data = buf.getChannelData(0)
      const base = (2050 + Math.random() * 380) * (n === 1 ? 0.92 : 1)
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate
        const u = i / len
        const env = Math.sin(Math.PI * u) ** 1.35
        const vibrato = 1 + Math.sin(2 * Math.PI * 34 * t) * 0.018
        const f = base * (1.06 - u * 0.24) * vibrato
        data[i] =
          (Math.sin(2 * Math.PI * f * t) * 0.58 +
            Math.sin(2 * Math.PI * f * 2 * t) * 0.22 +
            Math.sin(2 * Math.PI * f * 3 * t) * 0.08) *
          env
      }
      const src = ctx.createBufferSource()
      src.buffer = buf
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = base
      bp.Q.value = 3.2
      const g = ctx.createGain()
      g.gain.value = (0.042 + Math.random() * 0.02) * atten * (n === 1 ? 0.8 : 1)
      src.connect(bp)
      bp.connect(g)
      g.connect(ambientBus)
      src.start(t0)
    }
  }

  /**
   * For world sounds made elsewhere (src/tribe/tribe-sound.ts): the one
   * AudioContext and the ambient bus, which carries the dive's ear muffle and
   * the chamber's duck and stops with the context on a hidden tab. Null until
   * the first gesture has unlocked sound. `master` is there for dev taps only.
   */
  function getWorldOutput(): { ctx: AudioContext; bus: AudioNode; master: AudioNode } | null {
    if (!ready || !ctx || !ambientBus || !master) return null
    return { ctx, bus: ambientBus, master }
  }

  return { unlock, update, setSeaWeight, setWindRush, playWhaleBlow, playWhaleSong, playSeabirdCry, playCaveDrop, getWorldOutput }
}
