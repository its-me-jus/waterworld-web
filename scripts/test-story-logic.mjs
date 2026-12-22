/**
 * The story from the player's side: is it always clear what to do, is what they are told true, and can they always leave?
 * Nothing here touches the network. Run with Node 24+: node scripts/test-story-logic.mjs
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLUE_IDS, NPC_IDS, NPC_ROUTINES, PLAYER_GESTURES, SALVAGE } from '../src/ai/contract.ts'
import { CLUES, carries, clueFor, falseNote, topicOf } from '../src/ai/clues.ts'
import { createEarpiece } from '../src/ai/earpiece.ts'
import { fallbackDecision, reconcileDecision, workable } from '../src/ai/fallback-brain.ts'
import { currentLead } from '../src/ai/lead.ts'
import { openEndings } from '../src/ai/progress.ts'
import { createStoryState } from '../src/ai/story-state.ts'
import { createWaysOff, ENDING_IDS } from '../src/ai/ways-off.ts'

const SAVE = 'waterworld.heist.v1'
/** A story picked up from a save, the way a returning player does. */
function from(save) {
  let data = save === undefined ? null : JSON.stringify(save)
  return createStoryState({ getItem: () => data, setItem: (_, value) => { data = value } })
}
function turn(story, npcId, input) {
  const request = story.request(npcId, input)
  const decision = fallbackDecision(request)
  assert.ok(story.applyDecision(request, decision))
  return decision
}
/** Seeded, so a failure comes back the same. */
function dice(seed) {
  let a = seed >>> 0
  return n => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) % n
  }
}

/** Everything a player can do, as moves on the story. Kael and Oru are met in camp, where every step is trespass. */
const MOVES = [
  ...NPC_IDS.flatMap(npcId => PLAYER_GESTURES.map(gesture => [npcId + ' ' + gesture,
    story => turn(story, npcId, { gesture, trespassing: npcId !== 'tala', talaPresent: true })])),
  ...['tala', 'oru'].map(npcId => ['ask ' + npcId, story => turn(story, npcId, { say: 'How do I leave?', trespassing: npcId === 'oru', talaPresent: true })]),
  ...['spear', ...SALVAGE].flatMap(item => [['find ' + item, story => story.acquire(item)], ['hold ' + item, story => story.equip(item)]]),
  ['hold cash', story => story.equip('cash_wad')], ['hold bag', story => story.equip('cash_bag')], ['hold nothing', story => story.equip('none')],
  ['stash', story => story.stashBag()], ['retrieve', story => story.retrieveBag()], ['burn', story => story.burnCash()],
  ['totem', story => story.discover('foundTotem')], ['caught', story => story.onCaptured()],
]
const DOING = MOVES.filter(([name]) => name !== 'caught')

/** How far an ending still is. Nought means open. */
function shortfall(s, ending) {
  const { tala, oru } = s.relationships
  if (ending === 'smart_escape') {
    return Math.max(0, 4 - tala.trust) + Math.max(0, 3 - oru.trust) + (tala.met ? 0 : 1) + (oru.met ? 0 : 1) + (s.flags.salvagedCompass ? 0 : 2)
  }
  if (ending === 'stealth_heist') return (s.bagState === 'stashed_caves' ? 0 : 2) + (s.flags.foundTotem ? 0 : 2) + (s.flags.salvagedBattery ? 0 : 2)
  return (s.bagState === 'carried' ? 0 : 2) + (s.flags.burnedCash ? 0 : 2) + (s.flags.salvagedFlare ? 0 : 2)
}
/** What decides the rest of the run: two games that agree on this can be treated as one. */
function key(s) {
  const person = r => [r.trust, r.suspicion, r.met, r.history.map(t => t.gesture ?? 'say')]
  return JSON.stringify([person(s.relationships.tala), person(s.relationships.oru), s.heldItem, s.inventory, s.bagState, s.cashAmount >= 20_000, s.flags.salvagedCompass, s.flags.salvagedFlare, s.flags.salvagedBattery, s.flags.foundTotem, s.flags.burnedCash])
}
/** Best-first search over every gesture, item and place. Returns the moves, or null if it ran out of room. */
function route(start, ending, room = 4000) {
  const buckets = [[{ s: start, path: [] }]]
  const seen = new Set([key(start)])
  while (room-- > 0) {
    const bucket = buckets.find(b => b?.length)
    if (!bucket) return null
    const { s, path } = bucket.shift()
    if (openEndings(s).includes(ending)) return path
    for (const [name, move] of DOING) {
      const story = from(s)
      move(story)
      const next = story.getState(), k = key(next)
      if (seen.has(k)) continue
      seen.add(k)
      const cost = Math.max(0, shortfall(next, ending)) * 3 + path.length + 1
      ;(buckets[cost] ??= []).push({ s: next, path: [...path, name] })
    }
  }
  return null
}

