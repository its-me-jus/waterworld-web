/**
 * Money burning, heard: a thud, a flare spitting, the whoof when it catches, a
 * big fire's roar, a diesel a long way off and her horn. Made here from two
 * seconds of noise and a few tones, on the game's own ambient bus, the way
 * finale-sound.ts makes the canoe's. Silent, and harmless, until the player
 * has unlocked audio.
 */
type Output = () => { ctx: AudioContext; bus: AudioNode } | null
export type FireBed = 'roar' | 'crackle' | 'flare' | 'engine'
const BEDS: FireBed[] = ['roar', 'crackle', 'flare', 'engine']

export function createFireSound(output: Output) {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let noise: AudioBuffer | null = null
  let snaps: AudioBuffer | null = null
  let sources: AudioScheduledSourceNode[] = []
  const gains: Partial<Record<FireBed, GainNode>> = {}
  const levels: Record<FireBed, number> = { roar: 0, crackle: 0, flare: 0, engine: 0 }

  /** Two seconds of hiss, or of dry little snaps, that run round without a seam. */
  function make(c: AudioContext, snap: boolean) {
    const rate = 22050
    const buffer = c.createBuffer(1, rate * 2, rate)
    const data = buffer.getChannelData(0)
    let seed = snap ? 91 : 13
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let ring = 0
    for (let i = 0; i < data.length; i++) {
      if (snap) {
        if (rand() < 0.0011) ring = 0.35 + 0.65 * rand() ** 3
        data[i] = (rand() * 2 - 1) * ring
        ring *= 0.988
      } else data[i] = rand() * 2 - 1
    }
    if (!snap) for (let i = 0, blend = 2000; i < blend; i++) {
      const j = data.length - blend + i
      data[j] = data[j] * (1 - i / blend) + data[i] * (i / blend)
    }
    return buffer
  }
  const filter = (c: AudioContext, type: BiquadFilterType, hz: number, q: number) => {
    const f = c.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    return f
  }
  const wobble = (c: AudioContext, onto: AudioParam, rate: number, depth: number) => {
    const lfo = c.createOscillator()
    const amount = c.createGain()
    lfo.frequency.value = rate
    amount.gain.value = depth
    lfo.connect(amount).connect(onto)
    lfo.start()
    sources.push(lfo)
  }

  function start() {
    const out = output()
    if (master || !out || out.ctx.state !== 'running') return
    const c = (ctx = out.ctx)
    noise ??= make(c, false)
    snaps ??= make(c, true)
    master = c.createGain()
    master.connect(out.bus)
    const loop = (name: FireBed, buffer: AudioBuffer, rate: number, chain: BiquadFilterNode[]) => {
      const source = c.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.playbackRate.value = rate
      const body = c.createGain()
      const level = c.createGain()
      level.gain.value = 0
      let node: AudioNode = source
      for (const f of chain) node = node.connect(f)
      node.connect(body).connect(level).connect(master as GainNode)
      source.start()
      sources.push(source)
      gains[name] = level
      return body.gain
    }
    const roar = loop('roar', noise, 0.5, [filter(c, 'lowpass', 420, 0.6), filter(c, 'highpass', 48, 0.5)])
    wobble(c, roar, 0.9, 0.22)
    wobble(c, roar, 5.3, 0.16)
    loop('crackle', snaps, 0.8, [filter(c, 'bandpass', 2100, 0.6)])
    const spit = loop('flare', noise, 1, [filter(c, 'highpass', 2600, 0.8), filter(c, 'peaking', 5200, 1.2)])
    wobble(c, spit, 13, 0.24)
    wobble(c, spit, 3.7, 0.18)

    // A two-stroke diesel heard over water: a low note, chopped
    const engine = c.createGain()
    engine.gain.value = 0
    const chop = c.createGain()
    chop.gain.value = 0.55
    const muffled = filter(c, 'lowpass', 260, 0.7)
    for (const hz of [43, 86.4]) {
      const tone = c.createOscillator()
      tone.type = 'sawtooth'
      tone.frequency.value = hz
      tone.connect(muffled)
      tone.start()
      sources.push(tone)
    }
    wobble(c, chop.gain, 7.2, 0.42)
    muffled.connect(chop).connect(engine).connect(master)
    gains.engine = engine
  }

  const ready = () => ctx && master && noise && ctx.state === 'running' ? { c: ctx, m: master, n: noise } : null
  function burst(level: number, seconds: number, from: number, to: number, attack = 0.2, q = 0.7) {
    const on = ready()
    if (!on) return
    const now = on.c.currentTime
    const source = on.c.createBufferSource()
    source.buffer = on.n
    source.loop = true
    const f = filter(on.c, 'bandpass', from, q)
    f.frequency.setValueAtTime(from, now)
    f.frequency.exponentialRampToValueAtTime(to, now + seconds)
    const gain = on.c.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(level, now + seconds * attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds)
    source.connect(f).connect(gain).connect(on.m)
    source.onended = () => gain.disconnect()
    source.start(now, Math.random())
    source.stop(now + seconds + 0.05)
  }
  function tone(level: number, seconds: number, from: number, to: number, type: OscillatorType, attack: number, wait = 0, muffle = 900) {
    const on = ready()
    if (!on) return
    const now = on.c.currentTime + wait
    const osc = on.c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(from, now)
    osc.frequency.exponentialRampToValueAtTime(to, now + seconds)
    const soft = filter(on.c, 'lowpass', muffle, 0.4)
    const gain = on.c.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(level, now + attack)
    gain.gain.setValueAtTime(level, now + Math.max(attack, seconds * 0.7))
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds)
    osc.connect(soft).connect(gain).connect(on.m)
    osc.onended = () => gain.disconnect()
    osc.start(now)
    osc.stop(now + seconds + 0.05)
  }

  return {
    bed(name: FireBed, level: number) {
      start()
      if (Math.abs(level - levels[name]) < 0.004 && (level > 0 || levels[name] === 0)) return
      levels[name] = level
      const gain = gains[name]
      if (ctx && gain) gain.gain.setTargetAtTime(level, ctx.currentTime, 0.12)
    },
    /** Two dozen kilos of wet paper on a small fire. */
    thud() {
      tone(0.5, 0.3, 105, 42, 'sine', 0.008)
      burst(0.3, 0.42, 900, 240, 0.05)
    },
    /** It catches. */
    whoof() {
      burst(0.62, 1.9, 95, 520, 0.24, 0.5)
      tone(0.34, 1.3, 58, 36, 'sine', 0.16)
    },
    /** Fat in a fire. */
    sizzle() {
      burst(0.09, 1.3, 4200, 5600, 0.12, 1.1)
    },
    /** She has seen it: one short, one long, from a mile off. */
    horn() {
      for (const [wait, long] of [[0, 0.55], [0.95, 1.7]]) for (const hz of [146.8, 185]) tone(0.05, long, hz, hz * 0.995, 'sawtooth', 0.09, wait, 620)
    },
    stop() {
      const c = ctx
      const m = master
      const playing = sources
      for (const name of BEDS) levels[name] = 0
      sources = []
      master = null
      if (!c || !m) return
      m.gain.setTargetAtTime(0, c.currentTime, 0.25)
      for (const s of playing) s.stop(c.currentTime + 1.4)
      if (playing[0]) playing[0].onended = () => m.disconnect()
    },
  }
}
