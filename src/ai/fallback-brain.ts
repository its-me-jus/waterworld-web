import { canSpeak, normalizeDecision, type NpcAction, type NpcAiDecision, type NpcPose, type NpcRoutine, type NpcTurnRequest } from './contract.ts'
import { CLUES, carries, falseNote, offScene, topicOf, type Topic } from './clues.ts'
import { isSalvage, remembers, WARM } from './progress.ts'

type Beat = Pick<NpcAiDecision, 'pose' | 'action' | 'caption' | 'trustDelta' | 'suspicionDelta'>
  & Partial<Pick<NpcAiDecision, 'gossip' | 'utterance' | 'translationHint'>>
type Choice = NpcAiDecision['suggestedChoices'][number]

const openPalms = { label: 'Open palms', gesture: 'empty_hands' } as const
const giveSpace = { label: 'Give space', gesture: 'back_away' } as const

function beat(pose: NpcPose, action: NpcAction, caption: string, trustDelta = 0, suspicionDelta = 0): Beat {
  return { pose, action, caption, trustDelta, suspicionDelta }
}
function offersCash({ gesture, heldItem }: NpcTurnRequest) {
  return gesture === 'offer_cash' || gesture === 'offer_item' && (heldItem === 'cash_wad' || heldItem === 'cash_bag')
}
/** The quiet gestures. Each says something once; said twice running it is only fidgeting. */
function repeats({ gesture, relationship }: NpcTurnRequest) {
  return (gesture === 'empty_hands' || gesture === 'crouch' || gesture === 'back_away' || gesture === 'wave' || gesture === 'drop_bag')
    && remembers(relationship.history, gesture)
}
/** Seen before: it still calms, it no longer wins anyone over. */
function settled(response: Beat): Beat {
  return { ...response, trustDelta: 0, gossip: undefined }
}

function kael(r: NpcTurnRequest): Beat {
  const { gesture, heldItem, relationship } = r
  const again = repeats(r)
  if (gesture === 'back_away') {
    return again
      ? beat('watch_suspicious', 'step_back', 'You have already backed away. Kael looks from your feet to your hands, and waits for those.', 0, -2)
      : beat('watch_suspicious', 'step_back', 'Kael steps off the path. The spear follows you for one more pace.', 1, -2)
  }
  if (gesture === 'empty_hands' || gesture === 'crouch' && heldItem !== 'spear') {
    if (again) {
      return relationship.trust >= WARM.kael
        ? beat('beckon_follow', 'beckon_to_elder', 'Kael has seen it. He tips his head toward the smoke. That way, already.', 0, -2)
        : gesture === 'crouch'
          ? beat('idle', 'watch', 'Kael lets you kneel a second time. He is looking at your hands now, not your knees.', 0, -2)
          : beat('idle', 'watch', 'Kael has already counted those fingers. He looks at the ground in front of you, then at you.', 0, -2)
    }
    return gesture === 'crouch'
      ? beat('idle', 'watch', 'You go down on one knee. Kael gets taller. It seems to suit him.', 2, -2)
      : beat('idle', 'watch', 'His eyes move from your fingers to your face. The spear tip sinks into the sand.', 2, -2)
  }
  if (gesture === 'offer_item' && isSalvage(heldItem)) {
    return { ...beat('accept_gift', 'accept_offer', 'Kael lifts the salvage to the light. Two fingers brush his chest before he pockets it.', 3, -2),
      gossip: 'Kael carried a gift from the reef into camp.' }
  }
  if (heldItem === 'spear' && (gesture === 'wave' || gesture === 'offer_item') || r.trespassing && relationship.suspicion >= 5) {
    return { ...beat('charge_attack', 'attack_chase', 'One heel grinds into the grit. The spear levels. Kael breaks into a run.', -4, 5),
      utterance: 'Rakh!', gossip: 'Kael drove the stranger back from the path.' }
  }
  if (heldItem === 'spear' || r.trespassing) {
    return { ...beat('warn_spear_raise', 'warn', 'Wood cracks twice against basalt. Kael plants himself across the path.', -1, 2),
      utterance: 'Tuk. Tuk.', gossip: 'Kael sounded a warning at the boundary.' }
  }
  if (offersCash(r)) {
    const more = remembers(relationship.history, gesture)
    return { ...beat('laugh_baffled', 'scoff_at_cash', more
      ? 'More of it. Kael looks past you, for whoever is meant to be looking after you.'
      : 'A wet banknote clings to his thumb. Kael flings it off and scrubs his thumb on a leaf.', -1, 1),
      utterance: 'Hrr.' }
  }
  if (gesture === 'drop_bag') {
    return again
      ? beat('curious_tilt', 'step_back', 'The duffel lands again. Kael watches it the way you watch a dog that does one trick.', 0, -1)
      : beat('curious_tilt', 'step_back', 'The duffel lands with a wet slap. Kael takes a step back. His grip loosens.', 1, -1)
  }
  if (relationship.trust >= WARM.kael) return beat('beckon_follow', 'beckon_to_elder', 'Kael turns his spear sideways and motions toward the fire with his chin.')
  if (relationship.suspicion >= 6) return beat('stalk', 'stalk', 'Fronds stir a few paces behind you. The same spear point catches the sun.')
  if (gesture === 'wave') {
    return again
      ? beat('watch_suspicious', 'watch', 'Another wave. Kael waits for the rest of the message.')
      : beat('curious_tilt', 'watch', 'Kael tracks the arc of your hand. One eyebrow lifts. The other stays on duty.')
  }
  return beat('watch_suspicious', 'watch', 'Kael taps the butt of his spear against a stone and waits.')
}

