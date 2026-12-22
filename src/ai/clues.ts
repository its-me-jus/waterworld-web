import type { ClueId, NpcAction, NpcId, NpcRoutine, StoryState } from './contract.ts'
import { carriedSalvage, openEndings, remembers, warmed } from './progress.ts'

/**
 * What the islanders know, and which part of it answers the player right now.
 *
 * The page picks a clue id from the story. The server turns that id into a fact
 * for the model, and either side can check that a reply carries it. The words
 * themselves are here too, for when there is no model or it wandered off.
 */
export type Clue = {
  /** Told to the model as the truth. */
  fact: string
  /** Word beginnings. A reply with none of these has not answered. */
  words: readonly string[]
  /** What Tala says, spoken words only. Asked again, she moves on to the next. */
  tala: readonly string[]
  /** Tala's rough version of Oru. */
  oru: string
  /** What Tala does with her body while she says it. */
  action?: NpcAction
}

export const CLUES: Record<ClueId, Clue> = {
  leave_compass: {
    fact: 'The way off is the outrigger canoe, and nobody takes it past the reef without a compass. A brass compass lies on the reef beside the stranded coaster.',
    words: ['compass'],
    tala: ['Canoe go out. Canoe not come back, if no compass. Brass one sit on reef, beside broken boat. You fetch, we talk.',
      'Same answer. Compass first. On reef, beside coaster. Round, brass, not moving. You will manage.'],
    oru: 'He say canoe know the water. Canoe not know north. Find compass, on reef by broken boat.',
  },
  where_reef: {
    fact: 'The place to look is the reef beside the stranded coaster. A brass compass lies there, in shallow water when the tide is low.',
    words: ['coaster', 'broken boat', 'reef'],
    tala: ['Look in water, not in trees. Coaster spill everything on reef. Brass compass beside it. Low tide better.',
      'Reef. By broken boat. I say it slower next time, same words.'],
    oru: 'He say sea keep good things by broken boat. Brass compass. Look on reef.',
  },
  leave_hands: {
    fact: 'The compass is found and the outrigger canoe is the way off, but Tala does not take strangers yet. Empty hands, kneeling, giving her room or a bright gift would change her mind.',
    words: ['hand', 'palm', 'bright', 'kneel', 'sit low', 'room'],
    tala: ['Compass, good. Canoe, good. You, I not know yet. Show hand. Sit low. Bright thing is faster.',
      'Manual say inspect cargo before loading. You are cargo. Hands where I see them.'],
    oru: 'He say canoe is for friends. Show the girl good hands.',
  },
  leave_elder: {
    fact: 'Only Oru is left to ask. He is the old man by the camp fire, under the smoke, and he knows when the tide opens the reef. He watches hands, not money.',
    words: ['old one', 'old man', 'oru', 'fire', 'smoke'],
    tala: ['Old one know when tide open reef. Sit by his fire. Show hand, not paper. Then we go.',
      'Still old one. By fire. He is slow yes, but is only yes we have.'],
    oru: 'He not finish looking at you. Sit by fire. Open hand. Then he talk tide.',
    action: 'beckon_to_elder',
  },
  leave_ready: {
    fact: 'Everything is ready. The outrigger canoe waits at the landing cove. Tala and Oru both agree the visitor can go.',
    words: ['cove', 'canoe'],
    tala: ['Canoe is at landing cove. Old one say yes. I say yes. Why you still standing?',
      'Cove. Canoe. You sit in middle and touch nothing.'],
    oru: 'He say canoe wait at landing cove. Go while sea is looking other way.',
    action: 'guide_escape',
  },
  want_hands: {
    fact: 'Before anything else, the islander wants to see empty hands. Money means nothing here.',
    words: ['hand', 'palm', 'finger'],
    tala: ['I want see both hand, nothing in them. Never the green paper.',
      'Hand. Open. Like fish on table.'],
    oru: 'He want to see hand with nothing in it. Rare thing, he say.',
  },
  want_bright: {
    fact: 'Tala likes bright salvage. There is some lying on the reef beside the stranded coaster.',
    words: ['bright', 'shiny', 'brass', 'coaster', 'broken boat'],
    tala: ['Something bright. Green paper is not bright, is sad. Broken boat drop shiny things all over reef.',
      'Bright! From coaster! That is me using capital letters.'],
    oru: 'He say bring the girl a bright thing from broken boat.',
  },
  want_offer: {
    fact: 'The visitor is already carrying a bright piece of salvage. The islander would take it as a gift: put it in the hand and offer it.',
    words: ['bright', 'shiny', 'give', 'gift', 'offer', 'hold it out'],
    tala: ['You have bright thing in pocket. I see it. Hold it out, give. Cargo rule number four: deliver.',
      'Bright thing. Your pocket. My hand. Is very short trip.'],
    oru: 'He see bright thing you carry. You give, he will not say no.',
  },
  want_manners: {
    fact: 'No more gifts are needed. Quiet manners win the islanders over: kneel, wave, give them room, do not hurry.',
    words: ['kneel', 'sit', 'low', 'wave', 'room', 'slow'],
    tala: ['No more things. Things finish. Kneel, wave, give little room. Be guest, not weather.',
      'Slow. Low. Quiet. Like crab, but friendly crab.'],
    oru: 'He say sit low, give room. He like people who are not in hurry.',
  },
  elder_hands: {
    fact: 'The old man is Oru, the elder. He sits by the camp fire, under the smoke, with a staff. He knows when the tide opens the reef. He watches hands, not money, and has no English.',
    words: ['oru', 'tide', 'fire', 'hand'],
    tala: ['That is Oru. He sit by fire and know tide better than tide do. Show him hand, not paper. No English. He is lucky.',
      'Oru. Fire. Staff. If he look at your hands long time, is good. If short time, also good, but less.'],
    oru: 'He say he is Oru. He keep fire, he keep tide. You, he is still deciding. Show hand.',
    action: 'beckon_to_elder',
  },
  elder_friend: {
    fact: 'Oru, the elder, has taken to the visitor. He will say when the tide opens the reef for the canoe.',
    words: ['oru', 'tide', 'reef', 'like you'],
    tala: ['Oru like you. I know, I also was surprised. He will say when reef open for canoe.',
      'Oru ask if you eat today. From him this is long speech.'],
    oru: 'He say you sit well. When tide open reef, he will tell.',
  },
  money_wet: {
    fact: 'Dollars buy nothing on the island. The bag can be hidden on a dry shelf in the tidal caves. On the camp fire the money is too wet to do more than smoulder.',
    words: ['cave', 'fire', 'burn'],
    tala: ['Wet leaf with face on. Here it buy nothing. Tidal cave has dry shelf, if you love it. Camp fire chew it slow, if you not.',
      'Still leaf. Cave hide it. Fire only chew it, too wet. Shop is not open, because no shop.'],
    oru: 'He say this leaf make bad tea. Bad fire also. Too wet.',
  },
  money_smoulder: {
    fact: 'Wet money only smoulders on the camp fire. Something hotter would make the whole bag catch: the signal flare, on the rock by the leaning mast of the Wanderer, far out past the reef.',
    words: ['mast', 'wanderer', 'fire stick', 'flare', 'hotter'],
    tala: ['Your leaf is too wet, it only smoke and complain. Fire stick is hotter. Is on rock by far mast, past reef.',
      'Hotter thing. Fire stick. Far mast. I say it in order of swimming.'],
    oru: 'He say leaf need hotter friend. Old ship had fire stick. Far mast, on the rock.',
  },
  money_hidden: {
    fact: 'The bag is hidden on the dry shelf in the tidal caves, and nobody here wants it. The marks on the carved post and the radio could get it out quietly.',
    words: ['cave', 'post', 'radio'],
    tala: ['Bag sleep in cave. Nobody want it, so very safe. Post know quiet road out. Radio can call boat.',
      'Still in cave. I did not count it. Counting is where trouble start.'],
    oru: 'He say cave has it. Cave has not complained.',
  },
  compass_lost: {
    fact: 'The brass compass lies on the reef beside the stranded coaster, in shallow water when the tide is low.',
    words: ['coaster', 'broken boat', 'reef'],
    tala: ['Compass? On reef, beside coaster. Captain drop it when he drop the ship.',
      'Beside broken boat. Not in. Beside. Captain was very thorough.'],
    oru: 'He say look beside broken boat, on reef. It wait there since the loud night.',
  },
  compass_found: {
    fact: 'This compass is exactly what the outrigger canoe needs to get past the reef. Tala is still making up her mind about the visitor.',
    words: ['canoe', 'north'],
    tala: ['Good brass! Still know north. Canoe need exactly this. Canoe also need me, and I am still thinking.',
      'Yes, yes, north. Canoe very happy. Now make me happy.'],
    oru: 'He say canoe will like this compass.',
  },
  flare_lost: {
    fact: 'The signal flare lies on the rock where the Wanderer broke up, by her leaning mast, far out past the reef. It is a long swim. The flare is damp, but it still burns very hot.',
    words: ['mast', 'wanderer', 'far'],
    tala: ['See mast, far out? Old ship, Wanderer. Fire stick lie on rock beside it. Long swim. Bring both lungs.',
      'Same place. Mast. Far. You can ask again, sea not get shorter.'],
    oru: 'He say far mast, old rock. Fire stick there. He is too old. You look almost young enough.',
  },
  flare_found: {
    fact: 'The flare is too damp to call a boat by itself, but it still burns very hot. On the camp fire, in with the whole bag of wet money, it would make the money catch, and a boat would come to that smoke.',
    words: ['fire', 'smoke', 'burn'],
    tala: ['Too wet to fly. Still very hot. Put it in camp fire with your leaf, all your leaf, and boat come look.',
      'Fire stick make wet leaf burn. Camp fire, stick, whole bag. Then stand back. Manual is clear about stand back.'],
    oru: 'He say hot stick and wet leaf, together, good fire. Big smoke, boat come look.',
  },
  battery_lost: {
    fact: 'A yellow radio battery lies on the reef by the bow of the stranded coaster.',
    words: ['coaster', 'broken boat', 'bow', 'reef'],
    tala: ['Radio food? By front of broken boat, on reef. Yellow. Fish do not want it, I asked.',
      'Front of broken boat. The pointy part. Yellow.'],
    oru: 'He say yellow thing sleep by broken boat, front end. He thought it was bad fruit.',
  },
  battery_found: {
    fact: 'The battery can wake the coaster’s old radio, and the radio can call a quiet boat to the landing cove. The bag can wait in the tidal caves, and the marks on the carved post show the channel.',
    words: ['radio', 'cove', 'post', 'cave'],
    tala: ['Radio food! Now quiet boat can come to cove. Cave for the bag, post for the road. Then you go like smoke.',
      'Radio, cave, post. Three quiet things. You are fourth, if you try.'],
    oru: 'He say yellow thing make radio talk. Cave and post do the rest.',
  },
  quiet_caves: {
    fact: 'The tidal caves open about six metres down, under the reef. Inside is air and a dry shelf where a bag can wait unseen.',
    words: ['cave', 'shelf', 'dry'],
    tala: ['Tidal cave. Go down under rock, hold breath, come up inside. Dry shelf. Bag sit there, nobody count it.',
      'Cave. Shelf. Bag. In this order. Breathe before, not during.'],
    oru: 'He say cave keep secret better than girl do. Put bag on dry shelf.',
    action: 'beckon_to_caves',
  },
  quiet_post: {
    fact: 'The carved post stands on the beach just above the landing cove. Its marks show a quiet channel out through the reef.',
    words: ['post', 'mark', 'channel', 'carv'],
    tala: ['Carved post, on beach above landing cove. Marks are old road through reef. Put finger in, follow.',
      'Post. Read it with finger. It has better grammar than me.'],
    oru: 'He say old hands cut marks in post, up from cove. Quiet road through reef.',
  },
  post_read: {
    fact: 'The marks on the carved post are a quiet channel out through the reef from the landing cove. The radio could call a boat to it, and the bag could wait in the tidal caves.',
    words: ['road', 'channel', 'radio', 'cave'],
    tala: ['You read it? Good. Quiet road through reef. Radio to call, cave to keep bag, road to go. Three things.',
      'Road is same road. Post not change its mind, is wood.'],
    oru: 'He say now you know the road. Radio call, cave hide, road go.',
  },
  quiet_ready: {
    fact: 'The bag is hidden, the marks are read and the battery is found. The visitor can slip away from the landing cove.',
    words: ['cove'],
    tala: ['Radio awake. Road known. Bag hiding. Go to landing cove and be very boring.',
      'Cove. Quiet. I did not see you. I am not seeing you now.'],
    oru: 'He say go to landing cove. He will look at fire. He will look at it long time.',
    action: 'guide_escape',
  },
  kael: {
    fact: 'Kael guards the path to the camp and is the only islander with a spear. Open hands and slow steps calm him. A raised spear or money does not.',
    words: ['hand', 'palm', 'slow'],
    tala: ['Kael guard path. He is long spear with man attached. Show palms, step slow. No green leaf.',
      'Open hand. Slow step. He only chase fast things, and you are not even fast.'],
    oru: 'He say Kael is good boy, sharp end forward. Open hand, slow foot.',
  },
  self: {
    fact: 'Tala dives the reef. Her English comes from cargo manuals. Oru keeps the camp fire.',
    words: ['tala', 'manual', 'cargo', 'dive', 'oru'],
    tala: ['Tala. I dive, I find, I read. English is from cargo manual, so if you are on fire I know exactly what to say.',
      'Still Tala. Page one of manual: state name once.'],
    oru: 'He is Oru. He keep the fire. He ask who keep you.',
  },
}

