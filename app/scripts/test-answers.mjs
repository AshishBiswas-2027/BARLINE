// Can every review question really be answered? Entry forms, tie arrangements, findings, notes with several values, and drawing files.
// node --experimental-strip-types scripts/test-answers.mjs. Invented values only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { validateProject } from '../src/model/project.ts'
import { unexplained } from '../src/model/questions.ts'
import { arrangementOf } from '../src/review/arrangement.ts'
import { answerKind, briefOf, unsupportedReason } from '../src/review/brief.ts'
import { addPdfs, matchDrawings, roleOf, strangers } from '../src/review/drawings.ts'
import { purposeOf, relevanceOf } from '../src/review/evidence.ts'
import { formOf, readEntry } from '../src/review/forms.ts'
import { chooseArrangement, confirmQuestion, previewArrangement, questionSteel, recordFinding } from '../src/review/questions.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { approvalBlockers, commitCorrection, evaluate, finalBlockers, previewCorrection, startReview, undo, verify } from '../src/review/state.ts'
import { valueStatuses } from '../src/review/status.ts'
import { DEMOS, frameDemo, questionDemo, tiesDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const answer = { ...who, role: 'estimator', basis: 'drawing', note: 'Seen in the cross-section' }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
const total = (s) => evaluate(s.project).estimate.total.knownKg
const question = (s, id) => s.project.questions.find((q) => q.id === id)
const ends = { inner: 'end-rings', long: 6, short: 3 }

test('each kind of value has its own form, and a wrong entry is refused with a reason', () => {
  const p = questionDemo().project
  const cases = [
    [{ name: 'clearSpan', unit: 'mm' }, 'length', ['2400', '2400 mm', '2.4 m'], 2400, ['abc', '', '-5', '24 00']],
    [{ name: 'midSpacing', unit: 'mm' }, 'spacing', ['150', '0.15 m'], 150, ['0', 'abc', '12@150']],
    [{ name: 'diameter', unit: 'mm' }, 'diameter', ['12'], 12, ['13', '0', 'T12x']],
    [{ name: 'sectionDiameter', unit: 'mm' }, 'length', ['500'], 500, ['x']],
    [{ name: 'count', unit: 'nos' }, 'count', ['4'], 4, ['0', '2.5', '-1', '4-16', '4 mm']],
    [{ name: 'ringSets', unit: 'text' }, 'sets', ['3+1', ' 3 + 1 '], '3+1', ['3', '0+1', '3+', 'three']],
    [{ name: 'remark', unit: 'text' }, 'note', ['SEE DETAIL 5'], 'SEE DETAIL 5', ['', '  ']],
  ]
  for (const [f, kind, good, value, wrong] of cases) {
    const form = formOf(p, f)
    assert.equal(form.kind, kind, f.name)
    assert.ok(form.hint && form.error)
    for (const t of good) assert.equal(readEntry(p, f, t), value, `${f.name}: ${t}`)
    for (const t of wrong) assert.equal(readEntry(p, f, t), null, `${f.name} accepts "${t}"`)
  }
  assert.throws(() => previewCorrection(startReview(p), { fieldId: 'type:B1/bottom.diameter', value: '13' }), /Choose one of the bar sizes/)
})
test('every question says six things in plain words', () => {
  for (const [id, d] of Object.entries(DEMOS)) {
    const { project } = d.make()
    for (const i of reviewQueue(startReview(project))) for (const [k, t] of Object.entries(briefOf(project, i))) assert.ok(typeof t === 'string' && t.length > 3 && !/undefined|NaN|type:/.test(t), `${id} ${i.id} ${k}: ${t}`)
  }
})
test('the example of ties inside a column is valid, and its questions explain every gap', () => {
  const { project } = tiesDemo()
  assert.deepEqual(validateProject(project), [])
  assert.deepEqual(unexplained(project), [])
  assert.equal(answerKind(project, project.questions[0]), 'arrangement')
  assert.equal(answerKind(project, project.questions[1]), 'unsupported')
})
test('evidence: the cross-section comes before the schedule, and says what it shows', () => {
  const { project } = tiesDemo()
  const [first, ...rest] = reviewQueue(startReview(project)).find((i) => i.id === 'question:ties-d').evidence
  assert.equal(purposeOf(project, first), 'Cross-section of column D')
  assert.ok(rest.every((b) => relevanceOf(project, b) >= relevanceOf(project, first)))
})
test('changing the count cannot settle ties whose shape is unknown', () => {
  const s = startReview(tiesDemo().project)
  assert.throws(() => previewCorrection(s, { fieldId: 'type:D.ringSets', value: '3' }), /Enter both numbers/)
  assert.throws(() => confirmQuestion(s, 'question:ties-d', answer), /no quantity yet/)
  const other = commitCorrection(s, previewCorrection(s, { fieldId: 'type:D.ringSets', value: '2+1' }), { ...who, reason: 'x', assumption: 'y' })
  near(total(other), total(s))
  assert.equal(questionSteel(other.project, question(other, 'question:ties-d')).missing.length, 4, 'inner ties and links, in two columns')
  // With that note no shape of the calculator fits, and the question says so instead of offering one.
  assert.equal(answerKind(other.project, question(other, 'question:ties-d')), 'unsupported')
  assert.match(unsupportedReason(other.project, question(other, 'question:ties-d')), /None of the tie shapes/)
})
test('the shape and the bars on each face give the steel, worked out by hand', () => {
  const s = startReview(tiesDemo().project)
  const p = previewArrangement(s, 'question:ties-d', ends)
  assert.equal(total(s), p.totalBefore.knownKg)
  assert.deepEqual(p.members.map((m) => m.memberId), ['K1', 'K2'])
  const after = chooseArrangement(s, p, answer)
  const groups = evaluate(after.project).estimate.members[0].groups
  const outer = groups.find((g) => g.role === 'Outer tie'), rings = groups.filter((g) => /^Inner tie/.test(g.role)), [link] = groups.filter((g) => /^Link/.test(g.role))
  assert.equal(rings.length, 2)
  // Bars stand (750 - 2x40 - 2x8 - 20) / 5 = 126.8 mm apart, so the ring is 126.8 + 20 + 2x8 = 162.8 mm long outside.
  // The outer tie is 750 - 80 = 670 mm long. Both are 220 mm wide with the same hooks, so they differ by 2 x (670 - 162.8).
  for (const r of rings) { near(r.cutLengthMm, outer.cutLengthMm - 2 * (670 - 162.8)); assert.equal(r.count, outer.count) }
  assert.ok(link.cutLengthMm > 220 && link.count === outer.count)
  near(total(after) - total(s), 2 * [...rings, link].reduce((kg, g) => kg + g.kg, 0))
  assert.deepEqual(Object.keys(p.byDiameter), ['8'])
  assert.equal(question(after, 'question:ties-d').status, 'CORRECTED')
  assert.equal(evaluate(after.project).estimate.total.estimatedKg, 0, 'read from the drawing, so not an estimate')
  assert.deepEqual(validateProject(after.project), [])
  assert.ok(approvalBlockers(after.project, 'K1').length, 'nothing is approved by it')
  // The ties follow a later correction of the spacing.
  const closer = commitCorrection(after, previewCorrection(after, { fieldId: 'type:D.midSpacing', value: '100' }), { ...who, reason: 'x', assumption: 'y' })
  assert.ok(evaluate(closer.project).estimate.members[0].groups.find((g) => /^Inner tie/.test(g.role)).count > rings[0].count)
})
test('an assumed shape is an estimate, and it cannot be tested', () => {
  const s = startReview(tiesDemo().project)
  const after = chooseArrangement(s, previewArrangement(s, 'question:ties-d', ends), { ...answer, basis: 'assumption' })
  near(evaluate(after.project).estimate.total.estimatedKg, total(after) - total(s))
  assert.ok(after.project.groups.filter((g) => g.rule?.estimate).every((g) => g.rule.estimateSupport === 'untestable'))
})
test('a shape that does not fit the schedule is refused; nothing is invented', () => {
  const s = startReview(tiesDemo().project)
  assert.throws(() => previewArrangement(s, 'question:ties-d', { ...ends, inner: 'links' }), /The schedule asks for 3 closed sets and 1 link/)
  assert.throws(() => previewArrangement(s, 'question:ties-d', { ...ends, long: 7 }), /do not add up to the 14 main bars/)
  assert.throws(() => previewArrangement(s, 'question:ties-e', ends), /round column/)
  assert.throws(() => previewArrangement(startReview(questionDemo().project), 'question:zone', ends), /does not wait for a tie arrangement/)
  const a = arrangementOf(s.project, question(s, 'question:ties-d'))
  for (const o of a.offers) for (const f of o.faces) assert.equal(2 * f.long + 2 * f.short - 4, 14)
  // An L-shape is marked in the question itself; its unknown sides cannot be typed in.
  const marked = { ...s.project, questions: s.project.questions.map((q) => (q.id === 'question:ties-d' ? { ...q, unsupported: 'An L-shaped column cannot be measured here' } : q)) }
  assert.equal(answerKind(marked, marked.questions[0]), 'unsupported')
  assert.throws(() => previewArrangement(startReview(marked), 'question:ties-d', ends), /L-shaped/)
  const unread = { ...marked, fields: marked.fields.map((f) => (f.id === 'type:D.ringSets' ? { ...f, value: null, issue: 'missing', status: 'needs-review' } : f)) }
  assert.throws(() => previewCorrection(startReview(unread), { fieldId: 'type:D.ringSets', value: '3+1' }), /L-shaped/)
})
test('undo takes an arrangement back completely; an old preview is refused', () => {
  const s = startReview(tiesDemo().project), p = previewArrangement(s, 'question:ties-d', ends)
  const after = chooseArrangement(s, p, answer)
  assert.throws(() => chooseArrangement(after, p, answer), /changed after this preview/)
  assert.throws(() => chooseArrangement(s, p, { ...answer, note: ' ' }), /Say what you compared/)
  const back = undo(after, 1, { ...who, reason: 'wrong' }).project
  // Records that were removed come back at the end of their list; each record and every result is the same again.
  const sorted = (p) => ({ ...p, groups: [...p.groups].sort((a, b) => (a.id < b.id ? -1 : 1)), fields: [...p.fields].sort((a, b) => (a.id < b.id ? -1 : 1)) })
  assert.deepEqual(sorted(back), sorted(s.project))
  const results = (p) => evaluate(p).estimate.members.map((m) => [m.memberId, m.knownKg, m.complete, m.groups.map((g) => [g.groupId, g.kg]).sort()])
  assert.deepEqual(results(back), results(s.project))
  near(evaluate(back).estimate.total.knownKg, total(s), 0)
})
test('“the drawings do not settle it” is recorded, and the question stays open and blocks', () => {
  const s = startReview(tiesDemo().project)
  assert.throws(() => recordFinding(s, 'question:ties-e', { ...who, reason: ' ' }), /Say what you looked at/)
  const after = recordFinding(s, 'question:ties-e', { ...who, reason: 'No section of E on both sheets' })
  assert.equal(question(after, 'question:ties-e').finding.note, 'No section of E on both sheets')
  assert.ok(reviewQueue(after).some((i) => i.id === 'question:ties-e' && i.status === 'open'))
  assert.ok(finalBlockers(after).some((b) => /round column E/.test(b.reason)))
  near(total(after), total(s))
})
test('several values of one note are corrected in one step, and one undo takes them all back', () => {
  const s = startReview(frameDemo().project)
  const c = { fieldId: 'type:B1.endSpacing', value: '125', together: [{ fieldId: 'type:B1.midSpacing', value: '250' }, { fieldId: 'type:B1/stirrups.diameter', value: '10' }] }
  const after = commitCorrection(s, previewCorrection(s, c), { ...who, reason: 'x', assumption: 'y' })
  assert.deepEqual(['type:B1.endSpacing', 'type:B1.midSpacing', 'type:B1/stirrups.diameter'].map((id) => after.project.fields.find((f) => f.id === id).value), [125, 250, 10])
  assert.equal(after.revisions.length, 1)
  assert.equal(JSON.stringify(undo(after, 1, { ...who, reason: 'back' }).project), JSON.stringify(s.project))
  assert.throws(() => previewCorrection(s, { ...c, together: [{ fieldId: 'type:B1.midSpacing', value: 'x' }] }), /Enter a length/, 'one wrong value stops them all')
  assert.throws(() => previewCorrection(s, { ...c, together: [{ fieldId: 'type:B1.endSpacing', value: '100' }] }), /named twice/)
})
test('a missing value can be entered, and the question closes only when nothing is missing', () => {
  const s = startReview(questionDemo().project)
  const after = commitCorrection(s, previewCorrection(s, { fieldId: 'type:B2/bottom.anchorage', value: '300' }), { ...who, reason: 'Found', assumption: 'as B1' })
  assert.deepEqual(questionSteel(after.project, question(after, 'question:anchorage')).missing, [])
  assert.ok(total(after) > total(s))
  assert.notEqual(valueStatuses(after).get('type:B2/bottom.anchorage'), 'human')
  assert.ok(reviewQueue(after).some((i) => i.id === 'question:anchorage'), 'the question itself is still answered by a person')
  const checked = verify(after, { fieldIds: ['type:B2/bottom.anchorage'] }, { ...who, basis: 'drawing', note: 'seen' })
  assert.equal(valueStatuses(checked).get('type:B2/bottom.anchorage'), 'human')
})

const sources = [{ id: 'A', fileName: 'Structural set.pdf', sha256: 'aaa', sheets: [] }, { id: 'B', fileName: 'Architectural plan.pdf', sha256: 'bbb', sheets: [] }]
const pdf = (name, sha, slot) => ({ name, sha, bytes: new ArrayBuffer(0), ...(slot ? { slot } : {}) })
test('drawings are matched by contents, one by one and in any order', () => {
  assert.deepEqual(sources.map(roleOf), ['Structural drawing', 'Architectural drawing'])
  const states = (pdfs, stored) => matchDrawings(sources, pdfs, stored).map((d) => d.state)
  let chosen = addPdfs([], [pdf('Structural set.pdf', 'aaa', 'A')], sources)
  assert.deepEqual(states(chosen), ['matched', 'missing'])
  chosen = addPdfs(chosen, [pdf('Architectural plan.pdf', 'bbb', 'B')], sources)
  assert.deepEqual(states(chosen), ['matched', 'matched'], 'the second choice keeps the first')
  assert.deepEqual(states([pdf('scan 7.pdf', 'aaa')]), ['matched', 'missing'], 'a new name does not matter')
  assert.match(matchDrawings(sources, [pdf('scan 7.pdf', 'aaa')])[0].message, /now called scan 7/)
  assert.deepEqual(states([], new Set(['A'])), ['attached', 'missing'])
})
test('a wrong drawing is named, never accepted, and replaced by the next choice', () => {
  let chosen = addPdfs([pdf('Architectural plan.pdf', 'bbb', 'B')], [pdf('Structural set.pdf', 'zzz', 'A')], sources)
  let [a, b] = matchDrawings(sources, chosen)
  assert.equal(a.state, 'different'); assert.match(a.message, /another version/); assert.equal(a.pdf, undefined)
  assert.equal(b.state, 'matched')
  chosen = addPdfs(chosen, [pdf('Structural set.pdf', 'aaa', 'A')], sources);
  [a, b] = matchDrawings(sources, chosen)
  assert.deepEqual([a.state, b.state, chosen.length], ['matched', 'matched', 2])
  // The two drawings of the project mixed up.
  const mixed = matchDrawings(sources, [pdf('Architectural plan.pdf', 'bbb', 'A')])
  assert.equal(mixed[0].state, 'different'); assert.match(mixed[0].message, /is the other drawing of this project/)
  assert.equal(mixed[1].state, 'matched')
  // The right file of A was put at B by mistake; the next choice for B is another version. The message is about the last choice, and A stays matched.
  const again = matchDrawings(sources, addPdfs([pdf('Structural set.pdf', 'aaa', 'B')], [pdf('Architectural plan.pdf', 'yyy', 'B')], sources))
  assert.deepEqual(again.map((d) => d.state), ['matched', 'different']); assert.match(again[1].message, /another version/)
  assert.deepEqual(strangers(sources, [pdf('holiday.pdf', 'qqq'), pdf('x.pdf', 'aaa')]).map((p) => p.name), ['holiday.pdf'])
})