/** What Tala's hands are at while she answers. She keeps working if she was working. */
const talaBusy: Partial<Record<NpcRoutine, string>> = {
  fishing: 'Tala talks to the float, not to you.',
  gathering: 'Tala answers without looking up from the sand.',
  hearth: 'Tala turns her palms to the fire.',
}
/** One line she has not used on you lately. */
function fresh(lines: readonly string[], r: NpcTurnRequest) {
  return lines.find(line => !r.relationship.history.some(turn => turn.caption.includes(line))) ?? lines[lines.length - 1]
}
const talaLost = [
  'That page is missing from manual. Ask about boat, compass, old one, money. Those pages I have.',
  'I know the words, not the order. Ask me how you leave. That one I practise.',
  'Is good question. For somebody else.',
]
const talaSeen = {
  empty_hands: 'Tala counts your fingers again. Same total.',
  crouch: 'Tala looks at you kneeling there. Again.',
  back_away: 'Tala watches you leave a second time without leaving.',
  wave: 'Tala does not wave this time. She saw the first one.',
  drop_bag: 'Tala watches the bag land. It lands the same way.',
}

function tala(r: NpcTurnRequest): Beat {
  const { gesture, heldItem } = r
  const clue = r.clue && CLUES[r.clue]
  if (offersCash(r)) {
    return beat('laugh_baffled', 'scoff_at_cash', gesture && remembers(r.relationship.history, gesture)
      ? 'Tala hands it back, one bill at a time. “Same leaf. Still wet. You have other hobby?”'
      : 'Tala wrings a bill like a sock. “Ten thousand wet leaf. You buy one very small puddle.”', 0, -1)
  }
  if (gesture === 'offer_item' && isSalvage(heldItem)) {
    const thanks = heldItem === 'salvage_compass' ? 'Good brass! Still know north. I keep it by canoe, where it is useful.'
      : heldItem === 'radio_battery' ? 'Radio food! I keep it dry. You need it, you ask.'
        : 'Bright stick! Wet, but hot inside. I keep it. You want big fire, you ask.'
    return { ...beat('accept_gift', 'accept_offer', 'Tala turns it to the light. “' + thanks + '”', 4, -2),
      gossip: 'Tala showed Kael the salvage the stranger gave her.' }
  }
  if (heldItem === 'spear' && gesture !== 'empty_hands' && gesture !== 'back_away') {
    return beat('watch_suspicious', 'warn', 'Tala ducks. “Cargo rule number one. Pointy end down. That one I learn twice.”', -1, 2)
  }
  if (gesture && repeats(r)) {
    const next = clue ? ' “' + fresh(clue.tala, r) + '”' : ''
    return beat('curious_tilt', 'watch', talaSeen[gesture as keyof typeof talaSeen] + next, 0, -1)
  }
  if (gesture === 'back_away') return beat('idle', 'step_back', 'Tala gives you room. “Good distance. Kael count fingers from here.”', 1, -1)
  if (gesture === 'drop_bag') return beat('beckon_follow', 'beckon_to_caves', 'She toes the duffel. “Cave got dry shelf. Bag swim very bad.”', 1, -1)
  if (gesture === 'crouch') {
    return { ...beat('curious_tilt', 'watch', 'Tala squats down to your height. “Low is good. Fish like low. Kael like low.”', 1, -1),
      gossip: 'Tala told Kael the stranger knows how to kneel.' }
  }
  if (gesture === 'empty_hands') {
    return { ...beat('curious_tilt', 'watch', 'Tala raises her palms to match. “Good. Show Kael this. Keep all original fingers.”', 2, -1),
      gossip: 'Tala showed Kael how the stranger lowered their hands.' }
  }
  if (gesture === 'wave') return beat('curious_tilt', 'watch', 'Tala waves back. “Hello also. Now hold still. Fish know when you are watching.”', 1, -1)
  const busy = r.routine && talaBusy[r.routine]
  if (clue) {
    const action = clue.action ?? 'watch'
    return beat(action === 'watch' ? 'curious_tilt' : 'beckon_follow', action, (busy ? busy + ' ' : '') + '“' + fresh(clue.tala, r) + '”')
  }
  return beat('curious_tilt', 'watch', (busy ?? 'Tala tilts her head.') + ' “' + fresh(talaLost, r) + '”')
}