/** Has this reply said what it was meant to? */
export function carries(id: ClueId, text: string) {
  return new RegExp('\\b(?:' + CLUES[id].words.join('|') + ')', 'i').test(text)
}

export type Topic = 'flare' | 'battery' | 'compass' | 'caves' | 'post' | 'wreck' | 'kael' | 'elder' | 'self'
  | 'leave' | 'money' | 'want' | 'where'

// The most particular subject wins: "where is the compass" is about the compass.
const TOPICS: ReadonlyArray<[Topic, RegExp]> = [
  ['flare', /\bflares?\b|\bwanderer\b|\bmast\b|\bschooner\b/i],
  ['battery', /\bbatter(?:y|ies)\b|\bradio\b/i],
  ['compass', /\bcompass\b/i],
  ['caves', /\bcaves?\b|\bstash|\bhid(?:e|den|ing)\b/i],
  ['post', /\bposts?\b|\btotem\b|\bcarv|\bmarkings?\b|\bmarks\b/i],
  ['wreck', /\bcoaster\b|\bwreck|\bbroken (?:boat|ship)\b|\bship\b/i],
  ['kael', /\bkael\b|\bspear\b|\bguards?\b|\bwatcher\b|\b(?:tall|big|angry) (?:man|guy|one|fellow)\b/i],
  ['elder', /\bold (?:man|one|guy|fellow|chap)\b|\belders?\b|\boru\b|\bcamp\b|\bsmoke\b/i],
  ['self', /\bwho are you\b|\byour name\b|\byou called\b|\bspeak english\b|\b(?:your|learn(?:ed|t)?) english\b|\babout you(?:rself)?\b/i],
  ['leave', /\bleav(?:e|ing)\b(?! (?:the |my |this |that |all )?(?:money|cash|bag|duffel|it)\b)|\bescape\b|\b(?:get|getting|way|ride|lift) (?:me |us )?(?:off|out|away|home|back)\b|\bgo(?:ing)? home\b|\brescued?\b|\bboats?\b|\bcanoe\b|\bcross\b|\bsail\b|\btides?\b|\bmainland\b|\bchannel\b|\bpast the reef\b/i],
  ['money', /\bmoney\b|\bcash\b|\bdollars?\b|\bbills\b|\bbag\b|\bduffel\b|\bbank\b|\bmillions?\b|\bburn|\b(?:pay|buy|bribe|sell)\b/i],
  ['want', /\b(?:you|he|she|they|we)\b.*\b(?:want|like|need)\b|\bwant from\b|\b(?:give|bring|get|do for|help) (?:you|him|her)\b|\btrust\b|\bfriends?\b/i],
  ['where', /\bwhere\b|\blook(?:ing)?\b|\bsearch\b|\bfind\b|\bwhat (?:now|next|do i do|should i|can i)\b|\bhelp\b|\blost\b|\bhint\b/i],
]
export function topicOf(say: string | undefined): Topic | null {
  return say ? TOPICS.find(([, pattern]) => pattern.test(say))?.[0] ?? null : null
}

