// Corrections, comparison of revisions, undo order and accepting an unusual quantity. Invented projects, values worked out by hand.
import assert from 'node:assert/strict'
import test from 'node:test'
import { countedBars, part } from '../src/engine/recipes.ts'
import { findings } from '../src/review/findings.ts'
import { acceptUnusual, judgedUnusual, openUnusual, reopenUnusual } from '../src/review/judgement.ts'
import { chooseOption, previewOption } from '../src/review/questions.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { unusualSpans } from '../src/review/unusual.ts'
import { approve, commitCorrection, evaluate, previewCorrection, previewUndo, projectAt, restoreReview, sinceRevision, startReview, undo, verify } from '../src/review/state.ts'
import { DEMOS, questionDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const why = { ...who, reason: 'Read again', assumption: 'Test value' }
const answer = { ...who, role: 'estimator', basis: 'assumption', note: 'Agreed' }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)
const total = (s) => evaluate(s.project).estimate.total
const correct = (s, c) => commitCorrection(s, previewCorrection(s, c), why)
const box = { source: 'S', page: 1, rect: [0, 0, 10, 10], role: 'value' }
const KG_PER_M = 256 / 162

/** Five alike beams with 16 mm bars; the last has three times the bars. Known: null leaves its count unknown. */
function beams(counts) {
  const f = (owner, name, value) => ({ id: `${owner}.${name}`, owner, name, unit: name === 'count' ? 'nos' : 'mm', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw: String(value ?? ''), value }], failedChecks: [], blocking: true, status: value === null ? 'needs-review' : 'extracted', ...(value === null ? { issue: 'missing' } : {}) })
  return {
    version: 1, name: 'Invented beams', synthetic: true, sources: [{ id: 'S', sha256: 'x', fileName: 's.pdf', sheets: [{ page: 1, sheet: '1', revision: '0' }] }],
    types: counts.map((_, i) => ({ id: `type:N${i}`, kind: 'beam' })), members: counts.map((_, i) => ({ id: `N${i}`, kind: 'beam', typeId: `type:N${i}`, place: `${i}`, inScope: true, evidence: [box] })),
    groups: counts.map((_, i) => ({ id: `type:N${i}/bars`, owner: `type:N${i}`, role: 'bars', evidence: [box], rule: countedBars([part('clearSpan'), part('anchorage', 2)]) })),
    fields: counts.flatMap((n, i) => [f(`type:N${i}`, 'width', 300), f(`type:N${i}`, 'depth', 500), f(`type:N${i}`, 'clearSpan', 5000), f(`type:N${i}/bars`, 'count', n), f(`type:N${i}/bars`, 'diameter', 16), f(`type:N${i}/bars`, 'anchorage', 300)]), links: [],
  }
}
const ODD = beams([4, 4, 4, 4, 12]), COUNT = 'type:N4/bars.count'
/** One bar: 5.6 m. */
const BAR = 5.6 * KG_PER_M