function oru(r: NpcTurnRequest): Beat {
  const { gesture, heldItem, relationship } = r
  const clue = r.clue && CLUES[r.clue]
  const again = repeats(r)
  let response: Beat
  let hint: string
  if (gesture === 'back_away') {
    response = beat('sit_fire', 'step_back', 'Oru draws his feet back and leaves a gap in the circle.', 1, -1)
    hint = 'Room for you. Room for him. Good.'
    if (again) response.caption = 'Oru pats the ground beside him. You are far enough away.'
  } else if (heldItem === 'spear' && gesture !== 'empty_hands') {
    response = beat('watch_suspicious', 'warn', 'Oru lays a palm across the trail. Behind him, a shell rattle shivers.', -2, 3)
    hint = 'Pointy stick stay outside circle.'
  } else if (r.trespassing && relationship.suspicion >= 5 && !clue && (!gesture || gesture === 'wave' || offersCash(r))) {
    // On edge in his own camp: only quiet hands, a gift or a straight question get through
    response = beat('watch_suspicious', 'warn', 'Oru lifts one flat palm. Not yet. Behind him, a shell rattle shivers.', gesture ? -1 : 0, 1)
    hint = 'Too much, too quick. Show hand first.'
  } else if (offersCash(r)) {
    response = beat('laugh_baffled', 'scoff_at_cash', 'Oru holds the bill to the sun, folds it around a beetle and lets the beetle go.', -1, 1)
    hint = 'Leaf make small boat. Beetle pay nothing.'
  } else if (gesture === 'offer_item' && isSalvage(heldItem)) {
    response = { ...beat('accept_gift', 'accept_offer', 'Oru weighs the salvage in one hand. With the other he traces a channel in the ash.', 3, -2),
      gossip: 'Oru traced the channel for the stranger.' }
    hint = 'Reef open when water turn. Watch line he draw.'
  } else if (gesture === 'crouch') {
    response = beat('sit_fire', 'watch', 'Oru waits until you are all the way down, then slides a warm stone your way.', 2, -2)
    hint = 'Sit. Good. Knees tell truth, he say.'
    if (again) response.caption = 'Oru is past your knees. He turns his own hands over, palms up, and waits.'
  } else if (gesture === 'empty_hands' || gesture === 'drop_bag') {
    response = beat('sit_fire', 'watch', 'Oru slides a flat stone close to the coals and taps the seat beside it.', 2, -2)
    hint = 'Sit. Warm fingers first. Big questions after.'
    if (again) {
      response.caption = gesture === 'drop_bag' ? 'Oru looks at the bag, then at you. He has met the bag.'
        : 'Oru nods. Still empty. He taps the seat beside him and looks at your knees.'
    }
  } else if (clue && r.talaTranslating) {
    response = clue.action === 'guide_escape'
      ? beat('beckon_follow', 'guide_escape', 'Oru points along a pale seam in the reef. Two shells part in his palm.')
      : beat('sit_fire', 'watch', 'Oru takes his time, then says it to the fire. Tala listens with her whole face.')
    hint = clue.oru
  } else {
    response = beat('sit_fire', 'watch', relationship.suspicion >= 5
      ? 'Oru turns his stool a little, so that he is between you and the fire.'
      : again ? 'Oru has seen the hand go back and forth. He would like to see it hold still, and open.'
        : gesture === 'wave' ? 'Oru watches your hand go back and forth until it stops. Then he watches where it stopped.'
          : relationship.trust >= WARM.oru ? 'Oru looks out at the reef, and waits until you look too.'
            : 'Oru rolls a shell between his palms. His eyes settle on your hands.')
    hint = 'He wait. Ask about boat, or tide. Small talk he do with fire.'
  }
  if (again) {
    response = settled(response)
    if (clue) hint = clue.oru
  }
  if (canSpeak(r)) response.translationHint = hint
  return response
}