/** The next step toward the canoe. */
function toCanoe(s: StoryState): ClueId {
  if (!s.flags.salvagedCompass) return 'leave_compass'
  if (!warmed(s, 'tala')) return 'leave_hands'
  return warmed(s, 'oru') ? 'leave_ready' : 'leave_elder'
}
/** What would bring this islander round. */
function wish(npcId: NpcId, s: StoryState): ClueId {
  if (warmed(s, npcId)) return toCanoe(s)
  if (carriedSalvage(s).length) return 'want_offer'
  if (!remembers(s.relationships[npcId].history, 'empty_hands')) return 'want_hands'
  if (npcId !== 'tala') return 'want_manners'
  if (!s.flags.salvagedCompass || !s.flags.salvagedBattery) return 'want_bright'
  return s.flags.salvagedFlare ? 'want_manners' : 'flare_lost'
}
/** The true answer to a question, as things stand. */
export function clueFor(npcId: NpcId, topic: Topic, s: StoryState): ClueId {
  const quiet = openEndings(s).includes('stealth_heist')
  switch (topic) {
    case 'leave': return toCanoe(s)
    case 'where': return s.flags.salvagedCompass ? toCanoe(s) : 'where_reef'
    case 'want': return wish(npcId, s)
    case 'elder': return warmed(s, 'oru') ? 'elder_friend' : 'elder_hands'
    case 'money':
      if (s.bagState === 'stashed_caves') return quiet ? 'quiet_ready' : 'money_hidden'
      return !s.flags.burnedCash ? 'money_wet' : s.flags.salvagedFlare ? 'flare_found' : 'money_smoulder'
    case 'compass': return !s.flags.salvagedCompass ? 'compass_lost' : warmed(s, 'tala') ? toCanoe(s) : 'compass_found'
    case 'flare': return s.flags.salvagedFlare ? 'flare_found' : 'flare_lost'
    case 'battery': return !s.flags.salvagedBattery ? 'battery_lost' : quiet ? 'quiet_ready' : 'battery_found'
    case 'caves': return s.bagState !== 'stashed_caves' ? 'quiet_caves' : quiet ? 'quiet_ready' : 'money_hidden'
    case 'post': return !s.flags.foundTotem ? 'quiet_post' : quiet ? 'quiet_ready' : 'post_read'
    case 'wreck': return !s.flags.salvagedCompass ? 'compass_lost' : !s.flags.salvagedBattery ? 'battery_lost' : toCanoe(s)
    case 'kael': return 'kael'
    case 'self': return 'self'
  }
}
/** Where a gesture they have already seen should send the player instead. */
export function nudgeFor(npcId: NpcId, s: StoryState): ClueId {
  return wish(npcId, s)
}

