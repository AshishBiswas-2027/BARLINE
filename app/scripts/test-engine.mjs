// Calculation, correction and approval checks. Usage: node --experimental-strip-types scripts/test-engine.mjs
// Expected kg come from tests/derive_expected.py, which shares no code with the engine.
import test from 'node:test'
import assert from 'node:assert/strict'
import { calculate } from '../src/engine/calculate.ts'
import { checkStructure, connections } from '../src/engine/structure.ts'
import { parseCount, parseMm, roundKg } from '../src/engine/units.ts'
import { validateProject } from '../src/model/project.ts'
import * as R from '../src/review/state.ts'
import { progress, reviewTasks } from '../src/review/tasks.ts'
import { footingExample, frameExample } from '../src/synthetic/projects.ts'

const near = (actual, expected, tolerance = 1e-6) => assert.ok(actual !== null && Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`)
const who = { by: 'Tester', at: '2026-12-26T14:00:00+05:30' }
const seen = { ...who, basis: 'drawing', note: '' }
const why = { ...who, reason: 'Spacing misread', evidence: [{ source: 'S', page: 2, rect: [100, 150, 300, 250], role: 'value' }] }
const kg = (project) => Object.fromEntries(calculate(project).members.map((m) => [m.memberId, m.complete ? m.knownKg : null]))
const field = (p, id) => p.fields.find((f) => f.id === id)
const footingWith = (id, change) => { const p = footingExample(); Object.assign(field(p, id), change); return p }
const reasons = (p, id = 'A1') => calculate(p).members.find((m) => m.memberId === id).unresolved.map((u) => `${u.input}: ${u.reason}`).join('; ')
const code = (c) => (e) => e instanceof R.ReviewError && e.code === c
const SHARED = { fieldId: 'type:A.spacing', value: '100' }

function approvedFootings() {
  let s = R.startReview(footingExample())
  s = R.verify(s, { fieldIds: s.project.fields.map((f) => f.id) }, seen)
  return R.approve(s, ['A1', 'A2', 'A3', 'A4'], who)
}

test('footings: initial quantities', () => {
  const e = calculate(footingExample())
  assert.deepEqual(validateProject(footingExample()), [])
  for (const id of ['A1', 'A2', 'A3']) near(kg(footingExample())[id], 47.28888888888889)
  near(kg(footingExample()).A4, 57.422222222222224)
  near(e.total.knownKg, 199.2888888888889)
  assert.equal(e.members[0].groups[0].count, 14)
  assert.equal(e.members[0].groups[0].cutLengthMm, 1900)
})

test('column and beams match the independent derivation', () => {
  assert.deepEqual(validateProject(frameExample()), [])
  const e = calculate(frameExample())
  const group = (m, g) => e.members.find((x) => x.memberId === m).groups.find((x) => x.groupId.endsWith(g))
  near(group('C1', '/main20').kg, 37.530864); near(group('C1', '/main16').kg, 23.008395)
  near(group('C1', '/ties').kg, 11.994074); near(group('C1', '/links').kg, 2.955062)
  assert.equal(group('C1', '/ties').count, 22)
  near(group('B1', '/bottom').kg, 14.538272); near(group('B1', '/stirrups').kg, 32.079012)
  near(group('B1', '/top').kg, 26.232099); near(group('B1', '/top-extra').kg, 10.123457)
  assert.equal(group('B1', '/stirrups').count, 58)
  near(group('B2', '/bottom').kg, 11.377778); near(group('B2', '/stirrups').kg, 13.274074)
  assert.equal(group('B2', '/top').kg, 0)
  assert.equal(group('B2', '/top').countedIn, 'B1/top')
  near(e.total.knownKg, 75.488395 + 82.97284 + 24.651852, 1e-5)
})

test('results show formula, inputs, evidence, assumptions and version', () => {
  const e = calculate(footingExample())
  const g = e.members[3].groups[0]
  assert.ok(e.engineVersion)
  assert.deepEqual(g.inputs.map((i) => i.fieldId).sort(), ['A4.spacing', 'type:A.cover', 'type:A.diameter', 'type:A.length', 'type:A.width'])
  assert.ok(g.inputs.every((i) => i.evidence.length && i.unit === 'mm' && i.status === 'extracted'))
  assert.equal(g.steps.find((s) => s.quantity === 'Cutting length').formula, 'length − 2 × cover')
  assert.equal(g.steps.find((s) => s.quantity === 'Cutting length').numbers, '2000 − 2 × 50')
  assert.ok(g.assumptions.some((a) => /no bends/.test(a)))
  assert.equal(g.verification, 'unverified')
})

test('spacing boundaries', () => {
  // Distance between end bars = width - 2 x 50 - 12.
  const count = (width, spacing) => calculate((() => { const p = footingWith('type:A.width', { value: width }); field(p, 'type:A.spacing').value = spacing; return p })()).members[0].groups[0].count
  assert.equal(count(1612, 150), 11) // 1500 / 150 exactly
  assert.equal(count(1613, 150), 12) // one mm more needs one more bar
  assert.equal(count(1611, 150), 11)
  assert.equal(count(112, 150), 1) // first and last bar are the same bar
  assert.equal(count(412.3, 100.1), 4) // 300.3 / 100.1 = 3 exactly, despite binary rounding
})

test('unusable inputs give no quantity and a named reason', () => {
  for (const [id, change, expected] of [
    ['type:A.width', { value: 90 }, /larger than the member/],
    ['type:A.length', { value: 80 }, /larger than the member/],
    ['type:A.diameter', { value: 0 }, /not a possible bar diameter/],
    ['type:A.diameter', { value: 120 }, /not a possible bar diameter/],
    ['type:A.diameter', { value: 12.5 }, /not a possible bar diameter/],
    ['type:A.spacing', { value: 0 }, /cannot be zero/],
    ['type:A.spacing', { value: -150 }, /not a valid number/],
    ['type:A.spacing', { value: '150' }, /not a valid number/],
    ['type:A.spacing', { unit: 'nos' }, /expected mm/],
  ]) {
    const p = footingWith(id, change)
    assert.equal(kg(p).A1, null, id)
    assert.match(reasons(p), expected)
  }
  assert.equal(kg(footingWith('type:A.spacing', { value: 0 })).A4 !== null, true) // A4 has its own spacing
})

test('unknown is not zero', () => {
  const p = footingWith('type:A.spacing', { value: null, issue: 'missing', status: 'needs-review', evidenceGap: 'not shown' })
  const e = calculate(p)
  assert.match(reasons(p), /spacing: not shown/)
  assert.equal(e.members[0].groups[0].kg, null)
  assert.equal(e.total.complete, false)
  near(e.total.knownKg, 57.422222222222224) // A4 only, labelled incomplete
  const removed = footingExample(); removed.fields = removed.fields.filter((f) => f.name !== 'cover')
  assert.match(reasons(removed), /cover: not recorded/)
  const bare = footingExample(); bare.groups = []
  assert.match(reasons(bare), /no bar groups/)
  const noRule = footingExample(); delete noRule.groups[0].rule
  assert.match(reasons(noRule), /no calculation rule/)
  // A stated count of zero is a real zero.
  const zero = frameExample(); field(zero, 'B1/top-extra.count').value = 0
  const b1 = calculate(zero).members.find((m) => m.memberId === 'B1')
  assert.equal(b1.complete, true)
  assert.equal(b1.groups.find((g) => g.groupId === 'B1/top-extra').kg, 0)
})

test('mass basis: approximation for synthetic only, table for real projects', () => {
  const real = footingExample(); real.synthetic = false
  assert.equal(calculate(real).total.complete, false)
  assert.match(reasons(real), /no nominal mass table/)
  real.massTable = { source: 'Test table, invented', checkedBy: null, kgPerM: { 12: 0.9 } }
  near(kg(real).A1, 28 * 1.9 * 0.9)
  assert.ok(R.approvalBlockers(real, 'A1').some((b) => /mass per metre/.test(b.reason)))
  field(real, 'type:A.diameter').value = 16
  assert.match(reasons(real), /nothing for 16 mm/)
  const mixed = footingExample(); mixed.massTable = real.massTable
  assert.match(validateProject(mixed).join(), /approximate mass/)
})

test('units and rounding', () => {
  for (const [text, mm] of [['2000', 2000], ['2000 mm', 2000], ['200cm', 2000], ['2 m', 2000], ['1.1 m', 1100], ['0.125 M', 125], ['0', 0]]) assert.equal(parseMm(text), mm)
  for (const text of ['', '6 ft', '-5', '1e3', '12,5', 'abc', '1.2.3']) assert.equal(parseMm(text), null)
  assert.equal(parseCount('14'), 14); assert.equal(parseCount('14.5'), null)
  assert.equal(roundKg(199.2888888888889), 199.29); assert.equal(roundKg(1.005), 1.01); assert.equal(roundKg(2.675), 2.68)
  const total = calculate(footingExample()).total.knownKg
  assert.notEqual(roundKg(total, 1), roundKg(roundKg(47.28888888888889, 0) * 3 + roundKg(57.4222222, 0), 1)) // rounding first would differ
})

test('totals agree by member, diameter and category; repeat runs are identical', () => {
  const e = calculate(frameExample())
  const add = (list) => list.reduce((a, b) => a + b, 0)
  near(add(Object.values(e.total.byDiameter)), e.total.knownKg, 1e-9)
  near(add(e.members.map((m) => m.knownKg)), e.total.knownKg, 1e-9)
  near(add(Object.values(e.byKind).map((k) => k.knownKg)), e.total.knownKg, 1e-9)
  assert.equal(e.byKind.footing.complete, false) // no footings recorded is not a complete zero
  assert.equal(JSON.stringify(calculate(frameExample())), JSON.stringify(e))
})

test('unverified readings block approval (LIM-007)', () => {
  let s = R.startReview(footingExample())
  assert.throws(() => R.approve(s, ['A1'], who), code('blocked'))
  s = R.crossCheck(s, ['type:A.width'], { by: 'automatic', at: who.at }, 'Plan and schedule agree')
  assert.equal(field(s.project, 'type:A.width').status, 'cross-checked')
  s = R.verify(s, { fieldIds: s.project.fields.filter((f) => f.id !== 'type:A.width').map((f) => f.id) }, seen)
  assert.deepEqual(R.approvalBlockers(s.project, 'A1').map((b) => b.fieldId), ['type:A.width'])
  s = R.verify(s, { fieldIds: ['type:A.width'] }, seen)
  assert.equal(calculateState(s, 'A1').verification, 'verified')
  assert.equal(s.approvals.length, 0) // verified is not approved
  s = R.approve(s, ['A1'], who)
  assert.equal(R.finalBlockers(s).length, 4) // three members and the member list
  s = R.setAside(s, 'type:A.cover', 'disputed', { ...who, reason: 'Two sheets differ' })
  assert.equal(s.approvals.length, 0)
})
const calculateState = (s, id) => R.evaluate(s.project).estimate.members.find((m) => m.memberId === id)

test('acceptance: preview, cancel, then confirm the shared spacing correction', () => {
  const s = approvedFootings()
  near(R.evaluate(s.project).estimate.total.knownKg, 199.2888888888889)
  const before = JSON.stringify(s)

  const preview = R.previewCorrection(s, SHARED)
  near(preview.totalAfter.knownKg - preview.totalBefore.knownKg, 60.8)
  near(preview.byDiameter[12], 60.8)
  assert.deepEqual(preview.members.map((m) => m.memberId), ['A1', 'A2', 'A3'])
  assert.deepEqual(preview.keepOwnValue, ['A4'])
  assert.deepEqual(preview.withdraws, ['A1', 'A2', 'A3'])
  assert.equal(JSON.stringify(s), before) // cancel: nothing changed

  const t = R.commitCorrection(s, R.previewCorrection(s, SHARED), why)
  assert.equal(JSON.stringify(s), before) // the old state is still intact
  const now = kg(t.project)
  for (const id of ['A1', 'A2', 'A3']) near(now[id], 67.55555555555556)
  near(now.A4, 57.422222222222224)
  near(R.evaluate(t.project).estimate.total.knownKg, 260.0888888888889)
  assert.deepEqual(t.approvals.map((a) => a.memberId), ['A4'])
  assert.equal(field(t.project, 'A4.spacing').value, 125)
  const f = field(t.project, 'type:A.spacing')
  assert.equal(f.status, 'corrected') // not verified by being corrected
  assert.deepEqual(f.readings.map((r) => r.value), [150, 100])
  const last = t.revisions.at(-1)
  assert.equal(last.changes[0].before.value, 150)
  assert.deepEqual(last.withdrawn.map((a) => a.memberId), ['A1', 'A2', 'A3'])
  near(last.after.knownKg - last.before.knownKg, 60.8)
  assert.throws(() => R.approve(t, ['A1'], who), code('blocked'))
  const again = R.approve(R.verify(t, { fieldIds: ['type:A.spacing'] }, seen), ['A1', 'A2', 'A3'], who)
  assert.equal(again.approvals.length, 4)
  assert.deepEqual(R.finalBlockers(R.confirmMemberList(again, who, 'Counted on the plan')), [])
})

test('correcting one member leaves the others alone', () => {
  const s = approvedFootings()
  const t = R.commitCorrection(s, R.previewCorrection(s, { ...SHARED, memberId: 'A2' }), why)
  near(kg(t.project).A2, 67.55555555555556); near(kg(t.project).A1, 47.28888888888889)
  assert.deepEqual(t.approvals.map((a) => a.memberId), ['A1', 'A3', 'A4'])
  const u = R.commitCorrection(t, R.previewCorrection(t, { fieldId: 'type:A.spacing', value: '200', memberId: 'A2' }), why)
  assert.equal(u.project.fields.length, t.project.fields.length) // same override edited, not a second one
  assert.throws(() => R.previewCorrection(s, { fieldId: 'A4.spacing', value: '100', memberId: 'A1' }), code('invalid'))
})

test('diameter correction moves kg between diameters', () => {
  const preview = R.previewCorrection(approvedFootings(), { fieldId: 'type:A.diameter', value: '16' })
  near(preview.byDiameter[12], -199.2888888888889)
  assert.ok(preview.byDiameter[16] > 199)
  near(preview.byDiameter[12] + preview.byDiameter[16], preview.totalAfter.knownKg - preview.totalBefore.knownKg, 1e-9)
})

test('stale, incomplete and invalid corrections are refused', () => {
  const s = approvedFootings()
  const old = R.previewCorrection(s, SHARED)
  const moved = R.commitCorrection(s, R.previewCorrection(s, { fieldId: 'type:A.cover', value: '60' }), why)
  assert.throws(() => R.commitCorrection(moved, old, why), code('stale'))
  assert.throws(() => R.commitCorrection(s, old, { ...why, reason: ' ' }), code('invalid'))
  assert.throws(() => R.commitCorrection(s, old, { ...who, reason: 'x' }), code('invalid'))
  for (const value of ['', '0', '-100', '6 ft', '150']) assert.throws(() => R.previewCorrection(s, { ...SHARED, value }), code('invalid'), value)
  assert.throws(() => R.previewCorrection(s, { fieldId: 'type:A.cover', value: '1 m' }), code('invalid'))
  const assumed = R.commitCorrection(s, old, { ...who, reason: 'Not shown', assumption: 'Same as next type' })
  assert.equal(field(assumed.project, 'type:A.spacing').issue, 'assumption')
  const accepted = R.verify(assumed, { fieldIds: ['type:A.spacing'] }, { ...who, basis: 'assumption', note: 'Same as next type' })
  assert.ok(calculateState(accepted, 'A1').groups[0].assumptions.includes('spacing: Same as next type'))
})

test('history rebuilds the original, and saved work reopens unchanged', () => {
  let s = approvedFootings()
  s = R.commitCorrection(s, R.previewCorrection(s, { ...SHARED, memberId: 'A1' }), why)
  s = R.commitCorrection(s, R.previewCorrection(s, SHARED), why)
  const p = structuredClone(s.project)
  for (const r of [...s.revisions].reverse()) for (const c of [...r.changes].reverse()) {
    const i = p[c.list].findIndex((x) => x.id === c.after.id)
    if (c.before) p[c.list][i] = c.before; else p[c.list].splice(i, 1)
  }
  assert.deepEqual(p, footingExample())

  const saved = JSON.parse(JSON.stringify(s))
  assert.deepEqual(R.restoreReview(saved, who), saved)
  const tampered = structuredClone(saved); field(tampered.project, 'A4.spacing').value = 75
  const opened = R.restoreReview(tampered, who)
  assert.deepEqual(opened.revisions.at(-1).withdrawn.map((a) => a.memberId), ['A4'])
  saved.revisions.shift()
  assert.throws(() => R.restoreReview(saved, who), code('invalid'))
})

test('geometry of a neighbour reaches the continuous bar', () => {
  const s = R.startReview(frameExample())
  const preview = R.previewCorrection(s, { fieldId: 'type:B2.clearSpan', value: '3.2 m' })
  assert.deepEqual(preview.members.map((m) => m.memberId), ['B1', 'B2'])
  near(preview.members[0].kgAfter - preview.members[0].kgBefore, 2 * 0.2 * 256 / 162)
})

test('connections and duplicated steel', () => {
  const p = frameExample()
  assert.deepEqual(connections(p, 'C1').map((c) => [c.other, c.incoming]), [['B1', true], ['B2', true]])
  const kinds = (q) => checkStructure(q).filter((f) => f.kind !== 'unknown-connection').map((f) => f.kind)
  assert.deepEqual(kinds(p), [])
  assert.ok(checkStructure(p).some((f) => f.message === 'B1: left-support is not known' && f.blocking))

  const twice = frameExample(); Object.assign(twice.groups.find((g) => g.id === 'B2/top'), { countedIn: undefined, rule: p.groups[0].rule })
  assert.deepEqual(kinds(twice), ['duplicate-steel'])
  const loose = frameExample(); loose.links = loose.links.filter((l) => l.kind !== 'continues-into')
  assert.deepEqual(kinds(loose), ['duplicate-steel'])
  const wrong = frameExample(); wrong.links[0].kind = 'supports'
  assert.deepEqual(kinds(wrong), ['wrong-connection'])
  const same = footingExample(); same.members[1].place = '1/A'
  assert.deepEqual(kinds(same), ['duplicate-member'])
  assert.throws(() => R.confirmMemberList(R.startReview(same), who, 'ok'), code('blocked'))
  const lost = frameExample(); lost.links[0].to = 'C9'
  assert.match(validateProject(lost).join(), /unknown member C9/)
})

test('an unknown support blocks a beam until it is set and verified', () => {
  const p = frameExample()
  p.members.push({ ...p.members[0], id: 'C2', place: '1/A' })
  let s = R.startReview(p)
  s = R.verify(s, { fieldIds: s.project.fields.map((f) => f.id), linkIds: ['B1/right', 'B2/left', 'B1/next'] }, seen)
  assert.deepEqual(R.approvalBlockers(s.project, 'B1').map((b) => b.reason), ['B1: left-support is not known'])
  s = R.approve(s, ['C1', 'C2'], who)
  assert.ok(checkStructure(R.setLink(s, 'B1/left', 'C1', why).project).some((f) => /both ends/.test(f.message)))
  s = R.setLink(s, 'B1/left', 'C2', why)
  assert.throws(() => R.approve(s, ['B1'], who), code('blocked'))
  s = R.approve(R.verify(s, { linkIds: ['B1/left'] }, seen), ['B1', 'B2'], who)
  assert.equal(s.approvals.length, 4) // the columns kept theirs
})

test('review tasks: one per shared value, honest about unknown effect', () => {
  const p = footingWith('type:A.spacing', { issue: 'conflicting-readings', status: 'needs-review', failedChecks: ['two readings'] })
  field(p, 'type:A.spacing').readings.push({ method: 'ai', version: '1', raw: '100', value: 100 })
  Object.assign(field(p, 'A4.spacing'), { value: null, issue: 'missing', status: 'needs-review' })
  let s = R.startReview(p)
  const [first, second, third] = reviewTasks(s)
  assert.equal(first.fieldId, 'A4.spacing'); assert.equal(first.possibleKg, null) // unknown sorts high
  assert.equal(second.fieldId, 'type:A.spacing')
  assert.deepEqual([second.memberIds, second.exceptions, second.alternatives, second.hideCandidates], [['A1', 'A2', 'A3'], ['A4'], [100], true])
  near(second.possibleKg.low, 141.86666666666667); near(second.possibleKg.high, 202.66666666666666)
  assert.equal(third.kind, 'verify'); assert.ok(second.evidence.length)
  s = R.setAside(s, 'type:A.spacing', 'deferred', { ...who, reason: 'Ask the engineer' })
  assert.equal(reviewTasks(s).find((t) => t.fieldId === 'type:A.spacing').status, 'deferred')
  assert.deepEqual(progress(s), { openTasks: 6, verifiedFields: 0, members: 4, readyToApprove: 0, approved: 0 })
})