const questions: Record<'tala' | 'oru', ReadonlyArray<[Topic, string, string]>> = {
  tala: [['leave', 'How do I leave?', 'How do I get off this island?'],
    ['want', 'What do you want?', 'What do you want from me?'],
    ['elder', 'Who is the old man?', 'Who is the old man by the fire?'],
    ['money', 'What about the money?', 'What do I do with the money?'],
    ['kael', 'Who has the spear?', 'What do I do about the man with the spear?'],
    ['where', 'Where do I look?', 'Where should I look?']],
  oru: [['leave', 'Ask about the tide', 'When can we leave the reef?'],
    ['want', 'What does he want?', 'What does he want from me?'],
    ['money', 'What about the money?', 'What do I do with the money?'],
    ['post', 'Ask about the carved post', 'What do the marks on the carved post say?']],
}
const calm: ReadonlyArray<Choice> = [openPalms, { label: 'Kneel', gesture: 'crouch' }, giveSpace, { label: 'Give a wave', gesture: 'wave' }]

/** Replies that do something: a question they can answer, a gesture they have not just seen. */
function suggestions(r: NpcTurnRequest, response: Beat): Choice[] {
  const held = r.gesture === 'drop_bag' || r.gesture === 'empty_hands' || response.action === 'accept_offer' ? 'none' : r.heldItem
  const risky = r.npcId === 'kael' && held === 'spear' ? [{ label: 'Wave spear · risky', gesture: 'wave' } as const] : []
  if (response.action === 'warn' || response.action === 'attack_chase') return [openPalms, giveSpace, ...risky]
  const out: Choice[] = []
  if (canSpeak(r) && r.npcId !== 'kael') {
    const asked = new Set([...r.relationship.history.map(turn => topicOf(turn.say)), topicOf(r.say)])
    for (const [topic, label, say] of questions[r.npcId]) if (!asked.has(topic) && out.length < 2) out.push({ label, say })
  }
  if (isSalvage(held)) out.push({ label: 'Hand it over', gesture: 'offer_item' })
  for (const choice of [...risky, ...calm]) {
    if (out.length === 3) break
    if (choice.gesture === 'wave' && held === 'spear' && !risky.length) continue
    if (out.some(other => other.gesture === choice.gesture)) continue
    if (choice.gesture !== r.gesture && !remembers(r.relationship.history, choice.gesture)) out.push(choice)
  }
  // Everything has been tried lately. These two at least keep the peace.
  for (const choice of [openPalms, giveSpace]) {
    if (out.length < 2 && !out.some(other => other.gesture === choice.gesture)) out.push(choice)
  }
  return out
}

/** One reproducible reaction to the visible gesture, the equipment and the tribe's memory. */
export function fallbackDecision(request: NpcTurnRequest): NpcAiDecision {
  const { npcId } = request
  const { gossip, ...response } = npcId === 'kael' ? kael(request) : npcId === 'tala' ? tala(request) : oru(request)
  const firstMeeting = !request.relationship.met
  const unlockFlag = firstMeeting && npcId === 'tala' ? 'metTala' : firstMeeting && npcId === 'oru' ? 'metOru'
    : npcId === 'kael' && response.trustDelta > 0 && response.suspicionDelta < 0 ? 'survivedKael' : undefined
  return { npcId, ...response, ...(gossip ? { gossip } : {}), source: 'fallback',
    suggestedChoices: suggestions(request, response).map(choice => ({ ...choice })), ...(unlockFlag ? { unlockFlag } : {}) }
}

