import type { EndingId } from './contract.ts'

/** The ways off the island this player has found, kept apart from the run so a fresh drop does not forget them. */
const KEY = 'waterworld.ways-off.v1'
export const ENDING_IDS: readonly EndingId[] = ['smart_escape', 'stealth_heist', 'burn_the_bag']
type WaysStorage = Pick<Storage, 'getItem' | 'setItem'>

function browserStorage(): WaysStorage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export function createWaysOff(storage: WaysStorage | null = browserStorage()) {
  const known = new Set<EndingId>()
  function read() {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(KEY) ?? '[]')
      if (Array.isArray(saved)) for (const id of ENDING_IDS) if (saved.includes(id)) known.add(id)
    } catch { /* Missing, blocked or scribbled on: what this visit has seen still counts. */ }
  }
  function found(): EndingId[] {
    read()
    return ENDING_IDS.filter(id => known.has(id))
  }
  function add(id: EndingId) {
    read()
    if (known.has(id)) return
    known.add(id)
    try { storage?.setItem(KEY, JSON.stringify(ENDING_IDS.filter(way => known.has(way)))) } catch { /* Remembered for this visit. */ }
  }
  return { found, add }
}
export type WaysOff = ReturnType<typeof createWaysOff>