// —— what is and is not on the island ——————————————————————————————

/** The whole list, as the model is told it. Anything the player can pick up, use or walk to is here. */
export const ISLAND = `- Beaches of pale sand, palms and rainforest on a small volcanic island. The sand is pale, never black.
- The landing cove, and the reef that closes it off from open water.
- The stranded coaster: a small rusted cargo ship lying on the reef beside the landing cove. Also called the broken boat.
- The Wanderer: an old wrecked schooner far out at sea. Only her leaning mast and a rock stand clear.
- The brass compass: on the reef beside the coaster.
- The radio battery, yellow: on the reef by the coaster's bow. It can wake the coaster's old radio.
- The signal flare: on the rock by the Wanderer's mast, far out. Too damp to fly, still very hot when lit.
- The outrigger canoe: the islanders' own, and the way off for a friend with a compass.
- The tidal caves: they open underwater, below the reef. A dry shelf inside.
- The carved post: on the beach above the landing cove. Its marks show a channel through the reef.
- The camp: a fire and thatched roofs down the coast from the landing cove, under the smoke.
- The visitor's duffel of wet US dollars, worth nothing here. On the camp fire it only smoulders, unless the flare goes in with it.`

/** What the player can see of each islander at their work. */
export const SCENES: Record<NpcRoutine, string> = {
  fishing: 'standing at the edge of the reef, fishing with a hand line and a float',
  gathering: 'bent over the wet sand at the tideline, gathering shellfish',
  hearth: 'by the camp fire, under the thatch',
  guard: 'on watch under the eaves of the thatch',
}
const sceneWords: Partial<Record<NpcRoutine, RegExp>> = {
  fishing: /\bfloat\b|\b(?:fishing|hand) line\b|\breels?\b|\bcasts?\b/i,
  gathering: /\bshellfish\b|\bclams?\b/i,
  hearth: /\bcoals?\b|\bembers?\b|\bhearth\b|\bthatch\b/i,
}
/** Narration that puts an islander at work they are not doing. */
export function offScene(caption: string, routine: NpcRoutine | undefined) {
  if (!routine) return null
  const told = caption.replace(/“[^”]*”|"[^"]*"/g, ' ')
  for (const [other, words] of Object.entries(sceneWords)) {
    const match = other !== routine && told.match(words)
    if (match) return match[0]
  }
  return null
}

