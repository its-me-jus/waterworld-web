/**
 * The way out, heard: a hull dragged down sand, the sea taking it, a paddle,
 * the water going by, an earpiece losing its man, and one quiet chord when the
 * island is behind you. All made here from two seconds of noise and a few
 * sines, on the game's own ambient bus. Nothing starts until the player has
 * unlocked sound, and a scene plays the same without it.
 */
type Output = () => { ctx: AudioContext; bus: AudioNode } | null
export type Bed = 'sand' | 'water' | 'radio' | 'chord'

/** Root, fifth, octave, tenth and a far ninth: open, and not sad. */
const CHORD = [73.42, 110, 146.83, 185, 329.63]

export function createFinaleSound(output: Output) {
  let ctx: AudioContext | null = null
  let noise: AudioBuffer | null = null
  let master: GainNode | null = null
  let sources: AudioScheduledSourceNode[] = []
  const beds: Partial<Record<Bed, GainNode>> = {}
  const levels: Record<Bed, number> = { sand: 0, water: 0, radio: 0, chord: 0 }

  function makeNoise(c: AudioContext) {
    const rate = 22050
    const buffer = c.createBuffer(1, rate * 2, rate)
    const data = buffer.getChannelData(0)
    let seed = 7
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647
      data[i] = (seed / 2147483647) * 2 - 1
    }
    // The end runs into the beginning
    const blend = 2000
    for (let i = 0; i < blend; i++) data[data.length - blend + i] = data[data.length - blend + i] * (1 - i / blend) + data[i] * (i / blend)
    return buffer
  }
  const filter = (c: AudioContext, type: BiquadFilterType, frequency: number, q: number) => {
    const f = c.createBiquadFilter()
    f.type = type
    f.frequency.value = frequency
    f.Q.value = q
    return f
  }
  /** A slow wobble on a level, so a loop never sits still. */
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
    noise ??= makeNoise(c)
    master = c.createGain()
    master.gain.value = 1
    master.connect(out.bus)
    const loop = (name: Bed, rate: number, chain: BiquadFilterNode[]) => {
      const source = c.createBufferSource()
      source.buffer = noise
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
      beds[name] = level
      return body.gain
    }
    const sand = loop('sand', 0.8, [filter(c, 'bandpass', 520, 0.7), filter(c, 'lowpass', 1900, 0.4)])
    wobble(c, sand, 11, 0.32)
    wobble(c, sand, 27, 0.2)
    const water = loop('water', 0.7, [filter(c, 'bandpass', 640, 0.5), filter(c, 'lowpass', 1500, 0.5)])
    wobble(c, water, 0.53, 0.34)
    wobble(c, water, 3.1, 0.2)
    const radio = loop('radio', 1, [filter(c, 'highpass', 1400, 0.7), filter(c, 'bandpass', 2300, 1.6)])
    // Something with the rhythm of a man talking, and none of the words
    wobble(c, radio, 4.3, 0.55)
    wobble(c, radio, 1.7, 0.5)
    const level = c.createGain()
    level.gain.value = 0
    const warm = filter(c, 'lowpass', 900, 0.3)
    warm.connect(level).connect(master)
    beds.chord = level
    CHORD.forEach((hz, i) => {
      for (const cents of [-4, 5]) {
        const tone = c.createOscillator()
        const part = c.createGain()
        tone.type = i < 2 ? 'triangle' : 'sine'
        tone.frequency.value = hz
        tone.detune.value = cents
        part.gain.value = 0.16 / (1 + i * 0.35)
        tone.connect(part).connect(warm)
        tone.start()
        sources.push(tone)
      }
    })
  }

  /** One short sound cut from the noise: a rush that opens and closes. */
  function burst(level: number, seconds: number, from: number, to: number, rate = 1) {
    if (!ctx || !master || !noise || ctx.state !== 'running') return
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = noise
    source.playbackRate.value = rate
    const f = filter(ctx, 'bandpass', from, 0.8)
    f.frequency.setValueAtTime(from, now)
    f.frequency.exponentialRampToValueAtTime(to, now + seconds)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(level, now + seconds * 0.22)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds)
    source.connect(f).connect(gain).connect(master)
    source.onended = () => {
      source.disconnect()
      f.disconnect()
      gain.disconnect()
    }
    source.start(now, Math.random() * 1.2, seconds + 0.05)
  }

  return {
    /** Every frame of a scene: how loud each bed should be now, 0..1. */
    bed(name: Bed, level: number) {
      start()
      if (Math.abs(level - levels[name]) < 0.004 && (level > 0 || levels[name] === 0)) return
      levels[name] = level
      const gain = beds[name]
      if (ctx && gain) gain.gain.setTargetAtTime(level, ctx.currentTime, name === 'chord' ? 0.9 : 0.07)
    },
    /** The blade goes in, pulls, and comes out dripping. */
    stroke(strength: number) {
      burst(0.16 * strength, 0.5, 420, 1150, 0.8)
    },
    drip(strength: number) {
      burst(0.05 * strength, 0.22, 1500, 2600)
    },
    /** A shove, a boot in the wash, a hull dropping into water. */
    splash(strength: number) {
      burst(0.26 * strength, 0.8, 900, 380, 0.7)
    },
    stop() {
      const c = ctx
      const m = master
      const playing = sources
      for (const name of Object.keys(levels) as Bed[]) levels[name] = 0
      sources = []
      master = null
      if (!c || !m) return
      m.gain.setTargetAtTime(0, c.currentTime, 0.25)
      for (const s of playing) s.stop(c.currentTime + 1.4)
      if (playing[0]) playing[0].onended = () => m.disconnect()
    },
  }
}
export type FinaleSound = ReturnType<typeof createFinaleSound>