const angry = { trust: -10, suspicion: 10, met: true,
  history: ['empty_hands', 'crouch', 'back_away', 'wave', 'drop_bag', 'offer_cash'].map(gesture => ({ gesture, caption: 'No.', action: 'warn' })) }
const awkward = {
  'a fresh drop': undefined,
  'everyone furious, every gesture used up': { relationships: { kael: angry, tala: angry, oru: angry } },
  'compass, flare and battery all given to Kael': (() => {
    const story = from()
    for (const item of SALVAGE) { story.acquire(item); assert.equal(turn(story, 'kael', { gesture: 'offer_item' }).action, 'accept_offer') }
    assert.ok(!story.getState().inventory.some(item => SALVAGE.includes(item)))
    return story.getState()
  })(),
  'caught three hundred times': (() => { const story = from(); for (let i = 0; i < 300; i++) story.onCaptured(); return story.getState() })(),
  'burnt as many wads as the fire takes': (() => { const story = from(); while (story.burnCash()); return story.getState() })(),
  'an old save with no money and no new flags': { cashAmount: 0, bagState: 'dropped', inventory: ['spear'], heldItem: 'spear',
    relationships: { tala: { trust: 1, suspicion: 9, met: true, history: [] } }, flags: { burnedCash: true, timesCaptured: 12 }, gossip: [], ending: null },
  'an old save that had burnt money when that was enough': { cashAmount: 2_390_000, bagState: 'carried', inventory: ['cash_bag', 'cash_wad'], heldItem: 'cash_bag', flags: { burnedCash: true } },
  'an old save that finished by burning the bag': (() => { const story = from({ flags: { burnedCash: true }, cashAmount: 0, bagState: 'dropped', ending: 'burn_the_bag' }); story.resumeAfterEnding(); return story.getState() })(),
  'money burnt and the flare given to Oru': (() => {
    const story = from()
    story.burnCash(); story.acquire('salvage_flare')
    assert.equal(turn(story, 'oru', { gesture: 'offer_item' }).action, 'accept_offer')
    assert.ok(!story.getState().inventory.includes('salvage_flare'))
    return story.getState()
  })(),
  'an old save holding gifts': { inventory: ['cash_bag', 'salvage_compass', 'salvage_flare'], heldItem: 'salvage_flare', flags: { seenSmoke: true } },
}

test('Every ending can be reached from every awkward state, by search', () => {
  for (const [name, save] of Object.entries(awkward)) {
    for (const ending of ENDING_IDS) {
      const path = route(from(save).getState(), ending)
      assert.ok(path, `${ending} is out of reach from ${name}`)
    }
  }
})

test('Every ending can still be reached after a few hundred random runs, and after each ending has been played', () => {
  const roll = dice(20261221)
  let longest = 0
  for (let run = 0; run < 120; run++) {
    const story = from()
    for (let step = 5 + roll(45); step > 0; step--) {
      MOVES[roll(MOVES.length)][1](story)
      const open = story.availableEndings()
      if (open.length && roll(6) === 0) { assert.ok(story.finish(open[roll(open.length)])); story.resumeAfterEnding() }
    }
    for (const ending of ENDING_IDS) {
      const path = route(story.getState(), ending)
      assert.ok(path, `Run ${run}: ${ending} is out of reach from ${JSON.stringify(story.getState())}`)
      longest = Math.max(longest, path.length)
    }
  }
  assert.ok(longest <= 45, 'The longest way back was ' + longest + ' moves')
})

