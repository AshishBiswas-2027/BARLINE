// Notation, demonstration projects, queue and plausibility checks. Synthetic data only.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateProject } from '../src/model/project.ts'
import { mapNotation, parseNotation } from '../src/model/notation.ts'
import { calculate } from '../src/engine/calculate.ts'
import { DEFAULT_VIEW, reviewQueue, viewQueue } from '../src/review/queue.ts'
import { plausibility, steelPerVolume, verdict } from '../src/review/plausibility.ts'
import { approve, commitCorrection, confirmMemberList, finalBlockers, previewCorrection, setAside, setLink, startReview, verify } from '../src/review/state.ts'
import { footingDemo, frameDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Tester', at: '2026-12-26T10:00:00Z' }
const check = { ...who, basis: 'drawing', note: 'seen' }
const near = (a, b) => assert.ok(Math.abs(a - b) < 5e-5, `${a} is not ${b}`)

test('supported notation', () => {
  assert.deepEqual(parseNotation('12@150').bars, [{ form: 'spacing', diameterMm: 12, spacingMm: [150] }])
  assert.deepEqual(parseNotation('T8 @ 100 c/c').bars, [{ form: 'spacing', diameterMm: 8, spacingMm: [100] }])
  assert.deepEqual(parseNotation('4–20 TOR').bars, [{ form: 'count', diameterMm: 20, count: 4 }])
  assert.deepEqual(parseNotation('4-20 TOR + 4-16 TOR').bars.map((b) => [b.count, b.diameterMm]), [[4, 20], [4, 16]])
  assert.deepEqual(parseNotation('4T20').bars, [{ form: 'count', diameterMm: 20, count: 4 }])
  const zones = parseNotation('8@100/200')
  assert.deepEqual(zones.bars[0].spacingMm, [100, 200])
  assert.deepEqual(zones.missing, ['length of each spacing zone'])
})
test('unclear notation is refused, not guessed', () => {
  for (const t of ['12-150', '150@12', '8@10', '0-20']) assert.equal(parseNotation(t).kind, 'ambiguous', t)
  for (const t of ['', 'SEE DETAIL 5', '4-20-16', '12@', '12@150 ALT']) assert.equal(parseNotation(t).kind, 'unsupported', t)
})
test('mapping keeps notation, evidence and method, and verifies nothing', () => {
  const box = { source: 'S', page: 1, rect: [0, 0, 1, 1], role: 'value' }
  const source = { id: 'x', owner: 'type:C', name: 'bars', unit: 'text', value: '4-20 TOR + 4-16 TOR', evidence: [box], readings: [{ method: 'vector', version: '1', raw: '4–20 TOR + 4–16 TOR', value: '4-20 TOR + 4-16 TOR' }], failedChecks: [], blocking: true, status: 'extracted' }
  const r = mapNotation(source, [{ owner: 'g1', diameter: 'diameter', count: 'count' }, { owner: 'g2', diameter: 'diameter', count: 'count' }])
  assert.deepEqual(r.fields.map((f) => [f.id, f.value]), [['g1.diameter', 20], ['g1.count', 4], ['g2.diameter', 16], ['g2.count', 4]])
  assert.ok(r.fields.every((f) => f.status === 'extracted' && f.readings[0].raw === '4–20 TOR + 4–16 TOR' && f.readings[0].method === 'vector' && f.evidence[0] === box))
  assert.equal(mapNotation(source, [{ owner: 'g1', diameter: 'diameter', count: 'count' }]).ok, false)
  assert.equal(mapNotation({ ...source, value: '12@150' }, [{ owner: 'g1', diameter: 'diameter', count: 'count' }]).ok, false)
})
test('demonstrations are valid and match the derived quantities', () => {
  for (const make of [footingDemo, frameDemo]) assert.deepEqual(validateProject(make().project), [])
  near(calculate(footingDemo().project).total.knownKg, 199.2889)
  const frame = calculate(frameDemo().project)
  near(frame.byKind.column.knownKg, 3 * 75.4884)
  near(frame.members.find((m) => m.memberId === 'B1').knownKg, 82.9728)
  assert.equal(frame.members.find((m) => m.memberId === 'B2').complete, false)
  assert.equal(frame.total.complete, false)
})
test('queue: the shared conflict comes first, with its effect; routine values are grouped', () => {
  const state = startReview(footingDemo().project)
  const q = reviewQueue(state)
  assert.equal(q[0].id, 'type:A.spacing')
  assert.equal(q[0].priority, 'high')
  near(q[0].differenceKg, 60.8)
  assert.deepEqual([q[0].memberIds, q[0].exceptions], [['A1', 'A2', 'A3'], ['A4']])
  assert.equal(q.find((i) => i.id === 'check:type:A').tasks.length, 4)
  assert.deepEqual(q.map((i) => i.id), ['type:A.spacing', 'members', 'check:A4', 'check:type:A'])
  assert.equal(viewQueue(state.project, q, { ...DEFAULT_VIEW, search: 'a4' }).some((i) => i.id === 'check:A4'), true)
})
test('queue: unknown effect is shown as unknown and stays on top; deferred work stays findable', () => {
  let state = startReview(frameDemo().project)
  const q = reviewQueue(state)
  assert.ok(q.slice(0, 2).every((i) => i.priority === 'high' && i.differenceKg === null))
  state = setAside(state, 'type:B2/bottom.anchorage', 'deferred', { ...who, reason: 'waiting for detail 5' })
  const after = reviewQueue(state)
  assert.equal(viewQueue(state.project, after, DEFAULT_VIEW).some((i) => i.id === 'type:B2/bottom.anchorage'), false)
  assert.equal(viewQueue(state.project, after, { ...DEFAULT_VIEW, status: 'aside' })[0].id, 'type:B2/bottom.anchorage')
  const aside = viewQueue(state.project, after, { ...DEFAULT_VIEW, status: 'aside' })[0]
  // The browser test looks for these two texts (smoke.mjs). When a label changes, this fails first, in a second and without a browser.
  assert.equal(aside.title, 'Anchorage beyond the support face, bottom through bars of beam type B2')
  const corrected = commitCorrection(state, previewCorrection(state, { fieldId: aside.id, value: '300' }), { ...who, reason: 'test', assumption: 'as B1' })
  assert.equal(reviewQueue(corrected).find((i) => i.id === aside.id).question, 'Is the corrected anchorage beyond the support face right?')
})
test('plausibility: honest about what was not checked; ratio is total over total', () => {
  const state = startReview(frameDemo().project)
  const r = steelPerVolume(state.project, 'column')
  near(r.kgPerM3, 75.4884 / (0.3 * 0.5 * 3))
  assert.deepEqual(steelPerVolume(state.project, 'beam'), { missing: 'some steel is still unknown' })
  const checks = plausibility(state)
  for (const id of ['rules', 'benchmark', 'ratio-beam']) assert.equal(checks.find((c) => c.id === id).result, 'not-evaluated')
  assert.equal(verdict(state, reviewQueue(state)).level, 'insufficient')
})
test('frame demonstration can be finished from the queue alone', () => {
  let s = startReview(frameDemo().project)
  const p = previewCorrection(s, { fieldId: 'type:B2/bottom.anchorage', value: '300' })
  s = commitCorrection(s, p, { ...who, reason: 'as B1', assumption: 'Same as B1' })
  s = setLink(s, 'B1/left', 'C2', { ...who, reason: 'plan' })
  for (let guard = 0; guard < 40; guard++) {
    const item = reviewQueue(s).find((i) => i.priority !== 'low')
    if (!item) break
    if (item.kind === 'members') s = confirmMemberList(s, who, 'compared with plan')
    else s = verify(s, { fieldIds: item.tasks.map((t) => t.fieldId), linkIds: item.links.map((l) => l.id) }, check)
  }
  s = approve(s, ['C1', 'C2', 'C3', 'B1', 'B2'], who)
  assert.deepEqual(finalBlockers(s), [])
  assert.equal(verdict(s, reviewQueue(s)).level, 'clear')
  near(s.approvals.reduce((kg, a) => kg + a.kg, 0), 3 * 75.4884 + 82.9728 + 24.6519)
})
