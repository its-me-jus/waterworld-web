/**
 * The quiet boat, heard: a dead ship's radio finding its voice, a pedal that
 * wants oil, a bag of wet money landing in glass fibre, and a few bars of the
 * lake's own tune (Tchaikovsky's, and long out of copyright). Made here from
 * noise and simple waves, on the game's ambient bus. Nothing starts until the
 * player has unlocked sound, and the scene plays the same without it.
 */
type Output = () => { ctx: AudioContext; bus: AudioNode } | null

/** The tune: semitones from A4, how many eighths each note is held. */
const TUNE: readonly (readonly [number, number])[] = [
  [9, 4], [2, 1], [4, 1], [5, 1], [7, 1],
  [9, 3], [5, 1], [9, 3], [5, 1],
  [9, 3], [2, 1], [5, 1], [2, 1], [-2, 1], [5, 1],
  [2, 6],
]
/** Under it, a harp: root, fifth, octave, tenth of each bar's chord. */
const HARP: readonly (readonly number[])[] = [[-22, -15, -10, -7, -3, -7, -10, -15], [-22, -15, -10, -7, -3, -7, -10, -15], [-26, -19, -14, -10, -7, -10, -14, -19], [-22, -15, -10, -7]]
/** Seconds to an eighth. */
const EIGHTH = 0.335