test('Wet money only smoulders: burning the bag takes a first wad and the flare, whoever has the flare', () => {
  const story = from()
  const fire = () => { const l = currentLead(story.getState()); return [l, l.second, l.third].find(x => x && /^(?:fire|flare)/.test(x.id)) }
  const open = () => story.availableEndings().includes('burn_the_bag')
  assert.equal(fire(), undefined)
  assert.ok(story.burnCash())
  assert.ok(!open() && !story.finish('burn_the_bag'), 'Two clicks and nineteen seconds used to win the game')
  // The notes say why not, what would, and where
  assert.match(fire().text, /hotter/); assert.match(fire().text, /mast/); assert.match(fire().text, /past the reef/); assert.match(fire().text, /“World”/)
  const ask = () => { const r = story.request('tala', { say: 'Should I burn the money?' }); return [r.clue, fallbackDecision(r).caption] }
  assert.equal(ask()[0], 'money_smoulder')
  assert.match(ask()[1], /far mast/)
  story.stashBag()
  assert.match(fire().text, /hotter/)
  story.retrieveBag()
  story.acquire('salvage_flare')
  assert.ok(open())
  assert.match(fire().text, /flare/)
  assert.equal(ask()[0], 'flare_found')
  turn(story, 'kael', { gesture: 'offer_item' })
  assert.ok(!story.getState().inventory.includes('salvage_flare'))
  assert.ok(open(), 'Giving the flare away must not end the run')
  assert.match(fire().text, /lend/)
  story.stashBag()
  assert.ok(!open())
  assert.match(fire().text, /Bring the duffel back to the camp fire/)
  // The other way round: the flare alone opens nothing either
  const early = from()
  early.acquire('salvage_flare')
  assert.ok(!early.availableEndings().includes('burn_the_bag'))
  early.burnCash()
  assert.ok(early.finish('burn_the_bag'))
})

test('The first wad on the fire earns a little respect, once', () => {
  const story = from()
  const people = () => { const { oru, kael, tala } = story.getState().relationships; return [oru.trust, oru.suspicion, kael.trust, kael.suspicion, tala.trust] }
  const before = people()
  story.burnCash()
  const after = people()
  assert.deepEqual(after, [before[0] + 1, before[1], before[2], before[3] - 1, before[4]])
  assert.match(story.getState().gossip.at(-1), /camp fire/)
  const notes = story.getState().gossip.length
  for (let i = 0; i < 5; i++) story.burnCash()
  story.stashBag(); story.retrieveBag(); story.burnCash()
  assert.deepEqual(people(), after)
  assert.equal(story.getState().gossip.length, notes)
})

test('The same gesture twice wins nobody over, still calms them, and points somewhere else', () => {
  for (const npcId of NPC_IDS) {
    for (const gesture of ['empty_hands', 'crouch', 'back_away', 'wave']) {
      const story = from()
      const first = turn(story, npcId, { gesture })
      const before = story.getState().relationships[npcId].trust
      const second = turn(story, npcId, { gesture })
      assert.equal(second.trustDelta, 0, npcId + ' ' + gesture)
      assert.equal(story.getState().relationships[npcId].trust, before)
      assert.ok(second.suspicionDelta <= 0)
      assert.notEqual(second.caption, first.caption)
      if (npcId === 'tala') assert.ok(second.caption.length > 60 && /“/.test(second.caption), 'Tala should say what would help')
    }
  }
  const story = from()
  turn(story, 'tala', { gesture: 'empty_hands' })
  assert.match(turn(story, 'tala', { gesture: 'empty_hands' }).caption, /coaster|broken boat/i)
  assert.ok(story.getState().relationships.tala.trust < 4, 'Empty hands alone used to be enough')
  story.acquire('salvage_flare')
  turn(story, 'tala', { gesture: 'offer_item' })
  assert.ok(story.getState().relationships.tala.trust >= 4, 'A bright gift says more')
})