// Things a model likes to put on a beach. None of them is here, and a player told to fetch one would look for ever.
const strays = /\b(?:fenders?|ropes?|anchors?|lanterns?|lamps?|torch(?:es)?|kni(?:fe|ves)|axes?|hatchets?|machetes?|hammers?|mirrors?|buoys?|propellers?|engines?|motors?|fuel|petrol|gasoline|diesel|telescopes?|binoculars|spyglass|sextants?|maps?|charts?|tarps?|barrels?|crates?|toolbox|wrench|spanners?|necklaces?|pearls?|jewels?|diamonds?|gold|silver|coins?|keys?|whistles?|chains?|copper|antennas?|guns?|pistols?|rifles?|phones?|helicopters?|rafts?|life ?jackets?)\b/i
const errands = /\b(?:bring|fetch|find|get|give|need|want|trade)\b[^.!?”]{0,28}\b(?:paddles?|oars?|nets?|hooks?|food|fruit|coconuts?|mangos?|fish|shells?|wood|cloth|rice|sugar|coffee|chocolate|cigarettes?|shoes?|boots?|hats?|bottles?)\b/i
const untrue = /\b(?:black|dark|gr[ae]y|volcanic) (?:sand|beach)|\b(?:oru|old (?:one|man)|elder)(?:’s|'s)?\b[^.!?”]{0,40}\bspear|\b(?:her|tala(?:’s|'s)) spear/i
/** The first thing in a line that is not so, or not on the island. Null when it is all true. */
export function falseNote(text: string): string | null {
  return (text.match(strays) ?? text.match(untrue) ?? text.match(errands))?.[0] ?? null
}
