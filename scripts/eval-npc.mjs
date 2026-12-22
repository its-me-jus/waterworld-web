/**
 * Ask the live islanders real questions and see what the player would be told.
 *
 *   node scripts/eval-npc.mjs                  the cases below, one at a time (one paid call each, two if Gemini is busy)
 *   node scripts/eval-npc.mjs cases.json       your own list, same shape
 *   node scripts/eval-npc.mjs --together 3     three at once, which is how the 502s showed up
 *   node scripts/eval-npc.mjs --only 2,5       some of them
 *   node scripts/eval-npc.mjs --dry            no network: a canned bad reply and a canned good one, to check this script
 *
 * It calls handleNpc directly, so the key is found the way the dev server finds it (environment, then .env.local, then
 * .env in the folder you run it from). The key is never read or printed here.
 *
 * A case: { npc, question?, gesture?, state?, routine?, talaPresent?, trespassing? }
 * `state` is any part of a save. What it leaves out is a fresh run.
 */
import { readFileSync } from 'node:fs'
import { handleNpc } from '../api/npc.ts'
import { falseNote, offScene } from '../src/ai/clues.ts'
import { fallbackDecision, lineProblem, workable } from '../src/ai/fallback-brain.ts'
import { normalizeDecision } from '../src/ai/contract.ts'
import { createStoryState } from '../src/ai/story-state.ts'

const warm = { trust: 5, suspicion: 1, met: true, history: [] }
const seenHands = { trust: 2, suspicion: 0, met: true, history: [{ gesture: 'empty_hands', action: 'watch', caption: 'Tala raises her palms to match.' }] }
const CASES = [
  { npc: 'tala', question: 'How do I get off this island?' },
  { npc: 'tala', question: 'How do I get off this island?', routine: 'fishing', state: { flags: { salvagedCompass: true }, inventory: ['salvage_compass'] } },
  { npc: 'tala', question: 'How do I get off this island?', state: { flags: { salvagedCompass: true }, relationships: { tala: warm } } },
  { npc: 'tala', question: 'How do I get off this island?', state: { flags: { salvagedCompass: true }, relationships: { tala: warm, oru: { ...warm, trust: 4 } } } },
  { npc: 'tala', question: 'What do you want?', routine: 'gathering' },
  { npc: 'tala', question: 'Where do I look?' },
  { npc: 'tala', question: 'Who is the old man?' },
  { npc: 'tala', question: 'What about the money?' },
  { npc: 'tala', question: 'What does this battery do?', state: { flags: { salvagedBattery: true }, inventory: ['radio_battery'] } },
  { npc: 'tala', question: 'Do you have a rope and an anchor I could use?' },
  { npc: 'tala', question: 'What is your favourite colour?' },
  { npc: 'tala', gesture: 'empty_hands' },
  { npc: 'tala', gesture: 'empty_hands', state: { relationships: { tala: seenHands } } },
  { npc: 'oru', question: 'When can we leave the reef?', talaPresent: true, state: { flags: { salvagedCompass: true }, relationships: { tala: warm } } },
  { npc: 'oru', question: 'What does he want from me?', talaPresent: true, state: { relationships: { tala: warm } } },
  { npc: 'kael', gesture: 'empty_hands' },
]

const args = process.argv.slice(2)
const after = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
const dry = args.includes('--dry')
const together = Math.max(1, Number(after('--together')) || 1)
const only = after('--only')?.split(',').map(Number)
const file = args.find((arg, i) => !arg.startsWith('--') && !['--together', '--only'].includes(args[i - 1]))
const cases = (file ? JSON.parse(readFileSync(file, 'utf8')) : CASES).map((c, i) => ({ ...c, number: i + 1 }))
  .filter(c => !only || only.includes(c.number))

// Listen in on the model's own words, before the game decides whether to use them. Only the reply is read, never the request.
const heard = new Map()
const network = globalThis.fetch
let canned = 0
globalThis.fetch = async (url, options) => {
  let response
  const turn = JSON.parse(JSON.parse(options.body).contents[0].parts[0].text)
  if (dry) {
    const bad = canned++ % 2 === 0
    const local = fallbackDecision(turn)
    response = Response.json({ candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({
      ...local, source: 'cloud', caption: bad ? 'Tala kicks the black sand. “Bring me bright fender.”' : local.caption.replace('“', '“Listen. '),
    }) }] } }] })
  } else response = await network(url, options)
  try {
    const body = await response.clone().json()
    heard.set(JSON.stringify([turn.npcId, turn.say, turn.gesture, turn.clue, turn.found]), body.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '')
  } catch { /* An error page: the status says enough. */ }
  return response
}

const words = d => [d.caption, d.utterance && '(' + d.utterance + ')', d.translationHint && '≈ ' + d.translationHint].filter(Boolean).join(' ')
let failed = 0, live = 0, answered = 0
async function ask(c) {
  const { state = {}, npc, question, gesture, routine, talaPresent, trespassing } = c
  const story = createStoryState({ getItem: () => JSON.stringify(state), setItem() {} })
  const turn = story.request(npc, { say: question, gesture, routine, talaPresent, trespassing })
  const started = performance.now()
  const response = await handleNpc(new Request('http://localhost/api/npc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(turn),
  }), dry ? { GEMINI_API_KEY: 'dry-run', GEMINI_NPC_MODEL: 'dry-run' } : {}, 'eval-' + c.number)
  const ms = Math.round(performance.now() - started)
  const lines = [`#${c.number} ${npc}  ${question ? JSON.stringify(question) : gesture ?? 'nothing'}${turn.routine ? '  [' + turn.routine + ']' : ''}${turn.clue ? '  clue ' + turn.clue : ''}`]
  if (response.status === 503) return { nokey: true }
  if (!response.ok) {
    failed++
    return { text: [...lines, `   HTTP ${response.status}  ${ms} ms  the player gets the built-in line: ${words(fallbackDecision(turn))}`].join('\n') }
  }
  answered++
  const final = await response.json()
  const raw = heard.get(JSON.stringify([turn.npcId, turn.say, turn.gesture, turn.clue, turn.found])) ?? ''
  let said = null
  try { said = normalizeDecision(JSON.parse(raw), turn, 'cloud') } catch { /* Not JSON. */ }
  const problem = said ? lineProblem(turn, said) : 'could not be read'
  if (!problem) live++
  lines.push(`   HTTP 200  ${ms} ms  ${problem ? 'BUILT-IN (' + problem + ')' : 'LIVE'}`, `   ${words(final)}`)
  if (problem && said) lines.push(`   model said: ${words(said)}`)
  const stray = falseNote(words(final)) ?? (npc === 'tala' ? offScene(final.caption, turn.routine) : null)
  lines.push(`   not on the list: ${stray ?? 'none'}`)
  lines.push(`   replies: ${final.suggestedChoices.map(r => r.label + (r.say ? ' “' + r.say + '”' : ' <' + r.gesture + '>') + (workable(r, turn) ? '' : ' (repeat)')).join(' | ')}`)
  return { text: lines.join('\n') }
}

for (let at = 0; at < cases.length; at += together) {
  for (const result of await Promise.all(cases.slice(at, at + together).map(ask))) {
    if (result.nokey) {
      console.error('No Gemini key found, so nothing was asked. Set GEMINI_API_KEY, or run this from the project folder with a .env.local.')
      process.exit(1)
    }
    console.log(result.text + '\n')
  }
}
console.log(`${cases.length} asked, ${answered} answered (${live} live lines, ${answered - live} built in), ${failed} failed.`)
process.exitCode = failed ? 1 : 0