test('the invented beams calculate as worked out by hand, and one is unusual', () => {
  const s = startReview(ODD)
  near(total(s).knownKg, 28 * BAR)
  assert.deepEqual(unusualSpans(s.project).map((u) => u.memberId), ['N4'])
})
test('a change is shown by member kind and by bar size, with the right sign', () => {
  const s = startReview(ODD), p = previewCorrection(s, { fieldId: COUNT, value: '4' })
  assert.deepEqual(Object.keys(p.byKind), ['beam'])
  near(p.byKind.beam, -8 * BAR); near(p.byDiameter[16], -8 * BAR)
  assert.deepEqual([p.becomesKnown, p.becomesUnknown], [[], []])
})
test('a quantity that becomes known is named, and undo names it as unknown again', () => {
  const s = startReview(beams([4, 4, 4, 4, null]))
  assert.equal(total(s).complete, false)
  const p = previewCorrection(s, { fieldId: COUNT, value: '4' })
  assert.deepEqual(p.becomesKnown, ['N4, bars'])
  assert.equal(p.members.find((m) => m.memberId === 'N4').kgBefore, null, 'unknown is not zero')
  const next = commitCorrection(s, p, why)
  near(total(next).knownKg, 20 * BAR); assert.equal(total(next).complete, true)
  assert.deepEqual(previewUndo(next, 1).becomesUnknown, ['N4, bars'])
  const back = undo(next, 1, { ...who, reason: 'Back' })
  assert.deepEqual(back.project, s.project); assert.equal(total(back).complete, false)
})
test('undo puts every record back in its old place, for every alternative of every demo', () => {
  let tried = 0
  for (const demo of Object.values(DEMOS)) {
    const s = startReview(demo.make().project)
    for (const q of s.project.questions ?? []) for (const o of q.options) {
      const next = chooseOption(s, previewOption(s, q.id, o.id), answer)
      if (!next.revisions[0].changes.length) continue
      tried++
      assert.equal(JSON.stringify(undo(next, 1, { ...who, reason: 'Back' }).project), JSON.stringify(s.project), `${q.id}, ${o.id}`)
    }
  }
  assert.ok(tried >= 3, `only ${tried} alternatives tried`)
})
test('an earlier revision is worked out exactly, and the difference to now is right', () => {
  const s0 = startReview(ODD), s1 = correct(s0, { fieldId: COUNT, value: '6' }), s2 = correct(s1, { fieldId: 'type:N0/bars.count', value: '5' })
  assert.deepEqual(projectAt(s2, 0), s0.project); assert.deepEqual(projectAt(s2, 1), s1.project); assert.deepEqual(projectAt(s2, 2), s2.project)
  const all = sinceRevision(s2, 0), last = sinceRevision(s2, 1)
  near(all.totalAfter.knownKg - all.totalBefore.knownKg, -5 * BAR); assert.equal(all.values, 2)
  near(last.totalAfter.knownKg - last.totalBefore.knownKg, BAR); assert.equal(last.values, 1)
  assert.deepEqual(last.members.map((m) => m.memberId), ['N0'])
  assert.throws(() => projectAt(s2, 3), /no revision/)
})
test('accepting an unusual quantity needs a reason, changes no value and checks none', () => {
  const s = startReview(ODD)
  assert.ok(reviewQueue(s).some((i) => i.id === 'unusual:N4' || i.kind === 'unusual'), 'it is asked first')
  assert.throws(() => acceptUnusual(s, 'N4', { ...who, reason: ' ' }), /Say why/)
  assert.throws(() => acceptUnusual(s, 'N0', { ...who, reason: 'x' }), /not unusual/)
  const next = acceptUnusual(s, 'N4', { ...who, reason: 'A transfer beam' })
  assert.deepEqual(next.project, s.project)
  assert.equal(next.project.fields.filter((f) => f.status === 'verified').length, 0)
  assert.equal(next.approvals.length, 0)
  assert.equal(next.revisions[0].action, 'judge'); assert.equal(next.revisions[0].about, 'N4')
  assert.deepEqual(openUnusual(next), [])
  assert.ok(!reviewQueue(next).some((i) => i.kind === 'unusual' && i.state === 'open'))
  assert.throws(() => acceptUnusual(next, 'N4', { ...who, reason: 'x' }), /already/)
  assert.ok(findings(next).some((f) => /accepted/i.test(JSON.stringify(f))), 'the check still tells about it')
})
test('the acceptance ends when the member changes, and can be taken back', () => {
  const accepted = acceptUnusual(startReview(ODD), 'N4', { ...who, reason: 'A transfer beam' })
  const other = correct(accepted, { fieldId: COUNT, value: '16' })
  assert.deepEqual(openUnusual(other).map((u) => u.memberId), ['N4'])
  assert.equal(judgedUnusual(other, openUnusual(other)[0]).holds, false)
  const again = undo(other, 2, { ...who, reason: 'Back' })
  assert.deepEqual(openUnusual(again), [], 'it holds again once the member is as it was')
  const asked = reopenUnusual(accepted, 'N4', { ...who, reason: 'Ask again' })
  assert.deepEqual(openUnusual(asked).map((u) => u.memberId), ['N4'])
  assert.equal(asked.revisions.length, 2, 'the history keeps both entries')
  assert.throws(() => reopenUnusual(asked, 'N4', { ...who, reason: 'x' }), /no acceptance/)
})
test('acceptance survives saving; older saved reviews still open', () => {
  const accepted = acceptUnusual(startReview(ODD), 'N4', { ...who, reason: 'A transfer beam' })
  const opened = restoreReview(JSON.parse(JSON.stringify(accepted)), who)
  assert.deepEqual(openUnusual(opened), [])
  const { judged: _gone, ...old } = JSON.parse(JSON.stringify(startReview(ODD)))
  assert.deepEqual(openUnusual(restoreReview(old, who)).map((u) => u.memberId), ['N4'])
})
test('accepting a difference keeps other approvals, and never approves by itself', () => {
  let s = startReview(ODD)
  s = verify(s, { fieldIds: s.project.fields.filter((f) => f.owner.startsWith('type:N0')).map((f) => f.id) }, { ...who, basis: 'drawing', note: 'seen' })
  s = approve(s, ['N0'], who)
  const next = acceptUnusual(s, 'N4', { ...who, reason: 'A transfer beam' })
  assert.deepEqual(next.approvals.map((a) => a.memberId), ['N0'])
  const changed = correct(next, { fieldId: 'type:N0/bars.count', value: '5' })
  assert.deepEqual(changed.approvals, [], 'a changed member loses its approval')
  assert.equal(undo(changed, changed.revision, { ...who, reason: 'Back' }).approvals.length, 0, 'undo does not give an approval back')
})
test('a stale preview is refused and leaves the state as it was', () => {
  const s = startReview(questionDemo().project), before = JSON.stringify(s)
  const f = s.project.fields.find((x) => x.name === 'count' && x.value !== null)
  const p = previewCorrection(s, { fieldId: f.id, value: String(f.value + 1) })
  assert.equal(JSON.stringify(s), before)
  const moved = commitCorrection(s, p, why)
  assert.throws(() => commitCorrection(moved, p, why), /changed after this preview/)
})
