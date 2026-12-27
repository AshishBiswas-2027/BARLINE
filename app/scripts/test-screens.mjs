// Renders each screen to HTML in Node: finds crashes and wrong first texts without a browser. It does not test looks, clicks or drawings.
// Usage: node --experimental-strip-types scripts/test-screens.mjs [private project.json]
import { registerHooks } from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { transformWithOxc } from 'vite'
import { count } from './quiet.mjs'

// Screens are .tsx, which Node cannot read. Each one is translated first; the hook itself has to be synchronous.
const files = readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => f.endsWith('.tsx')).map((f) => f.slice(0, -4))
const ready = new Map()
for (const name of files) {
  const url = new URL(`../src/ui/${name}.tsx`, import.meta.url)
  const { code } = await transformWithOxc(readFileSync(url, 'utf8'), fileURLToPath(url), { jsx: { runtime: 'automatic', development: false } })
  ready.set(url.href, code)
}
registerHooks({ load: (url, context, next) => (ready.has(url) ? { format: 'module', source: ready.get(url), shortCircuit: true } : next(url, context)) })

const { createElement: h } = await import('react')
const { renderToString } = await import('react-dom/server')
const { SessionProvider } = await import('../src/ui/session.tsx')
const { DEFAULT_VIEW, reviewQueue } = await import('../src/review/queue.ts')
const { startReview, undo } = await import('../src/review/state.ts')
const { chooseOption, previewOption } = await import('../src/review/questions.ts')
const { DEMOS } = await import('../src/synthetic/demos.ts')
const [{ Overview }, { Quantities }, { Queue }, { History }, { Workspace }, { Checks }, { Corrections }, { References }] = await Promise.all(['Overview', 'Quantities', 'Queue', 'History', 'Workspace', 'Checks', 'Corrections', 'References'].map((n) => import(`../src/ui/${n}.tsx`)))

let failed = 0
const say = (name, ok) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name) }
const show = (state, screen, props = {}) => renderToString(h(SessionProvider, { id: 'test', initial: state, initialView: DEFAULT_VIEW, reviewer: 'Test', setReviewer() {}, close() {} }, h(screen, props))).replace(/<!-- -->/g, '')
const attempt = (name, make, ...texts) => { try { const html = make(); say(name, texts.every((t) => html.includes(t))) } catch (e) { console.log(String(e.message).slice(0, 200)); say(name, false) } }

for (const [id, demo] of Object.entries(DEMOS)) {
  const state = startReview(demo.make().project)
  attempt(`${id}: overview`, () => show(state, Overview), 'Download Excel', 'What is left')
  attempt(`${id}: quantities, queue and history`, () => state.project.members.map((m) => show(state, Quantities, { selected: m.id })).join('') + show(state, Queue) + show(state, History), '<h1>Risk queue</h1>', 'Nothing has changed yet')
  attempt(`${id}: checks and corrections`, () => show(state, Checks) + show(state, Corrections), '<h1>Engineering checks</h1>', '<h1>Corrections and approval</h1>')
  attempt(`${id}: every review item opens`, () => reviewQueue(state).map((i) => { const html = show(state, Workspace, { target: i.id }); if (!html.includes('<h1')) throw new Error('no question shown'); return html }).join(''))
}
const { ExportPage } = await import('../src/ui/Export.tsx')
const state = startReview(DEMOS['demo-questions'].make().project)
attempt('the export page says draft, revision and what is unknown before saving', () => show(state, ExportPage), 'Draft, and incomplete', 'DRAFT, NOT APPROVED, INCOMPLETE TOTAL', 'It is not zero', 'Included estimates', 'Download Excel')
attempt('a question shows its alternatives with their effect', () => show(state, Workspace, { target: 'question:lap' }), 'Which lap applies', 'Accept what is used now', 'The lap of the general note', 'Cannot tell from drawing', ' kg</span>')
attempt('a gap says that its steel is not in the total', () => show(state, Workspace, { target: 'question:anchorage' }), 'not calculated, and not in the total')
attempt('an estimate is labelled', () => show(state, Workspace, { target: 'question:zone' }) + show(state, Overview), 'Estimated', 'rests on values the drawings do not give')
const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const chosen = chooseOption(state, previewOption(state, 'question:lap', 'option-1'), { ...who, role: 'estimator', basis: 'assumption', note: 'x' })
attempt('the history offers undo and shows it when done', () => show(chosen, History) + show(undo(chosen, 1, { ...who, reason: 'y' }), History), 'Undo change 1', 'Change 1 was taken back', 'Save answers as a file')
attempt('an answered question can still be opened', () => show(chosen, Workspace, { target: 'question:lap' }), 'Lap length of the column bars')

attempt('the reference library lists its notes and says what it is', () => show(state, References), '<h1>References</h1>')

if (process.argv[2]) {
  const real = startReview(JSON.parse(readFileSync(process.argv[2], 'utf8')))
  const items = reviewQueue(real)
  // Texts are only searched here, never printed.
  let bad = []
  for (const i of items) try { if (!show(real, Workspace, { target: i.id }).includes('<h1')) bad.push(i.id) } catch { bad.push(i.id) }
  console.log('     private project: review items', count(items), '| that fail to open', count(bad))
  say('private project: every review item opens', bad.length === 0)
  attempt('private project: overview, queue and quantities', () => show(real, Overview) + show(real, Checks) + show(real, Corrections) + show(real, Queue) + show(real, Quantities, { selected: real.project.members.at(-1).id }), 'The total is incomplete')
}
process.exitCode = failed ? 1 : 0
