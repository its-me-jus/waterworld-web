import type { StoryState } from './contract.ts'
import { createWaysOff } from './ways-off.ts'

/** Metres up at which Vince gets a word in on the way down. */
const DROP_MARKS = [230, 150, 75] as const

/**
 * Supply grounded terrain elevation in metres, or pass onFoot=false while gliding/swimming.
 * On the way down, supply metres of air to dropLine instead.
 */
export function createEarpiece(waysOff = createWaysOff()) {
  let onRidge = false
  let index = 0
  let drops = 0
  let last = Infinity
  let said = DROP_MARKS.length as number
  let known = false
  /** Off the plane and not ashore yet. */
  let falling = false
  const onAir = (message: string) => 'Vince [static]  “' + message + '”'

  /** Three lines a fall, each once: who you are, what is in the bag, and who is coming to help. */
  function dropLine(altitude: number, state: StoryState): string | null {
    if (!Number.isFinite(altitude) || state.ending) return null
    // Suddenly a long way further up: this is a new drop
    if (altitude > last + 40 || last === Infinity) {
      drops++
      said = 0
      // Someone who has met people, found things or got away before has heard the briefing
      const { relationships: r, flags } = state
      known = drops > 1 || waysOff.found().length > 0 || r.kael.met || r.tala.met || r.oru.met || flags.timesCaptured > 0
        || flags.salvagedCompass || flags.salvagedFlare || flags.salvagedBattery || flags.foundTotem || flags.foundCaves || flags.burnedCash
    }
    last = altitude
    // Join late and he picks up at the line for this height, not at the beginning
    const mark = DROP_MARKS.filter(metres => altitude <= metres).length
    if (altitude <= 2 || mark <= said) return null
    said = mark
    const cash = '$' + state.cashAmount.toLocaleString('en-US')
    return onAir((known ? [
      'You again. Same island, same trousers. I’ve stopped buying the good parachutes.',
      state.bagState === 'carried' ? cash + ' in the bag, still wet. It’s not savings, it’s soup.'
        : 'No bag? There’s ' + cash + ' lying about down there. I’m calm. This is calm.',
      'Still nobody coming. There’s more than one way off that rock. Surprise me.',
    ] : [
      'You there? You robbed a bank and jumped out of my plane. I mostly did the plane.',
      'That’s ' + (state.cashAmount === 2_400_000 ? '$2.4 million' : cash) + ' in the duffel. It’s wet, and there are no shops.',
      'Nobody’s coming for you. I checked, by not asking. Find your own way off.',
    ])[mark - 1])
  }

  function update(altitude: number, state: StoryState, onFoot = true): string | null {
    if (!Number.isFinite(altitude)) return null
    if (falling && onFoot && !state.ending) {
      // First steps on the sand, and the first question anyone has there: now what?
      falling = false
      return onAir(drops > 1 || waysOff.found().length ? 'Down again. Your field notes are where you left them. Top left.'
        : 'You’re down? I saw smoke along that beach. Smoke is people. Your field notes are top left.')
    }
    if (altitude <= 16) onRidge = false
    if (!onFoot || altitude <= 18 || onRidge || state.ending) return null
    onRidge = true
    const cash = '$' + state.cashAmount.toLocaleString('en-US')
    const { timesCaptured, metOru, metTala } = state.flags
    let message: string
    if (state.bagState === 'stashed_caves') message = 'You put ' + cash + ' in a tidal cave? Terrific. What time does the branch flood?'
    else if (state.bagState === 'dropped') message = 'Where’s the duffel? I can hear two hands climbing. That is one hand too many.'
    else if (timesCaptured) message = 'Still got ' + cash + '? Blink twice if we need to add another deductible.'
    else if (state.cashAmount < 2_400_000) message = cash + ' left? That better be the tide rounding down.'
    else if (metOru) message = 'If the elder asks what I bring to the table, say a plane. Past tense. Quietly.'
    else if (metTala) message = 'Your diver reads cargo manuals? Ask if there’s a chapter on returning a plane without the plane.'
    else if (state.relationships.kael.met) message = 'He’s got a spear? Tell him the bag is already perforated for drainage.'
    else message = [
      'Two point four million. All I need to hear is a zipper. Give me one reassuring little zip.',
      'You hear surf. I hear two point four million dollars on the delicate cycle.',
    ][index % 2]
    index++
    return onAir(message)
  }
  /** Ashore again. A fresh drop after this is a later drop, not a first one. */
  return { update, dropLine, /** A drop begins, seen through or skipped. */ falling() { falling = true }, reset() { onRidge = false; index = 0; last = Infinity } }
}
