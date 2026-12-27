// The binding between answer, drawing and record. The first three tests came with P011H2 and are unchanged in what they demand.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answerGate, assumptionGate, commitGate, GATE, markKey, shownTarget, stepsOf, targetOf, viewGate } from '../src/review/target.ts'
import { groupDemo, frameDemo } from '../src/synthetic/demos.ts'
import { commitCorrection, previewCorrection, startReview, undo, evaluate } from '../src/review/state.ts'

const key = { project: 'demo', revision: 0, decision: 'D', question: 'Q', member: 'M', group: 'G', input: 'I', source: 'P', sheet: 'S', mark: 'T', generation: 0 }
const active = { selection: key, rendered: key, form: key, pdfMatches: true, mode: 'target' }
test('matched preview can pass this UI guard', () => { assert.equal(answerGate(active), null); assert.equal(commitGate(active, key), null) })
test('no stale, missing or mixed targets', () => {
  for (const k of Object.keys(key)) {
    const other = { ...key, [k]: typeof key[k] === 'string' ? 'another' : 1 }
    for (const slot of ['selection', 'form', 'rendered']) assert.ok(answerGate({ ...active, [slot]: other }), `${slot} ${k}`)
    assert.ok(commitGate(active, other))
  }
  for (const x of [null, undefined]) assert.ok(commitGate(active, x))
})
test('browse or replacement is not active evidence', () => {
  for (const mode of ['context', 'loading', 'comparison', 'unavailable']) assert.ok(answerGate({ ...active, mode }))
  assert.ok(answerGate({ ...active, pdfMatches: false }))
  assert.ok(answerGate({ ...active, rendered: null }))
})

// The mapping itself, on an invented question about two beams.
const { project } = groupDemo()
const q = project.questions.find((x) => x.id === 'question:bottom')
const about = { project: 'demo-group', revision: 0, decision: q.id, question: q.id, generation: 3 }
const steps = stepsOf(project, q.fieldIds)
const of = (id) => steps.find((s) => s.fieldIds.includes(id))
const b1 = of('type:B1/bottom.count'), b2 = of('type:B2/bottom.count')
const look = (box, more = {}) => ({ state: 'drawn', source: box.source, page: box.page, mark: markKey(box), about, ...more })
const view = (form, shown, selected = form) => ({ selection: selected, form, rendered: shownTarget(project, shown, selected), pdfMatches: true, mode: 'target' })

test('values of two beams never share a part, and each part has the place of its own note', () => {
  assert.equal(steps.length, 3)
  assert.deepEqual([b1.memberIds, b2.memberIds], [['B1'], ['B2']])
  assert.notEqual(markKey(b1.mark), markKey(b2.mark))
  for (const s of steps) for (const id of s.fieldIds) if (s.mark) assert.ok(project.fields.find((f) => f.id === id).evidence.some((b) => markKey(b) === markKey(s.mark)))
})
test('a value without an exact place gets none, and only places of its own bars are shown for it', () => {
  const s = of('type:B2/bottom.anchorage')
  assert.equal(s.mark, null)
  const others = new Set(project.fields.filter((f) => f.owner.startsWith('type:B1')).flatMap((f) => f.evidence.map(markKey)))
  assert.ok(s.near.length > 0 && s.near.every((b) => !others.has(markKey(b))))
  assert.ok(answerGate(view(targetOf(project, about, s.fieldIds), look(b2.mark))))
})
test('the reported mistake: one beam highlighted, the other one in the form', () => {
  const t1 = targetOf(project, about, b1.fieldIds), t2 = targetOf(project, about, b2.fieldIds)
  assert.equal(answerGate(view(t1, look(b1.mark))), null)
  assert.ok(answerGate(view(t1, look(b2.mark))), 'form and selection B1, drawing B2')
  assert.equal(answerGate({ ...view(t1, look(b1.mark)), form: t2 }), GATE.mixed)
  assert.equal(shownTarget(project, look(b2.mark), t1).group, 'type:B2/bottom', 'the drawing speaks for itself')
})
test('a picture that was ordered for an earlier choice does not count', () => {
  const t = targetOf(project, about, b1.fieldIds)
  for (const old of [{ generation: 2 }, { revision: 1 }, { decision: 'other' }]) assert.ok(answerGate(view(t, look(b1.mark, { about: { ...about, ...old } }))))
  for (const state of ['loading', 'missing', 'different', 'failed']) assert.equal(shownTarget(project, look(b1.mark, { state }), t), null)
})
test('a preview dies with its value, place, member, project and revision', () => {
  const t = targetOf(project, about, b1.fieldIds), v = view(t, look(b1.mark))
  assert.equal(commitGate(v, t), null)
  for (const other of [targetOf(project, about, b2.fieldIds), { ...t, revision: 1 }, { ...t, project: 'x' }, { ...t, mark: markKey(b2.mark) }, { ...t, member: 'B2' }]) assert.equal(commitGate(v, other), GATE.stale)
})
test('an assumption needs no drawing, but still the same values and a current preview', () => {
  const t = targetOf(project, about, ['type:B2/bottom.anchorage'])
  assert.equal(assumptionGate(t, t, t), null)
  assert.equal(assumptionGate(t, targetOf(project, about, b1.fieldIds), t), GATE.mixed)
  for (const p of [null, undefined, { ...t, revision: 1 }]) assert.equal(assumptionGate(t, t, p), GATE.stale)
})
test('a decision about the whole question needs one of its places on screen', () => {
  const places = [markKey(b1.mark)]
  assert.equal(viewGate(look(b1.mark), about, places), null)
  assert.ok(viewGate(look(b2.mark), about, places))
  assert.ok(viewGate(null, about, places))
  assert.equal(viewGate(look(b1.mark, { state: 'missing' }), about, places), GATE.file)
  assert.ok(viewGate(look(b1.mark, { about: { ...about, revision: 9 } }), about, places))
})
test('one part is answered, the other beam does not change, and undo restores both', () => {
  const s0 = startReview(project), who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
  const kg = (s, id) => evaluate(s.project).estimate.members.find((m) => m.memberId === id)
  const s1 = commitCorrection(s0, previewCorrection(s0, { fieldId: b1.fieldIds[0], value: '3' }), { ...who, reason: 'x', evidence: [b1.mark] })
  assert.equal(s1.project.fields.find((f) => f.id === b2.fieldIds[0]).value, null)
  assert.deepEqual(kg(s1, 'B2'), kg(s0, 'B2'))
  assert.ok(kg(s1, 'B1').knownKg > kg(s0, 'B1').knownKg)
  assert.equal(stepsOf(s1.project, q.fieldIds).filter((s) => s.open).length, 2)
  const s2 = undo(s1, 1, { ...who, reason: 'y' })
  assert.deepEqual(kg(s2, 'B1'), kg(s0, 'B1'))
  assert.throws(() => commitCorrection(s1, previewCorrection(s0, { fieldId: b1.fieldIds[0], value: '4' }), { ...who, reason: 'x', evidence: [b1.mark] }), /changed after this preview/)
})
test('several values of one note share one place', () => {
  const p = frameDemo().project
  const s = stepsOf(p, ['type:C/main20.count', 'type:C/main20.diameter', 'type:C/main20.lap'])
  assert.deepEqual(s.map((x) => x.fieldIds.length).sort(), [1, 2])
  assert.equal(s[0].memberIds.length, 3)
})
