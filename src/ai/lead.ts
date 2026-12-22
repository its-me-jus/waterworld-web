import type { EndingId, StoryState } from './contract.ts'
import { carriedSalvage, openEndings, remembers, warmed } from './progress.ts'

/**
 * What you know, and what you could do about it. One line for the top of the
 * field notes, in the voice of someone who has had better weeks.
 *
 * Every line has to be true whenever it can be shown, so each one is written
 * for the exact state that picks it. No counts and no scores: the notes say
 * who, where and what, and the island does the rest.
 */
export type Lead = { id: string; title: string; text: string }
export type CurrentLead = Lead & { /** Another way off, once you have found a piece of it. */ second?: Lead; third?: Lead }

const lead = (id: string, title: string, text: string): Lead => ({ id, title, text })

/** By canoe: Tala, a compass, Oru, the cove. */
function byCanoe(s: StoryState): Lead {
  const { tala, oru, kael } = s.relationships
  const compass = s.flags.salvagedCompass
  const carried = carriedSalvage(s)
  if (openEndings(s).includes('smart_escape')) {
    return lead('canoe', 'The canoe is waiting', 'Tala will take you and Oru has nodded. The canoe is at the landing cove. Try to look like crew.')
  }
  if (!tala.met) {
    if (carried.includes('salvage_compass')) {
      return lead('compass_worth', 'A compass that still points', 'Brass, and it works. Whoever dives around the reef wreck would know what it is worth.')
    }
    if (oru.met) return lead('find_tala', 'Somebody speaks cargo', 'The old man has no English. The diver who works the reef wreck might have some.')
    if (kael.met) return lead('past_kael', 'The man with the spear', 'He guards the way to the smoke. Show him empty hands, or try whoever dives around the reef wreck.')
    return s.flags.seenSmoke
      ? lead('smoke', 'Not as deserted as promised', 'Smoke down the coast, so somebody cooks. Somebody else dives around the rusty coaster, off the landing cove.')
      : lead('diver', 'Not as deserted as promised', 'A rusty coaster sits on the reef, in sight of the landing cove. Somebody dives around it. Go and be polite.')
  }
  if (!warmed(s, 'tala')) {
    if (carried.length) {
      return carried.includes('salvage_compass')
        ? lead('offer_compass', 'A compass that still points', 'Tala would know what brass is worth. Put it in your hand and offer it to her.')
        : lead('offer_bright', 'Tala likes bright things', 'You are carrying one. Put it in your hand and offer it to her. Not the money.')
    }
    const seen = remembers(tala.history, 'empty_hands')
    if (!compass || !s.flags.salvagedBattery) {
      return seen
        ? lead('tala_bright', 'Tala is still deciding', 'She has seen your hands. Something bright off the coaster on the reef would say more.')
        : lead('tala_hands', 'What Tala wants', 'Tala wants to see empty hands. Something bright off the coaster would say more.')
    }
    if (!s.flags.salvagedFlare) {
      return lead('tala_far', 'Tala is still deciding', 'The coaster is picked clean. Something bright is left on the Wanderer’s rock, far out, or you could try manners.')
    }
    return lead('tala_manners', 'Tala is still deciding', seen
      ? 'She has seen your hands and your presents. Kneel, wave, give her room. Be less of an event.'
      : 'Out of presents. Empty hands, then: kneel, wave, give her room. Be less of an event.')
  }
  if (!compass) return lead('compass', 'Tala has a canoe', 'She will not cross the reef without a compass. A brass one went down with the coaster, and lies beside it.')
  if (!oru.met) return lead('oru', 'One old man to go', 'Tala will take you if Oru agrees. He sits by the fire, under the smoke, and watches hands, not money.')
  return remembers(oru.history, 'empty_hands')
    ? lead('oru_sit', 'Oru is thinking about it', 'Oru by the fire has seen your hands. Kneel, or leave him some room. He is in no hurry at all.')
    : lead('oru_hands', 'Oru is thinking about it', 'Oru by the fire watches hands, not money. Show him some with nothing in them.')
}

