// Review questions, scoped corrections, undo and the drawing viewer's page mapping. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { calculate } from '../src/engine/calculate.ts'
import { validateProject } from '../src/model/project.ts'
import { buildQuestions, unexplained } from '../src/model/questions.ts'
import { feedbackRecords } from '../src/review/feedback.ts'
import { chooseOption, confirmQuestion, optionEffects, parkQuestion, previewOption, questionSteel } from '../src/review/questions.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { approvalBlockers, approve, commitCorrection, evaluate, finalBlockers, impactOf, previewCorrection, previewUndo, restoreReview, startReview, undo, verify } from '../src/review/state.ts'
import { boqSheets } from '../src/export/boq.ts'
import { frameDemo, questionDemo } from '../src/synthetic/demos.ts'
import { footingExample } from '../src/synthetic/projects.ts'
import { closeUp, onPage, onVisiblePage, sameGeometry, wholePage } from '../src/ui/place.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const answer = { ...who, role: 'estimator', basis: 'assumption', note: 'Agreed for the estimate' }
const start = () => startReview(questionDemo().project)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`)
const field = (s, id) => s.project.fields.find((f) => f.id === id)
const kgOf = (s, id) => evaluate(s.project).estimate.members.find((m) => m.memberId === id).knownKg

test('questions are built from patterns, valid, and explain every gap', () => {
  const { project } = questionDemo()
  assert.deepEqual(validateProject(project), [])
  assert.deepEqual(unexplained(project), [])
  const lap = project.questions[0]
  assert.deepEqual(lap.memberIds.sort(), ['C1', 'C2', 'C3'])
  assert.deepEqual(lap.fieldIds.sort(), ['type:C/main16.lap', 'type:C/main20.lap'])
  assert.throws(() => buildQuestions(project, [{ ...lap, options: [{ label: 'x', scenario: 'not there' }] }], []), /no reading is called/)
  const noQuestion = { ...project, questions: project.questions.filter((q) => q.id !== 'question:zone') }
  assert.equal(unexplained(noQuestion).length, 1, 'an estimate without a question must be noticed')
})
test('a damaged question is refused', () => {
  const base = questionDemo().project
  const change = (part) => validateProject({ ...base, questions: [{ ...base.questions[0], ...part }] })
  for (const part of [{ status: 'DONE' }, { status: 'CONFIRMED' }, { memberIds: ['X9'] }, { fieldIds: ['nothing'] }, { evidence: [], pages: [] }, { pages: [{ source: 'SYN-B', page: 9, note: 'x' }] }, { confidence: { level: 'low', why: '' } }]) assert.ok(change(part).length, JSON.stringify(part))
  const gap = { ...base, fields: base.fields.map((f) => (f.gapFill ? { ...f, evidence: f.evidence.map((b) => ({ ...b, role: 'value' })) } : f)) }
  assert.ok(validateProject(gap).some((p) => /filled gap/.test(p)), 'an assumed value must not claim an exact place')
})
test('one question replaces its single-value questions, and nothing is asked twice', () => {
  const s = start()
  const items = reviewQueue(s)
  assert.equal(items.filter((i) => i.kind === 'task').length, 4)
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  const asked = items.flatMap((i) => i.tasks.map((t) => t.fieldId))
  for (const id of s.project.questions.flatMap((q) => q.fieldIds)) assert.ok(!asked.includes(id), id)
  assert.equal(items.find((i) => i.kind === 'task').id, 'question:anchorage', 'what stops a quantity comes first')
  assert.equal(items.find((i) => i.id === 'question:anchorage').differenceKg, null, 'an unknown effect is not zero')
})
test('steel that rests on a filled gap is counted apart, and missing steel is not zero', () => {
  const s = start()
  const { estimate } = evaluate(s.project)
  assert.ok(estimate.total.estimatedKg > 0 && estimate.total.estimatedKg < estimate.total.knownKg)
  assert.equal(estimate.total.complete, false)
  const bottom = estimate.members.find((m) => m.memberId === 'B2').groups.find((g) => g.groupId === 'type:B2/bottom')
  assert.equal(bottom.kg, null)
  assert.deepEqual(questionSteel(s.project, s.project.questions[1]).missing, ['type:B2/bottom'])
  // B1 is calculated from read values only.
  assert.equal(estimate.members.find((m) => m.memberId === 'B1').estimatedKg, 0)
})
test('the effect of an alternative is right, and looking at it changes nothing', () => {
  const s = start()
  const before = JSON.stringify(s)
  const [other, none] = optionEffects(s.project, s.project.questions[0])
  // By hand: 3 columns x 4 bars x (0.2 m x 20²/162 + 0.16 m x 16²/162)
  near(other.differenceKg, 3 * 4 * (0.2 * 400 / 162 + 0.16 * 256 / 162))
  near(none.differenceKg, -3 * 4 * (0.8 * 400 / 162 + 0.64 * 256 / 162))
  const p = previewOption(s, 'question:lap', other.option.id)
  assert.deepEqual(p.members.map((m) => m.memberId).sort(), ['C1', 'C2', 'C3'])
  assert.deepEqual(Object.keys(p.byDiameter).sort(), ['16', '20'])
  assert.equal(JSON.stringify(s), before)
})
test('choosing an alternative corrects data, keeps readings, and approves nothing', () => {
  const s = start()
  const s2 = chooseOption(s, previewOption(s, 'question:lap', 'option-1'), answer)
  const lap = field(s2, 'type:C/main20.lap')
  assert.equal(lap.value, 1000)
  assert.equal(lap.status, 'corrected')
  assert.equal(lap.readings.length, 3)
  assert.equal(s2.project.questions[0].status, 'CORRECTED')
  assert.equal(s2.project.questions[0].resolution.role, 'estimator')
  assert.equal(s2.approvals.length, 0)
  assert.ok(reviewQueue(s2).some((i) => i.kind === 'recheck' && i.id === 'type:C/main20.lap'), 'the new value still needs a check')
  assert.ok(finalBlockers(s2).some((b) => /engineer has not confirmed/.test(b.reason)), 'an estimator cannot settle an engineer decision for good')
  assert.throws(() => chooseOption(s2, { ...previewOption(s, 'question:lap', 'option-1') }, answer), /changed after this preview/)
  near(kgOf(s2, 'B1'), kgOf(s, 'B1'))
})
test('accepting needs a reason and a quantity, and a filled gap stays an estimate', () => {
  const s = start()
  assert.throws(() => confirmQuestion(s, 'question:anchorage', answer), /no quantity yet/)
  assert.throws(() => confirmQuestion(s, 'question:zone', { ...answer, note: ' ' }), /Say what you compared/)
  const s2 = confirmQuestion(s, 'question:zone', answer)
  assert.equal(field(s2, 'type:B2.endZone').status, 'verified')
  near(evaluate(s2.project).estimate.total.estimatedKg, evaluate(s.project).estimate.total.estimatedKg)
  assert.throws(() => confirmQuestion(s2, 'question:zone', answer), /already answered/)
  // A person who reads the value on a sheet turns the estimate into a reading, even when the number is the same.
  const read = commitCorrection(s, previewCorrection(s, { fieldId: 'type:B2.endZone', value: '800' }), { ...who, reason: 'Found on sheet 2', evidence: [field(s, 'type:B2.endZone').evidence[0]].map((b) => ({ ...b, role: 'value' })) })
  assert.equal(evaluate(read.project).estimate.total.estimatedKg, 0)
})
test('open questions block approval of their members only; parking keeps the block', () => {
  let s = start()
  s = verify(s, { fieldIds: s.project.fields.filter((f) => f.value !== null).map((f) => f.id), linkIds: s.project.links.filter((l) => l.to).map((l) => l.id) }, { ...who, basis: 'drawing', note: 'test' })
  assert.ok(approvalBlockers(s.project, 'C1').some((b) => /open question: Lap/.test(b.reason)))
  s = parkQuestion(s, 'question:lap', 'ENGINEER_CLARIFICATION', { ...who, reason: 'Which lap governs?' })
  assert.equal(reviewQueue(s).find((i) => i.id === 'question:lap').status, 'info-requested')
  assert.ok(approvalBlockers(s.project, 'C1').length)
  s = confirmQuestion(s, 'question:lap', { ...answer, role: 'engineer' })
  assert.equal(approvalBlockers(s.project, 'C1').length, 0)
  s = approve(s, ['C1', 'C2', 'C3'], who)
  assert.ok(!finalBlockers(s).some((b) => /Lap length.*/.test(b.reason)))
  s = parkQuestion(s, 'question:lap', 'NEEDS_REVIEW', { ...who, reason: 'Opened again' })
  assert.equal(s.approvals.length, 0, 'opening the question again withdraws what rested on it')
})
test('undo puts the old records back exactly, as a new entry', () => {
  const s = start()
  const s2 = chooseOption(s, previewOption(s, 'question:lap', 'option-2'), answer)
  assert.ok(kgOf(s2, 'C1') < kgOf(s, 'C1'))
  near(previewUndo(s2, 1).totalAfter.knownKg, evaluate(s.project).estimate.total.knownKg)
  const s3 = undo(s2, 1, { ...who, reason: 'Wrong choice' })
  assert.equal(JSON.stringify(s3.project), JSON.stringify(s.project))
  assert.equal(s3.revisions.length, 2)
  assert.equal(s3.revisions[1].undoes, 1)
  assert.throws(() => undo(s3, 1, { ...who, reason: 'x' }), /changed again later/)
  assert.equal(JSON.stringify(undo(s3, 2, { ...who, reason: 'After all' }).project), JSON.stringify(s2.project), 'an undo can be undone')
  assert.equal(restoreReview(JSON.parse(JSON.stringify(s3)), who).revision, 2)
})
test('undo refuses entries that changed no data, and gives no approval back', () => {
  let s = startReview(footingExample())
  s = verify(s, { fieldIds: s.project.fields.map((f) => f.id) }, { ...who, basis: 'drawing', note: 'test' })
  s = approve(s, ['A1', 'A2', 'A3', 'A4'], who)
  assert.throws(() => undo(s, 2, { ...who, reason: 'x' }), /changed no data/)
  s = commitCorrection(s, previewCorrection(s, { fieldId: 'type:A.spacing', value: '100' }), { ...who, reason: 'test', assumption: 'test' })
  assert.deepEqual(s.approvals.map((a) => a.memberId), ['A4'])
  s = undo(s, 3, { ...who, reason: 'x' })
  assert.deepEqual(s.approvals.map((a) => a.memberId), ['A4'])
  near(evaluate(s.project).estimate.total.knownKg, 199.28888888888)
})
test('a correction for chosen members changes only them', () => {
  const s = startReview(footingExample())
  const p = previewCorrection(s, { fieldId: 'type:A.spacing', value: '100', memberIds: ['A1', 'A3'] })
  assert.deepEqual(p.members.map((m) => m.memberId), ['A1', 'A3'])
  const s2 = commitCorrection(s, p, { ...who, reason: 'test', assumption: 'test' })
  assert.equal(s2.revisions.length, 1, 'one decision, one entry')
  near(kgOf(s2, 'A2'), kgOf(s, 'A2'))
  near(kgOf(s2, 'A1'), kgOf(s2, 'A3'))
  assert.throws(() => previewCorrection(s, { fieldId: 'type:A.spacing', value: '100', memberIds: [] }), /at least one member/)
  assert.throws(() => previewCorrection(s, { fieldId: 'type:A.spacing', value: '100', memberIds: ['A1'], alsoFieldIds: ['type:A.width'] }), /not both/)
})
test('a correction for similar values names each one, and claims the shown place for the first only', () => {
  const s = startReview(frameDemo().project)
  const box = field(s, 'type:B1.endZone').evidence[0]
  const p = previewCorrection(s, { fieldId: 'type:B1.endZone', value: '900', alsoFieldIds: ['type:B2.endZone'] })
  assert.deepEqual(p.members.map((m) => m.memberId), ['B1', 'B2'])
  assert.equal(p.changes.length, 2)
  const s2 = commitCorrection(s, p, { ...who, reason: 'test', evidence: [box] })
  assert.equal(field(s2, 'type:B1.endZone').issue, undefined)
  assert.equal(field(s2, 'type:B2.endZone').issue, 'assumption')
  assert.throws(() => previewCorrection(s, { fieldId: 'type:B1.endZone', value: '900', alsoFieldIds: ['type:B1/bottom.count'] }), /another unit/)
})
test('taking a member out of scope shows its steel leaving, and can be undone', () => {
  const { project } = questionDemo()
  const out = { ...project.questions[3], id: 'question:scope', status: 'PROVISIONAL', options: [{ id: 'option-1', label: 'Leave out C3', effect: { fields: [], groups: [], without: [], outOfScope: ['C3'] } }] }
  const s = startReview({ ...project, questions: [...project.questions, out] })
  const p = previewOption(s, 'question:scope', 'option-1')
  assert.deepEqual(p.members.map((m) => [m.memberId, m.kgAfter]), [['C3', 0]])
  near(p.totalBefore.knownKg - p.totalAfter.knownKg, kgOf(s, 'C3'))
  near(optionEffects(s.project, out)[0].differenceKg, -kgOf(s, 'C3'))
  const s2 = chooseOption(s, p, answer)
  assert.equal(calculate(s2.project).members.length, 4)
  assert.equal(calculate(undo(s2, 1, { ...who, reason: 'x' }).project).members.length, 5)
  assert.equal(impactOf(s, s.project).members.length, 0)
})
/** A question whose alternative removes a bar group, as "there is no such tie" does in the real project. */
const withoutZone = () => {
  const { project } = questionDemo()
  const gone = project.groups.find((g) => g.id === 'type:C/links')
  const q = { ...project.questions[0], fieldIds: [], groupIds: [gone.id], id: 'question:gone', status: 'PROVISIONAL', needsEngineer: false, options: [{ id: 'option-1', label: 'No such bars', effect: { fields: [], groups: [], without: [gone.id] } }] }
  return { s: startReview({ ...project, questions: [...project.questions, q] }), gone }
}
const byId = (list) => JSON.stringify([...list].sort((a, b) => (a.id < b.id ? -1 : 1)))
test('undo of an alternative that removed a bar group: records, totals, reload and export all return', () => {
  const { s, gone } = withoutZone()
  const s2 = chooseOption(s, previewOption(s, 'question:gone', 'option-1'), answer)
  assert.ok(!s2.project.groups.some((g) => g.id === gone.id))
  assert.ok(kgOf(s2, 'C1') < kgOf(s, 'C1'))
  // An edit in between, on something else, must stay.
  const s3 = commitCorrection(s2, previewCorrection(s2, { fieldId: 'type:B1.endZone', value: '900' }), { ...who, reason: 'test', assumption: 'test' })
  const s4 = restoreReview(JSON.parse(JSON.stringify(undo(s3, 1, { ...who, reason: 'Wrong choice' }))), who)
  assert.equal(byId(s4.project.groups), byId(s.project.groups), 'every group is back, unchanged and once')
  assert.equal(field(s4, 'type:B1.endZone').value, 900)
  assert.equal(new Set(s4.project.groups.map((g) => g.id)).size, s4.project.groups.length)
  near(kgOf(s4, 'C1'), kgOf(s, 'C1'))
  assert.equal(s4.revisions.length, 3)
  const lines = (x) => boqSheets(x, { at: who.at }).find((sheet) => sheet.name === 'Calculations').rows.slice(4).map((r) => r[0].v).sort()
  assert.deepEqual(lines(s4), lines(s))
  assert.equal(byId(s4.project.fields.filter((f) => f.owner === gone.id)), byId(s.project.fields.filter((f) => f.owner === gone.id)), 'its own values are back too')
  // Bars that another question still asks about cannot be removed: refused at the preview, not after it.
  const { project } = s
  const clash = { ...project.questions.at(-1), options: [{ id: 'option-1', label: 'x', effect: { fields: [], groups: [], without: ['type:C/main16'] } }] }
  assert.throws(() => previewOption({ ...s, project: { ...project, questions: [...project.questions.slice(0, -1), clash] } }, 'question:gone', 'option-1'), /does not fit the present project/)
  // The same record twice is a damaged file, not two bars.
  assert.ok(validateProject({ ...s.project, groups: [...s.project.groups, gone] }).length)
})
test('an approval withdrawn by a removed group is not given back by undo', () => {
  let { s } = withoutZone()
  s = verify(s, { fieldIds: s.project.fields.filter((f) => f.value !== null).map((f) => f.id), linkIds: s.project.links.filter((l) => l.to).map((l) => l.id) }, { ...who, basis: 'drawing', note: 'test' })
  s = confirmQuestion(s, 'question:lap', { ...answer, role: 'engineer' })
  for (const q of s.project.questions) if (q.id !== 'question:gone' && q.memberIds.includes('C1') && !q.resolution) s = confirmQuestion(s, q.id, { ...answer, role: 'engineer' })
  // Close the question first, so that the member can be approved; then open it and choose the other reading.
  s = confirmQuestion(s, 'question:gone', answer)
  s = approve(s, ['C1'], who)
  s = parkQuestion(s, 'question:gone', 'NEEDS_REVIEW', { ...who, reason: 'Opened again' })
  s = chooseOption(s, previewOption(s, 'question:gone', 'option-1'), answer)
  s = undo(s, s.revision, { ...who, reason: 'x' })
  assert.equal(s.approvals.length, 0)
})
test('feedback keeps machine, estimator and engineer apart, with old and new values', () => {
  let s = start()
  s = chooseOption(s, previewOption(s, 'question:lap', 'option-1'), { ...answer, role: 'engineer' })
  s = confirmQuestion(s, 'question:zone', answer)
  s = commitCorrection(s, previewCorrection(s, { fieldId: 'type:B2/bottom.anchorage', value: '300' }), { ...who, reason: 'As B1', assumption: 'Same as B1' })
  s = undo(s, 3, { ...who, reason: 'Not sure' })
  const list = feedbackRecords(s)
  assert.deepEqual(list.map((r) => r.source), ['engineer-confirmed', 'human-reviewed', 'human-reviewed', 'human-reviewed'])
  assert.ok(list[0].values.some((v) => v.before === 800 && v.after === 1000 && v.firstReading.method === 'vector'))
  assert.equal(list[2].undone, true)
  assert.ok(list.every((r) => r.kgBefore !== undefined && r.kgAfter !== undefined))
  assert.ok(feedbackRecords(start()).length === 0, 'nothing is recorded for unanswered questions')
})

// Page mapping, against PDF.js itself and against a formula written here from the PDF definition.
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
/** One empty page with the given boxes and rotation. */
function pagePdf({ media, crop, rotate }) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [${media.join(' ')}] ${crop ? `/CropBox [${crop.join(' ')}]` : ''} /Rotate ${rotate} >>`]
  let pdf = '%PDF-1.7\n'
  const at = objects.map((o, i) => { const n = pdf.length; pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; return n })
  const xref = pdf.length
  pdf += `xref\n0 4\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
/** Upright screen position of a point: rotate clockwise about the visible area, y downwards. */
const upright = (x, y, [x0, y0, x1, y1], rotate) => ({ 0: [x - x0, y1 - y], 90: [y - y0, x - x0], 180: [x1 - x, y - y0], 270: [y1 - y, x1 - x] })[rotate]
test('a box lands on its place for every rotation, with and without a crop box, at any zoom', async () => {
  const media = [0, 0, 1190, 842]
  const box = { rect: [200, 300, 260, 312] }
  for (const crop of [null, [50, 40, 1100, 800]]) for (const rotate of [0, 90, 180, 270]) {
    const task = pdfjs.getDocument({ data: pagePdf({ media, crop, rotate }), verbosity: 0 })
    const page = await (await task.promise).getPage(1)
    const base = page.getViewport({ scale: 1 })
    const visible = crop ?? media
    const got = onPage(base, box)
    const [a, b] = [upright(200, 300, visible, rotate), upright(260, 312, visible, rotate)]
    const want = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }
    for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(got[k] - want[k]) < 1e-6, `${k} at rotation ${rotate}, crop ${!!crop}`)
    assert.ok(onVisiblePage(base, got))
    // The picture is drawn with a scaled, shifted viewport. The mark is placed with scale and shift. Both must agree.
    const size = { w: 900, h: 600 }
    for (const view of [closeUp(base, size, [got]), wholePage(base, size), { scale: 3.7, x: -412, y: 96 }]) {
      const drawn = page.getViewport({ scale: view.scale, offsetX: view.x, offsetY: view.y }).convertToViewportPoint(200, 300)
      const [mx, my] = base.convertToViewportPoint(200, 300)
      assert.ok(Math.abs(drawn[0] - (mx * view.scale + view.x)) < 1e-6 && Math.abs(drawn[1] - (my * view.scale + view.y)) < 1e-6)
    }
    const near_ = closeUp(base, size, [got])
    const [l, t] = [got.x * near_.scale + near_.x, got.y * near_.scale + near_.y]
    assert.ok(l >= 0 && t >= 0 && l + got.w * near_.scale <= 900 && t + got.h * near_.scale <= 600, 'the place is fully in view')
    assert.ok(sameGeometry(page, { view: visible, rotate }))
    assert.ok(!sameGeometry(page, { view: visible, rotate: (rotate + 90) % 360 }), 'another rotation is noticed')
    assert.ok(!sameGeometry(page, { view: [0, 0, 842, 595], rotate }), 'another size is noticed')
    await task.destroy()
  }
})
test('a place outside the visible page is not trusted, and no evidence shows the whole sheet', async () => {
  const task = pdfjs.getDocument({ data: pagePdf({ media: [0, 0, 1190, 842], crop: [50, 40, 1100, 800], rotate: 90 }), verbosity: 0 })
  const base = (await (await task.promise).getPage(1)).getViewport({ scale: 1 })
  assert.equal(onVisiblePage(base, onPage(base, { rect: [5, 5, 20, 20] })), false)
  assert.deepEqual(closeUp(base, { w: 800, h: 600 }, []), wholePage(base, { w: 800, h: 600 }))
  await task.destroy()
})
