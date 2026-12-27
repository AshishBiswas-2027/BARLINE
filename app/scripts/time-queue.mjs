// How long the review queue takes on a project file, first use and after a correction. Prints yes/no per limit, because the output guard hides numbers.
// Usage: node --experimental-strip-types scripts/time-queue.mjs <project.json>
import { count } from './quiet.mjs'
import { readFileSync } from 'node:fs'
import { reviewQueue } from '../src/review/queue.ts'
import { commitCorrection, previewCorrection, startReview } from '../src/review/state.ts'
const text = readFileSync(process.argv[2], 'utf8')
const who = { by: 'TEST ONLY', at: '2026-01-01T00:00:00Z' }
const times = { 'first use': [], 'same revision again': [], 'after a correction': [] }
const timed = (name, f) => { const t = performance.now(); const r = f(); times[name].push(performance.now() - t); return r }
// A fresh copy each time, so nothing is remembered from the sample before.
for (let i = 0; i < 6; i++) {
  const s = startReview(JSON.parse(text))
  timed('first use', () => reviewQueue(s))
  timed('same revision again', () => reviewQueue(s))
  const f = s.project.fields.find((x) => x.name === 'cover' && x.value)
  const next = commitCorrection(s, previewCorrection(s, { fieldId: f.id, value: String(f.value + 5) }), { ...who, reason: 'test', assumption: 'test' })
  timed('after a correction', () => reviewQueue(next))
}
// The first round also loads and compiles the code, so it is reported apart.
for (const [name, [cold, ...list]] of Object.entries(times)) {
  const middle = [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
  const under = (ms) => ['a tenth', 'a quarter', 'half', 'one', 'two'][[100, 250, 500, 1000, 2000].findIndex((x) => ms < x)] ?? 'over two'
  console.log(name, '| samples', count(list), '| middle: under', under(middle), 'second | slowest: under', under(Math.max(...list)), '| cold start: under', under(cold))
}