export function createQuietSound(output: Output) {
  let ctx: AudioContext | null = null
  let noise: AudioBuffer | null = null
  let master: GainNode | null = null
  let radio: GainNode | null = null
  let hiss: GainNode | null = null
  let voice: GainNode | null = null
  let buzz: OscillatorNode | null = null
  let music: GainNode | null = null
  let sources: AudioScheduledSourceNode[] = []
  let hissWas = 0

  function makeNoise(c: AudioContext) {
    const buffer = c.createBuffer(1, 44100, 22050)
    const data = buffer.getChannelData(0)
    let seed = 11
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647
      data[i] = (seed / 2147483647) * 2 - 1
    }
    return buffer
  }
  const filter = (c: AudioContext, type: BiquadFilterType, hz: number, q: number, onto: AudioNode) => {
    const f = c.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    f.connect(onto)
    return f
  }
  const gain = (c: AudioContext, level: number, onto: AudioNode) => {
    const g = c.createGain()
    g.gain.value = level
    g.connect(onto)
    return g
  }

  function start() {
    const out = output()
    if (!out || out.ctx.state !== 'running') return null
    if (master && ctx) return ctx
    const c = (ctx = out.ctx)
    noise ??= makeNoise(c)
    master = gain(c, 1, out.bus)
    // A small speaker in a steel room
    radio = gain(c, 1, filter(c, 'highpass', 380, 0.7, filter(c, 'lowpass', 3400, 0.7, master)))
    hiss = gain(c, 0, radio)
    const loop = c.createBufferSource()
    loop.buffer = noise
    loop.loop = true
    loop.connect(filter(c, 'bandpass', 1900, 0.8, hiss))
    loop.start()
    voice = gain(c, 0, radio)
    buzz = c.createOscillator()
    buzz.type = 'sawtooth'
    buzz.frequency.value = 150
    buzz.connect(filter(c, 'bandpass', 720, 2.4, voice))
    buzz.connect(filter(c, 'bandpass', 1650, 3.2, gain(c, 0.6, voice)))
    buzz.start()
    sources = [loop, buzz]
    hissWas = 0
    return c
  }

  /** One wave that swells and dies, let go when it has. */
  function tone(c: AudioContext, type: OscillatorType, at: number, hz: number, to: number, attack: number, seconds: number, level: number, onto: AudioNode) {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = type
    o.frequency.setValueAtTime(hz, at)
    if (to !== hz) o.frequency.exponentialRampToValueAtTime(to, at + seconds)
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(level, at + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    o.connect(g).connect(onto)
    o.onended = () => {
      o.disconnect()
      g.disconnect()
    }
    o.start(at)
    o.stop(at + seconds + 0.02)
    return o
  }
  function scrap(c: AudioContext, at: number, hz: number, q: number, seconds: number, level: number, onto: AudioNode) {
    const source = c.createBufferSource()
    source.buffer = noise
    const g = c.createGain()
    const f = filter(c, 'bandpass', hz, q, g)
    g.gain.setValueAtTime(level, at)
    g.gain.exponentialRampToValueAtTime(0.0001, at + seconds)
    g.connect(onto)
    source.connect(f)
    source.onended = () => {
      source.disconnect()
      f.disconnect()
      g.disconnect()
    }
    source.start(at, Math.random() * 1.4, seconds + 0.02)
  }

  return {
    /** Every frame: the static under it all. */
    static(level: number) {
      const c = start()
      if (!c || !hiss || Math.abs(level - hissWas) < 0.003) return
      hissWas = level
      hiss.gain.setTargetAtTime(level, c.currentTime, 0.05)
    },
    crackle(level: number) {
      const c = start()
      if (c && radio) scrap(c, c.currentTime, 2400 + Math.random() * 900, 0.9, 0.025 + Math.random() * 0.05, level, radio)
    },
    pip(hz: number) {
      const c = start()
      if (c && radio) tone(c, 'sine', c.currentTime, hz, hz, 0.012, 0.16, 0.16, radio)
    },
    /** He holds the key down and says something, for so many seconds. */
    speak(seconds: number) {
      const c = start()
      if (!c || !voice || !buzz || !radio) return
      const g = voice.gain
      const from = c.currentTime
      scrap(c, from, 2700, 1.4, 0.07, 0.3, radio)
      let at = from + 0.1
      let n = 0
      while (at < from + seconds) {
        const long = 0.07 + Math.random() * 0.12
        g.setTargetAtTime(0.13 * (0.5 + Math.random() * 0.5), at, 0.014)
        g.setTargetAtTime(0, at + long, 0.024)
        // Pleased with himself: each phrase starts high and settles
        buzz.frequency.setTargetAtTime(172 - 7 * (n % 6) + Math.random() * 26, at, 0.03)
        at += long + 0.03 + Math.random() * 0.05
        if (++n % 5 === 0) at += 0.16 + Math.random() * 0.16
      }
      g.setTargetAtTime(0, from + seconds, 0.02)
      scrap(c, from + seconds + 0.05, 1900, 1.4, 0.16, 0.22, radio)
    },
    /** Dry plastic on dry steel: up on one foot, down on the other. */
    squeak(level: number, up: boolean) {
      const c = start()
      if (!c || !master) return
      const at = c.currentTime
      const wander = 1 + (Math.random() - 0.5) * 0.06
      tone(c, 'triangle', at, (up ? 1080 : 1290) * wander, (up ? 1510 : 930) * wander, 0.03, up ? 0.15 : 0.19, 0.13 * level, master)
      tone(c, 'sine', at + 0.01, (up ? 2190 : 2560) * wander, (up ? 3010 : 1880) * wander, 0.03, up ? 0.12 : 0.15, 0.036 * level, master)
    },
    /** Two million dollars, wet, into a hollow boat. */
    thud() {
      const c = start()
      if (!c || !master) return
      tone(c, 'sine', c.currentTime, 118, 46, 0.008, 0.42, 0.42, master)
      tone(c, 'triangle', c.currentTime, 212, 96, 0.006, 0.2, 0.1, master)
      scrap(c, c.currentTime, 420, 0.7, 0.2, 0.3, master)
    },
    glug() {
      const c = start()
      if (!c || !master) return
      for (let i = 0; i < 4; i++) tone(c, 'sine', c.currentTime + i * 0.13 + 0.03 * Math.random(), 190 + 55 * i, 330 + 70 * i, 0.02, 0.1, 0.06, master)
    },
    /** The tune, from `late` seconds in. */
    lake(level: number, late = 0) {
      const c = start()
      if (!c || !master) return
      this.hush(0.05)
      music = gain(c, level, master)
      const reed = filter(c, 'lowpass', 1700, 0.4, music)
      const zero = c.currentTime + 0.06 - late
      let at = zero
      for (const [note, eighths] of TUNE) {
        const long = eighths * EIGHTH
        if (at >= c.currentTime) {
          const hz = 440 * Math.pow(2, note / 12)
          for (const [type, much, times] of [['triangle', 0.17, 1], ['sine', 0.05, 2], ['sine', 0.035, 3]] as const) {
            const o = tone(c, type, at, hz * times, hz * times, Math.min(0.09, long * 0.3), long * 1.12, much, reed)
            // A player's breath, once the note has settled
            const lfo = c.createOscillator()
            const depth = c.createGain()
            lfo.frequency.value = 5.1
            depth.gain.setValueAtTime(0, at)
            depth.gain.linearRampToValueAtTime(long > 0.8 ? 7 : 0, at + Math.min(long, 0.7))
            lfo.connect(depth).connect(o.detune)
            lfo.start(at)
            lfo.stop(at + long * 1.12)
          }
        }
        at += long
      }
      HARP.forEach((bar, b) => bar.forEach((note, i) => {
        const when = zero + (b * 8 + i) * EIGHTH
        if (when >= c.currentTime && music) tone(c, 'sine', when, 440 * Math.pow(2, note / 12), 440 * Math.pow(2, note / 12), 0.008, 1.3, 0.07, music)
      }))
    },
    /** Stop playing it. */
    hush(seconds = 0.12) {
      const m = music
      music = null
      if (!m || !ctx) return
      m.gain.setTargetAtTime(0, ctx.currentTime, seconds / 3)
      setTimeout(() => m.disconnect(), 1000 * seconds + 200)
    },
    stop() {
      const c = ctx
      const m = master
      const playing = sources
      this.hush(1.2)
      sources = []
      master = radio = hiss = voice = null
      buzz = null
      if (!c || !m) return
      m.gain.setTargetAtTime(0, c.currentTime, 0.25)
      for (const s of playing) s.stop(c.currentTime + 1.4)
      if (playing[0]) playing[0].onended = () => m.disconnect()
    },
  }
}
export type QuietSound = ReturnType<typeof createQuietSound>