const QUESTIONS = {
  leave: ['How do I get off this island?', 'how do i leave', 'Is there a boat?', 'When can we leave the reef?', 'Can you help me escape?', 'Can I pay you to take me home? I need a way out'],
  want: ['What do you want?', 'what do you need from me', 'How do I make you trust me?'],
  where: ['Where do I look?', 'What should I do now?', 'where should i go', 'I am lost'],
  elder: ['Who is the old man?', 'Who is Oru?', 'What does the old man want?', 'What is the smoke?'],
  money: ['What about the money?', 'Can I buy something?', 'Can I leave the money here?', 'Should I burn it?'],
  compass: ['Where is the compass?', 'What is this compass for?'],
  flare: ['What about the flare?', 'What is that mast out there?'],
  battery: ['What does the battery do?', 'Does the radio work?'],
  caves: ['Where are the caves?', 'Where can I hide the bag?'],
  post: ['What is the carved post?', 'What do the markings mean?'],
  kael: ['Who is the man with the spear?', 'How do I get past the watcher?'],
  self: ['Who are you?', 'How do you speak English?'],
}

test('The obvious questions are understood', () => {
  for (const [topic, asked] of Object.entries(QUESTIONS)) for (const say of asked) assert.equal(topicOf(say), topic, say)
  assert.equal(topicOf('Nice weather for a robbery'), null)
})

test('Every built-in line is true, fits, and carries its own clue', () => {
  for (const id of CLUE_IDS) {
    const { fact, tala, oru } = CLUES[id]
    assert.ok(carries(id, fact), id + ' fact')
    assert.equal(falseNote(fact), null, fact)
    assert.ok(carries(id, tala[0]) && tala[0].length <= 160, id)
    for (const line of [...tala, oru]) assert.equal(falseNote(line), null, line)
    assert.ok(oru.length <= 180)
  }
})

/** Every combination of what has been found, hidden, read and won, as saves. */
function* stages() {
  const warm = (trust, seen) => ({ trust, suspicion: 1, met: true, history: seen ? [{ gesture: 'empty_hands', caption: 'Yes.', action: 'watch' }] : [] })
  for (const people of [{}, { kael: warm(1) }, { tala: warm(0) }, { tala: warm(2, true) }, { tala: warm(5) }, { oru: warm(4) },
    { tala: warm(5), oru: warm(1, true) }, { tala: warm(5), oru: warm(4) }]) {
    for (let bits = 0; bits < 512; bits++) {
      const on = n => !!(bits & (1 << n))
      const inventory = SALVAGE.filter((_, i) => on(i) && !on(8))
      yield { relationships: people, bagState: on(3) ? 'stashed_caves' : on(4) ? 'dropped' : 'carried', inventory,
        flags: { salvagedCompass: on(0), salvagedFlare: on(1), salvagedBattery: on(2), foundTotem: on(5), burnedCash: on(6), seenSmoke: on(7), stashedCashInCaves: on(3) } }
    }
  }
}

test('Whatever is asked, whenever it is asked, the built-in answer answers it', () => {
  for (const save of stages()) {
    const story = from(save)
    const s = story.getState()
    for (const npcId of ['tala', 'oru']) {
      for (const [topic, [say]] of Object.entries(QUESTIONS)) {
        const request = story.request(npcId, { say, talaPresent: true, trespassing: npcId === 'oru' })
        if (npcId === 'oru' && !request.talaTranslating) continue
        assert.equal(request.clue, clueFor(npcId, topic, s))
        const decision = fallbackDecision(request)
        const said = npcId === 'tala' ? decision.caption : decision.translationHint
        assert.ok(said.length <= 240)
        if (npcId === 'tala') assert.ok(carries(request.clue, said), `${request.clue}: ${said}`)
        assert.equal(falseNote(said), null, said)
        assert.ok(decision.suggestedChoices.length >= 2 && decision.suggestedChoices.length <= 3)
        for (const c of decision.suggestedChoices) if (c.say) assert.ok(topicOf(c.say), c.say)
      }
    }
  }
})

