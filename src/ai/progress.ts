import type { EndingId, NpcId, PlayerGesture, Salvage, StoryState } from './contract.ts'

/** How far a run has come. Pure reads of the story, shared by the notes, the dialogue and the endings. */
export const WAD = 10_000
/** Where an islander stops putting up with you and starts helping. */
export const WARM: Record<NpcId, number> = { kael: 3, tala: 4, oru: 3 }
export const SALVAGE_FLAGS = {
  salvage_compass: 'salvagedCompass',
  salvage_flare: 'salvagedFlare',
  radio_battery: 'salvagedBattery',
} as const satisfies Record<Salvage, keyof StoryState['flags']>

export function isSalvage(item: unknown): item is Salvage {
  return typeof item === 'string' && Object.hasOwn(SALVAGE_FLAGS, item)
}
/** What the notes call "At ease": they have met you, they like you, and nothing you did lately has them worried. */
export function atEase(s: StoryState, id: NpcId) {
  const r = s.relationships[id]
  return r.met && r.trust >= 4 && r.suspicion < 4
}
export function warmed(s: StoryState, id: NpcId) {
  return s.relationships[id].met && s.relationships[id].trust >= WARM[id]
}
/** Everything pulled out of the water so far, including what has since been given away. */
export function foundSalvage(s: StoryState): Salvage[] {
  return (Object.keys(SALVAGE_FLAGS) as Salvage[]).filter(item => s.flags[SALVAGE_FLAGS[item]])
}
export function carriedSalvage(s: StoryState): Salvage[] {
  return s.inventory.filter(isSalvage)
}
/** They remember the last few turns. A gesture still in there has already said what it had to say. */
export function remembers(history: ReadonlyArray<{ gesture?: PlayerGesture }>, gesture: PlayerGesture | undefined) {
  return !!gesture && history.some(turn => turn.gesture === gesture)
}
/**
 * The last wad is too wet to burn alone and too sad for the tide to take: every way off the island needs
 * something in the bag. Trying it on the fire still teaches you that money burns.
 */
export function canBurnWad(s: StoryState) {
  return !s.ending && s.bagState === 'carried' && (s.cashAmount >= 2 * WAD || !s.flags.burnedCash)
}
/** They have seen money smoulder, the bag is on their shoulder, and they have found the one thing hot enough. */
function canLight(s: StoryState) {
  return s.bagState === 'carried' && s.flags.burnedCash && s.flags.salvagedFlare
}
export function openEndings(s: StoryState): EndingId[] {
  if (s.ending) return []
  const open: EndingId[] = []
  if (warmed(s, 'tala') && warmed(s, 'oru') && s.flags.salvagedCompass) open.push('smart_escape')
  if (s.bagState === 'stashed_caves' && s.cashAmount >= WAD && s.flags.foundTotem && s.flags.salvagedBattery) open.push('stealth_heist')
  // Wet money only smoulders. The flare is what makes the whole bag catch, and whoever holds it now will lend it.
  if (canLight(s)) open.push('burn_the_bag')
  return open
}