/** Quietly, with the bag: the caves, the post, the battery, the cove. */
function quietly(s: StoryState, looking: boolean): Lead | null {
  const { foundTotem: post, salvagedBattery: battery, foundCaves: caves } = s.flags
  const stashed = s.bagState === 'stashed_caves'
  if (openEndings(s).includes('stealth_heist')) {
    return lead('quiet_go', 'The quiet way out', 'Bag hidden, channel learnt, radio awake. Go to the landing cove and leave like nobody.')
  }
  if (stashed && battery) return lead('quiet_stash_battery', 'The quiet way out', 'The bag is hidden and the radio has a battery. The carved post above the landing cove knows the channel.')
  if (stashed && post) return lead('quiet_stash_post', 'The quiet way out', 'The bag is hidden and you know the channel. A radio could call a boat. The coaster lost a battery by its bow.')
  if (stashed) return lead('quiet_stash', 'The bag is hidden', 'Nobody will look in the tidal caves. The carved post above the landing cove has marks worth a proper look.')
  if (battery && post) return lead('quiet_battery_post', 'The quiet way out', 'You know the channel and could call a boat to it. First the bag has to vanish. The tidal caves are good at that.')
  if (battery) return lead('quiet_battery', 'A battery with some life in it', 'It could wake a radio and call a quiet boat. The carved post above the landing cove knows a quiet channel.')
  if (post) return lead('quiet_post', 'Marks on a post', 'They show a channel out past the landing cove. Handy for leaving quietly, if a radio could call a boat to it.')
  if (caves) return lead('quiet_caves', 'The tidal caves', 'One shelf in there stays dry. A bag could wait on it while its owner plans a quiet exit.')
  return looking ? lead('quiet_look', 'Somebody carved that post', 'The carved post above the landing cove has marks on it. Nobody carves that carefully for decoration.') : null
}

/** Loudly: the camp fire, something hotter than a camp fire, and everything you came for. */
function loudly(s: StoryState, looking: boolean): Lead | null {
  if (openEndings(s).includes('burn_the_bag')) {
    return lead('fire_go', 'A very expensive signal', carriedSalvage(s).includes('salvage_flare')
      ? 'The flare would make wet money catch. The whole duffel on the camp fire would be seen from any boat out there.'
      : 'You gave the flare away, but they will lend it for this. The whole duffel, on the camp fire. Any boat would turn.')
  }
  if (s.flags.burnedCash && s.flags.salvagedFlare) {
    return lead('fire_bag', 'Money only smoulders', 'The flare you found burns hotter. Bring the duffel back to the camp fire and the two would make a proper signal.')
  }
  if (s.flags.burnedCash) {
    return lead('fire_hotter', 'Money only smoulders', 'The camp fire wants something hotter. “World” can take you to the Wanderer’s rock, by the mast far out past the reef. A flare lies on it.')
  }
  if (s.flags.salvagedFlare) return lead('flare', 'A damp flare', 'Too damp to call a boat, but it still burns hot. The camp has a fire, and you came with a bag of wet paper.')
  return looking ? lead('fire_look', 'Smoke gets noticed', 'A big enough fire would turn a boat around. The camp has a fire, and you came with a bag of paper.') : null
}

/**
 * The lead, best first. `done` is the ways off already played on earlier runs:
 * those drop to the back, and the ones still missing get a first hint.
 */
export function currentLead(state: StoryState, done: readonly EndingId[] = []): CurrentLead {
  const open = openEndings(state)
  const looking = done.length > 0
  const ways = ([['smart_escape', byCanoe(state)], ['stealth_heist', quietly(state, looking && !done.includes('stealth_heist'))],
    ['burn_the_bag', loudly(state, looking && !done.includes('burn_the_bag'))]] as const)
    .filter((way): way is readonly [EndingId, Lead] => way[1] !== null)
    .map(([ending, line]) => ({ line, rank: (done.includes(ending) ? 2 : 0) + (open.includes(ending) ? 0 : 1) }))
    .sort((a, b) => a.rank - b.rank)
  const [first, second, third] = ways.map(way => way.line)
  return { ...first, ...(second ? { second } : {}), ...(third ? { third } : {}) }
}