test('The answer to “how do I leave” moves with the run', () => {
  const story = from()
  const ask = () => { const r = story.request('tala', { say: 'How do I get off this island?' }); return [r.clue, fallbackDecision(r).caption] }
  assert.equal(ask()[0], 'leave_compass')
  assert.match(ask()[1], /compass/i)
  story.acquire('salvage_compass')
  assert.equal(ask()[0], 'leave_hands')
  turn(story, 'tala', { gesture: 'offer_item' })
  assert.equal(ask()[0], 'leave_elder')
  assert.match(ask()[1], /old one/i)
  for (const gesture of ['empty_hands', 'crouch']) turn(story, 'oru', { gesture, talaPresent: true, trespassing: true })
  assert.equal(ask()[0], 'leave_ready')
  assert.match(ask()[1], /canoe.*cove/i)
  assert.deepEqual(story.availableEndings(), ['smart_escape'])
  assert.match(fallbackDecision(story.request('oru', { say: 'When can we leave?', talaPresent: true })).translationHint, /canoe.*cove/i)
})

test('A live line is used when it is true and answers, and not otherwise', () => {
  const story = from()
  const request = story.request('tala', { say: 'How do I get off this island?', routine: 'fishing' })
  const live = (caption, extra = {}) => reconcileDecision(request, { ...fallbackDecision(request), source: 'cloud', caption, ...extra })
  const local = fallbackDecision(request).caption
  const good = 'Tala watches the float. “Canoe need compass. Compass on reef, by coaster. You swim, yes?”'
  assert.equal(live(good).caption, good)
  assert.equal(live(good, { action: 'beckon_to_elder' }).action, 'watch', 'She does not walk away from the thing she is pointing at')
  for (const bad of [
    'Tala shrugs. “You bring me bright fender, then we talk compass.”', // the reply that started this
    'Tala kicks the black sand. “Compass on reef.”',
    'Tala nods inland. “Oru has spear. Ask him for compass.”',
    'Tala smiles. “Big sea. Small man. Good luck.”', // true, and no help
    'Tala digs for shellfish. “Compass on reef, by coaster.”', // she is fishing
  ]) assert.equal(live(bad).caption, local, bad)
  const choices = live(good, { suggestedChoices: [{ label: 'Find a fender', say: 'Where is the fender?' }, { label: 'Sing', say: 'La la la' },
    { label: 'Give compass', gesture: 'offer_item' }, { label: 'Ask about the canoe', say: 'Where is the canoe?' }] }).suggestedChoices
  assert.ok(choices.some(c => c.label === 'Ask about the canoe'))
  assert.ok(choices.length >= 2 && choices.every(c => workable(c, request)), JSON.stringify(choices))
  // Both sides reconcile. The second pass must not undo the first.
  assert.deepEqual(reconcileDecision(request, live(good)), live(good))
  assert.deepEqual(reconcileDecision(request, live('“Fender.”')), live('“Fender.”'))
})

