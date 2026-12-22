import type { NpcAction, NpcId } from './types'

/** Only words the character actually says, never stage directions or the player's translation. */
export function spokenLine(caption: string, utterance?: string) {
  const quotes = [...caption.matchAll(/“([^”]+)”|"([^"]+)"/g)].map(m => m[1] || m[2])
  if (utterance && !caption.includes(utterance)) quotes.push(utterance)
  return quotes.join(' ') || utterance || ''
}

type Beat = { start: number; duration: number; open: number; round: number }

/** The existing dialogue has captions and short recorded sounds. The recording
 * takes priority. In its gaps, stress vowels in the character's own words. */
function phrase(text: string, pace: number) {
  const beats: Beat[] = []
  let time = 0.12
  for (const word of text.toLowerCase().split(/\s+/)) {
    if (!word || time > 5) break
    const vowels = word.match(/[aeiouy]+/g) ?? ['']
    if (/^[bmp]/.test(word)) time += 0.045 * pace
    for (const vowel of vowels.slice(0, 3)) {
      const duration = (vowels.length === 1 ? 0.215 : 0.156) * pace
      const open = /[a]/.test(vowel) ? 0.72 : /[oe]/.test(vowel) ? 0.5 : 0.35
      beats.push({ start: time, duration, open, round: /[ou]/.test(vowel) ? 0.96 : 0 })
      time += duration
    }
    time += /[.!?…]$/.test(word) ? 0.21 : /[,—]$/.test(word) ? 0.14 : 0.025
  }
  return beats
}

const pulse = (t: number, at: number, width: number) => Math.exp(-(((t - at) / width) ** 2))

export function createExpression(id: NpcId) {
  const pace = id === 'oru' ? 1.22 : id === 'kael' ? 0.94 : 1
  let beats: Beat[] = []
  let index = 0
  let age = 10
  let friendly = false, wary = false, surprised = false
  let notice = 10, close = false
  const face = { jaw: 0, round: 0, smile: 0, brow: 0, nod: 0, tilt: 0 }
  function react(action: NpcAction, line = '') {
    age = index = 0
    beats = phrase(line, pace)
    friendly = action === 'accept_offer' || action.startsWith('beckon') || action === 'guide_escape'
    wary = action === 'warn' || action === 'attack_chase' || action === 'stalk'
    surprised = action === 'scoff_at_cash' || action === 'step_back'
  }
  function reset() {
    age = notice = 10
    close = false
    beats = []
    face.jaw = face.round = face.smile = face.brow = face.nod = face.tilt = 0
  }
  function update(dt: number, level: number, contact: boolean) {
    if (contact && !close && notice > 3) notice = 0
    close = contact
    notice += dt / pace
    age += dt
    const a = age / pace
    const recording = Math.min(1, Math.max(0, level))
    let open = 0, round = 0
    while (index < beats.length && age > beats[index].start + beats[index].duration) index++
    const beat = beats[index]
    if (beat && age >= beat.start) {
      const u = (age - beat.start) / beat.duration
      open = beat.open * Math.sin(Math.PI * u)
      // At the very end of a beat u can round to just past 1, and a root of less than nothing is not a number:
      // it stayed in the face, went from there to the whole body, and the islander was gone
      round = beat.round * Math.max(0, Math.sin(Math.PI * u)) ** 0.65
    }
    const attack = 1 - Math.exp(-31 * dt)
    face.jaw += (Math.max(open, 0.88 * recording) - face.jaw) * attack
    face.round += (round - face.round) * attack
    const focus = pulse(notice, 0.33, 0.2)
    const answer = pulse(a, 0.26, 0.15)
    face.brow = focus * 0.55 + answer * (surprised ? 1 : 0.43) + face.jaw * 0.21
    face.nod = 0.036 * focus + (wary ? -0.085 : 0.05) * answer
      - (friendly ? 0.13 : 0.04) * pulse(a, 0.53, 0.17) + face.jaw * 0.025
    face.tilt = (id === 'tala' ? 0.09 : -0.048) * (focus + pulse(a, 0.51, 0.35))
    face.smile = (friendly ? 0.87 : wary ? -0.42 : surprised ? 0.33 : 0) *
      (1 - Math.exp(-a * 6)) * pulse(a, 0.88, 1.38)
    return face
  }
  return { react, update, reset }
}