/** Would this reply lead anywhere? A question needs an answer behind it, a gesture needs the thing in hand. */
export function workable(choice: Choice, request: NpcTurnRequest) {
  if (falseNote(choice.label + '. ' + (choice.say ?? ''))) return false
  const emptied = request.gesture === 'empty_hands' || request.gesture === 'drop_bag' || request.gesture === 'offer_item'
  const carrying = request.gesture !== 'drop_bag' && (request.bag ?? 'carried') === 'carried'
  if (request.heldItem === 'spear' && !emptied && (choice.gesture === 'wave' || choice.gesture === 'crouch')) return false
  switch (choice.gesture) {
    case 'offer_item': return isSalvage(request.heldItem) && !emptied
    case 'offer_cash': case 'drop_bag': return carrying
    case undefined: return canSpeak(request) && topicOf(choice.say) !== null
    // Already done, and already answered
    default: return choice.gesture !== request.gesture && !remembers(request.relationship.history, choice.gesture)
  }
}

/** Why a model's words cannot be used on this turn, or null when they can. */
export function lineProblem(request: NpcTurnRequest, cloud: NpcAiDecision, local = fallbackDecision(request)): string | null {
  const { npcId, clue } = request
  const speaks = canSpeak(request)
  const words = npcId === 'tala' ? cloud.caption + ' ' + (cloud.utterance ?? '') : speaks ? cloud.translationHint ?? '' : ''
  const stray = falseNote(words) ?? (npcId === 'tala' ? offScene(cloud.caption, request.routine) : null)
  if (stray) return 'not so here: ' + stray
  if (speaks && clue && !carries(clue, words)) return 'missed the clue: ' + clue
  const calmTurn = (!request.gesture || repeats(request)) && !request.trespassing && request.heldItem !== 'spear'
  const ambient = cloud.action === 'idle' || cloud.action === 'watch' || cloud.action === 'step_back'
    || cloud.action === 'beckon_to_elder' || cloud.action === 'beckon_to_caves' || clue && cloud.action === 'guide_escape'
  const freely = calmTurn && ambient && (clue || local.action !== 'guide_escape')
  return cloud.action === local.action || freely ? null : 'does something else: ' + cloud.action
}

/** A model can stage an encounter, while the same physical choice has the same game consequences online and offline. */
export function reconcileDecision(request: NpcTurnRequest, cloud: NpcAiDecision): NpcAiDecision {
  const local = fallbackDecision(request)
  const problem = lineProblem(request, cloud, local)
  const flavor = problem ? local : cloud
  // Telling someone where to look while walking them somewhere else is no help, so a clue comes with its own move
  const staged = !problem && !request.gesture && !request.clue && !request.trespassing && request.heldItem !== 'spear'
  const settledPose = cloud.pose === 'idle' || cloud.pose === 'watch_suspicious' || cloud.pose === 'curious_tilt'
    || cloud.pose === 'beckon_follow' || cloud.pose === 'sit_fire'
  const choices = cloud.suggestedChoices.filter(choice => workable(choice, request))
  for (const choice of local.suggestedChoices) {
    if (choices.length >= 2) break
    const topic = topicOf(choice.say)
    if (!choices.some(other => choice.gesture ? other.gesture === choice.gesture : topicOf(other.say) === topic)) choices.push(choice)
  }
  const hint = flavor.translationHint ?? local.translationHint
  const result: NpcAiDecision = {
    npcId: request.npcId, caption: flavor.caption, action: staged ? cloud.action : local.action,
    pose: staged && settledPose ? cloud.pose : local.pose,
    ...(flavor.utterance ? { utterance: flavor.utterance } : {}),
    ...(hint ? { translationHint: hint } : {}),
    ...(local.gossip ? { gossip: local.gossip } : {}),
    ...(local.unlockFlag ? { unlockFlag: local.unlockFlag } : {}),
    trustDelta: local.trustDelta, suspicionDelta: local.suspicionDelta,
    source: 'cloud', suggestedChoices: choices,
  }
  const checked = normalizeDecision(result, request, 'cloud')
  if (!checked) return local
  // Kael and Oru are only ever described in our own words. The built-in ones know what was asked and what was repeated.
  if (request.npcId !== 'tala' && (problem || request.clue || repeats(request))) checked.caption = local.caption
  return checked
}