test('The lead is always there, always short, and says nothing it should not', () => {
  const seen = new Map()
  for (const save of stages()) {
    const s = from(save).getState()
    for (const done of [[], ['smart_escape'], ['stealth_heist', 'burn_the_bag'], ENDING_IDS]) {
      const now = currentLead(s, done)
      assert.deepEqual(now, currentLead(s, done))
      const all = [now, now.second, now.third].filter(Boolean)
      assert.equal(new Set(all.map(l => l.id)).size, all.length)
      for (const l of all) {
        assert.ok(l.id && l.title && l.text)
        assert.ok(l.text.length <= 140, l.text.length + ' ' + l.text)
        assert.doesNotMatch(l.title + ' ' + l.text, /\d|\btrust\b/i)
        assert.equal(falseNote(l.text), null, l.text)
        assert.ok(!seen.has(l.id) || seen.get(l.id).title === l.title)
        seen.set(l.id, l)
      }
      const text = all.map(l => l.text).join(' ')
      // Anything open says where to go; anything found says what it is for
      const open = openEndings(s)
      if (open.length && !done.length) assert.ok(['canoe', 'quiet_go', 'fire_go'].includes(now.id), now.id)
      if (open.includes('smart_escape')) assert.match(text, /canoe is at the landing cove/)
      if (open.includes('stealth_heist')) assert.match(text, /Go to the landing cove/)
      if (open.includes('burn_the_bag')) assert.match(text, /camp fire/)
      if (s.flags.salvagedFlare || s.flags.burnedCash) assert.match(text, /fire/)
      if (s.flags.burnedCash && !s.flags.salvagedFlare) assert.match(text, /hotter.*mast/)
      if (s.flags.foundTotem || s.flags.salvagedBattery || s.flags.foundCaves) assert.ok(all.some(l => l.id.startsWith('quiet_')))
      if (!open.length && !done.length) assert.ok(!/^(?:quiet|fire|flare)/.test(now.id), 'The canoe comes first: ' + now.id)
    }
  }
  if (process.argv.includes('--lines')) for (const l of seen.values()) console.log(`${l.id}\n  ${l.title}\n  ${l.text}`)
  const story = from()
  const ids = [currentLead(story.getState()).id]
  const step = act => { act(); ids.push(currentLead(story.getState()).id) }
  step(() => story.discover('seenSmoke'))
  step(() => turn(story, 'tala', { gesture: 'wave' }))
  step(() => turn(story, 'tala', { gesture: 'empty_hands' }))
  step(() => story.acquire('salvage_compass'))
  step(() => turn(story, 'tala', { gesture: 'offer_item' }))
  step(() => turn(story, 'oru', { gesture: 'empty_hands', trespassing: true }))
  step(() => turn(story, 'oru', { gesture: 'crouch', trespassing: true }))
  assert.deepEqual(ids, ['diver', 'smoke', 'tala_hands', 'tala_bright', 'offer_compass', 'oru', 'oru_sit', 'canoe'])
})

test('Ways off are remembered across drops and survive bad storage', () => {
  const data = new Map()
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
  const ways = createWaysOff(storage)
  assert.deepEqual(ways.found(), [])
  ways.add('burn_the_bag'); ways.add('smart_escape'); ways.add('burn_the_bag')
  createStoryState(storage).reset()
  assert.ok(data.has(SAVE))
  assert.deepEqual(createWaysOff(storage).found(), ['smart_escape', 'burn_the_bag'])
  for (const junk of ['', '{', 'null', '42', '{"0":"smart_escape"}', '["swam_home",null]']) {
    assert.deepEqual(createWaysOff({ getItem: () => junk, setItem() {} }).found(), [], junk)
  }
  const denied = () => { throw new Error('blocked') }
  const shut = createWaysOff({ getItem: denied, setItem: denied })
  shut.add('stealth_heist')
  assert.deepEqual(shut.found(), ['stealth_heist'])
})

function fall(radio, state, from_ = 290, step = 0.4) {
  const lines = []
  for (let y = from_; y > 0; y -= step) { const line = radio.dropLine(y, state); if (line) lines.push([Math.round(y), line]) }
  return lines
}
test('Vince says three things on the way down, once each, and something else the next time', () => {
  const none = createWaysOff(null)
  const state = from().getState()
  const radio = createEarpiece(none)
  const first = fall(radio, state)
  assert.deepEqual(first.map(([y]) => y), [230, 150, 75])
  radio.reset()
  const second = fall(radio, state)
  assert.equal(second.length, 3)
  for (const [, line] of [...first, ...second]) {
    assert.ok(line.length < 110, line.length + ' ' + line)
    assert.match(line, /^Vince \[static\]/)
  }
  const said = first.map(([, line]) => line).join(' ')
  assert.match(said, /robbed a bank/); assert.match(said, /\$2\.4 million in the duffel/); assert.match(said, /Nobody’s coming/)
  assert.equal(new Set([...first, ...second].map(([, line]) => line)).size, 6)
  // Back on another day with a run in progress, he knows you
  const later = from(); turn(later, 'tala', { gesture: 'wave' })
  assert.deepEqual(fall(createEarpiece(none), later.getState()), second)
  later.stashBag()
  for (const [, line] of fall(createEarpiece(none), later.getState())) assert.ok(line.length < 110, line)
  // Joined late, once the opening has finished: the first line, at once
  assert.equal(fall(createEarpiece(none), state, 212)[0][1], first[0][1])
  assert.equal(fall(createEarpiece(none), state, 212).length, 3)
})
