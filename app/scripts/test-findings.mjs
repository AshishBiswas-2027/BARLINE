// Engineering checks as findings, the breakdown and the filtered BOQ. Invented projects with values worked out by hand.
// node --experimental-strip-types scripts/test-findings.mjs [private project.json]. A private file is only counted.
import { count } from './quiet.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { countedBars, part } from '../src/engine/recipes.ts'
import { validateProject } from '../src/model/project.ts'
import { ALL_BOQ, addAmounts, boqRows, breakdown, drawingValueOf } from '../src/review/breakdown.ts'
import { CLASS_NAME, findings, findingsSummary, FINDING_CLASSES, missingProof, RESULTS, steelIntensity, steelOf, touched } from '../src/review/findings.ts'
import { plausibility } from '../src/review/plausibility.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { approvalBlockers, commitCorrection, confirmMemberList, evaluate, previewCorrection, startReview, undo } from '../src/review/state.ts'
import { DEMOS, footingDemo, frameDemo, questionDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
const box = { source: 'S', page: 1, rect: [0, 0, 10, 10], role: 'value' }
const get = (state, id) => { const f = findings(state).find((x) => x.id === id); assert.ok(f, `no finding ${id}`); return f }
const change = (project, id, part) => ({ ...project, fields: project.fields.map((f) => (f.id === id ? { ...f, ...part } : f)) })
const view = (v) => ({ ...ALL_BOQ, ...v })
const is = (state) => ({ approved: (id) => state.approvals.some((a) => a.memberId === id), ready: () => false, blocked: (id) => approvalBlockers(state.project, id).length > 0 })
/** Straight 16 mm bars in beams of 300 x 500: [clear span, bars, anchorage]. One bar weighs 256/162 kg for each metre. */
function beams(list) {
  const f = (owner, name, value) => ({ id: `${owner}.${name}`, owner, name, unit: name === 'count' ? 'nos' : 'mm', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw: String(value), value }], failedChecks: [], blocking: true, status: 'extracted' })
  return {
    version: 1, name: 'Invented beams', synthetic: true, sources: [{ id: 'S', sha256: 'x', fileName: 's.pdf', sheets: [{ page: 1, sheet: '1', revision: '0' }] }],
    types: list.map((_, i) => ({ id: `type:N${i}`, kind: 'beam' })), members: list.map((_, i) => ({ id: `N${i}`, kind: 'beam', typeId: `type:N${i}`, place: `${i}`, inScope: true, evidence: [box] })),
    groups: list.map((_, i) => ({ id: `type:N${i}/bars`, owner: `type:N${i}`, role: 'bars', evidence: [box], rule: countedBars([part('clearSpan'), part('anchorage', 2)]) })),
    fields: list.flatMap(([span, bars, hold], i) => [f(`type:N${i}`, 'width', 300), f(`type:N${i}`, 'depth', 500), f(`type:N${i}`, 'clearSpan', span), f(`type:N${i}/bars`, 'count', bars), f(`type:N${i}/bars`, 'diameter', 16), f(`type:N${i}/bars`, 'anchorage', hold)]), links: [],
  }
}
const KG_PER_M = 256 / 162
const like = [[5000, 4, 300], [5000, 4, 300], [5200, 4, 300], [4800, 4, 300], [5000, 4, 300]]

test('every overview check is a finding with all its parts, and none loses its result', () => {
  for (const [id, demo] of Object.entries(DEMOS)) {
    const state = startReview(demo.make().project), all = findings(state)
    assert.equal(new Set(all.map((f) => f.id)).size, all.length, `${id}: an ID stands twice`)
    for (const f of all) for (const k of ['question', 'basis', 'found', 'scope', 'compared', 'limit', 'consequence']) assert.ok(f[k]?.length > 3 && !/undefined|NaN|null/.test(f[k]), `${id}, ${f.id}: ${k}`)
    for (const f of all) assert.ok(CLASS_NAME[f.class] && RESULTS.includes(f.result) && !/Not described/.test(f.limit), f.id)
    for (const c of plausibility(state)) {
      const f = all.find((x) => x.id === c.id)
      assert.ok(f, `${id}: ${c.id} is lost`)
      if (!c.id.startsWith('ratio-')) assert.deepEqual([f.result, f.found], [c.result, c.detail], c.id)
    }
    const members = new Set(state.project.members.map((m) => m.id))
    for (const f of all) { assert.ok(f.memberIds.every((m) => members.has(m)), f.id); assert.equal(new Set(f.memberIds).size, f.memberIds.length, f.id) }
    const order = all.map((f) => FINDING_CLASSES.indexOf(f.class))
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
  }
})
test('a check that cannot run says why, and is never a pass', () => {
  const s = startReview(footingDemo().project)
  for (const [id, why] of [['rules', /no clause has been checked/], ['benchmark', /no suitable source/], ['mass', /invented data/], ['whole', /chairs and separators/]]) {
    const f = get(s, id)
    assert.equal(f.result, 'not-evaluated', id)
    assert.match(f.found, why)
  }
  assert.ok(get(s, 'rules').references && get(s, 'benchmark').references)
  assert.equal(get(s, 'measuring').result, 'info', 'rules that cite a page nobody confirmed are not a pass')
})
test('no reassuring words while essential proof is missing', () => {
  const s = startReview(beams(like))
  const text = findingsSummary(s, findings(s))
  assert.equal(text.proven, false)
  assert.match(text.text, /cannot be relied on yet: nobody has compared the member list/)
  // 5 beams with 4 used values each: span, anchorage, number and diameter.
  assert.ok(missingProof(s).some((p) => p.startsWith('20 of the 20 values used were not compared')))
  const listed = confirmMemberList(s, who, 'counted')
  assert.equal(findingsSummary(listed, findings(listed)).title, 'No check found a contradiction, but the total is not proven')
  assert.equal(get(listed, 'list').result, 'pass')
  assert.match(get(listed, 'ids').limit, /do not prove that every member was found/)
})
test('mixed missing and estimated steel stay apart, and a shared bar group counts once', () => {
  const s = startReview(questionDemo().project)
  const { estimate } = evaluate(s.project)
  const [gap, guess] = [get(s, 'calculated'), get(s, 'estimated')]
  assert.deepEqual([gap.result, gap.memberIds, gap.unknownGroups, gap.knownKg], ['attention', ['B2'], 1, 0])
  assert.equal(guess.result, 'info')
  assert.equal(guess.unknownGroups, 0)
  near(guess.knownKg, estimate.total.estimatedKg)
  assert.ok(gap.queueItem && guess.queueItem, 'both lead to the queue')
  assert.ok(!gap.groupKeys.some((k) => guess.groupKeys.includes(k)))
  // B2 stands in several findings. Naming one 40 kg group twice must not make 80 kg.
  const key = guess.groupKeys[0], once = steelOf(s.project, [key])
  near(touched(s.project, [{ ...guess, groupKeys: [key] }, { ...gap, groupKeys: [key] }]).knownKg, once.knownKg)
  assert.ok(findings(s).filter((f) => f.memberIds.includes('B2')).length >= 2)
  assert.ok(touched(s.project, findings(s)).knownKg <= estimate.total.knownKg + 1e-6)
})
test('steel per m³ covers complete members only, names the rest, and survives a zero', () => {
  // 4 bars x 5.6 m x 256/162 over 0.3 x 0.5 x 5 m³, twice. The third beam has a span of zero, the fourth has no number of bars.
  let p = beams([[5000, 4, 300], [5000, 4, 300], [0, 4, 300], [5000, 4, 300]])
  p = change(p, 'type:N3/bars.count', { value: null, status: 'needs-review', issue: 'missing' })
  const r = steelIntensity(p, 'beam')
  assert.deepEqual(r.covered, ['N0', 'N1'])
  assert.deepEqual(r.excluded.map((x) => x.memberId).sort(), ['N2', 'N3'])
  near(r.m3, 1.5)
  near(r.kgPerM3, (4 * 5.6 * KG_PER_M) / 0.75)
  const f = get(startReview(p), 'ratio-beam')
  assert.match(f.found, /for 2 of 4 beams only/)
  assert.ok(f.notes.some((n) => /Left out: N3, because some of its steel has no quantity/.test(n)))
  const none = steelIntensity(beams([[0, 4, 300]]), 'beam')
  assert.deepEqual([none.kgPerM3, none.m3], [null, 0])
  assert.equal(get(startReview(beams([[0, 4, 300]])), 'ratio-beam').result, 'not-evaluated')
  assert.equal(steelIntensity(beams([]), 'column').kgPerM3, null)
})
test('beams that share bars are compared together or not at all', () => {
  // The top bars through B2 are weighed in B1. B2 is not complete, so B1 alone would carry steel of concrete that is left out.
  const r = steelIntensity(frameDemo().project, 'beam')
  assert.deepEqual([r.covered, r.kgPerM3], [[], null])
  assert.match(r.excluded.find((x) => x.memberId === 'B1').why, /shares bars with B2/)
})
test('a repeated contribution is caught', () => {
  const s = startReview(beams([[5000, 4, 300], [5000, 4, 300]]))
  assert.equal(get(s, 'ids').result, 'pass')
  const p = { ...s.project, groups: [...s.project.groups, s.project.groups[0]] }
  assert.ok(validateProject(p).length, 'such a file is refused on loading')
  const f = get({ ...s, project: p }, 'ids')
  assert.deepEqual([f.result, f.memberIds], ['attention', ['N0']])
  near(f.knownKg, 2 * 4 * 5.6 * KG_PER_M)
})
test('too few like beams give no verdict and say how many there are; enough give group, middle value and reasons', () => {
  const few = get(startReview(beams(like.slice(0, 4))), 'spans')
  assert.equal(few.result, 'not-evaluated')
  assert.match(few.scope, /largest group of one size has 4 finished beams; at least 5/)
  const f = get(startReview(beams([...like, [5000, 12, 300]])), 'spans')
  assert.equal(f.result, 'attention')
  const [row] = f.peers
  assert.deepEqual([row.memberId, row.group, row.unit], ['N5', 6, 'kg/m'])
  near(row.value, (12 * 5.6 * KG_PER_M) / 5)
  near(row.baseline, (4 * 5.6 * KG_PER_M) / 5)
  // A beam of another size is not a peer.
  const other = change(beams([...like, [5000, 12, 300]]), 'type:N5.width', { value: 400 })
  assert.equal(get(startReview(other), 'spans').result, 'pass')
  assert.match(get(startReview(other), 'spans').notes[0], /Not compared: 1 beam in 1 size/)
})
test('an unknown support and an end without any record are told apart', () => {
  const s = startReview(frameDemo().project)
  const f = get(s, 'ends')
  assert.equal(f.result, 'attention')
  assert.deepEqual(f.memberIds, ['B1'])
  assert.match(f.scope, /4 ends of 2 beams/)
  assert.equal(f.queueItem.id, 'link:B1/left')
  const bare = get(startReview(beams([[5000, 4, 300]])), 'ends')
  assert.equal(bare.result, 'info')
  assert.match(bare.found, /2 beam ends without any support record. A free end also has none/)
})
test('a wrong result put into the estimate is caught in the sums and in the weight', () => {
  const s = startReview(footingDemo().project)
  assert.deepEqual([get(s, 'sums').result, get(s, 'weights').result], ['pass', 'pass'])
  const g = evaluate(s.project).estimate.members[0].groups[0], kg = g.kg
  g.kg = kg + 5
  assert.deepEqual([get(s, 'sums').result, get(s, 'weights').result], ['attention', 'attention'])
  assert.match(get(s, 'weights').found, /A1/)
  assert.match(get(s, 'sums').found, /differ by 5.000 kg/)
  g.kg = kg
  const e = evaluate(s.project).estimate
  e.total.byDiameter['12'] -= 1
  assert.equal(get(s, 'sums').result, 'attention')
  e.total.byDiameter['12'] += 1
  assert.equal(get(s, 'weights').result, 'pass')
})
test('a wrong unit and an impossible number are named', () => {
  const f = get({ ...startReview(beams([[5000, 4, 300], [5000, 4, 300]])), project: change(beams([[5000, 4, 300], [5000, 4, 300]]), 'type:N1.clearSpan', { unit: 'nos' }) }, 'units')
  assert.deepEqual([f.result, f.memberIds, f.unknownGroups], ['attention', ['N1'], 1])
  assert.match(f.found, /1 bar group with a value in the wrong unit/)
})
test('findings follow a correction and its undo', () => {
  const s = startReview(beams([...like, [5000, 12, 300]]))
  const fixed = commitCorrection(s, previewCorrection(s, { fieldId: 'type:N5/bars.count', value: '4' }), { ...who, reason: 'misread', assumption: 'as the others' })
  assert.equal(get(fixed, 'spans').result, 'pass')
  const back = undo(fixed, fixed.revision, { ...who, reason: 'no' })
  assert.equal(get(back, 'spans').result, 'attention')
  const f = startReview(frameDemo().project)
  const known = commitCorrection(f, previewCorrection(f, { fieldId: 'type:B2/bottom.anchorage', value: '300' }), { ...who, reason: 'as B1', assumption: 'as B1' })
  assert.deepEqual([get(f, 'calculated').result, get(known, 'calculated').result, get(undo(known, known.revision, { ...who, reason: 'no' }), 'calculated').result], ['attention', 'pass', 'attention'])
  // Now both beams are complete: 82.9728 + 24.6519 kg over 0.3 x 0.45 x (4 + 3) m³.
  near(steelIntensity(known.project, 'beam').kgPerM3, (82.9728 + 24.6519) / (0.135 * 7), 1e-3)
})
test('breakdown: both charts add up to the total, unknown is counted beside the bar', () => {
  for (const [id, demo] of Object.entries(DEMOS)) {
    const { project } = demo.make(), { total } = evaluate(project).estimate, b = breakdown(project)
    const missing = evaluate(project).estimate.members.flatMap((m) => m.groups).filter((g) => g.kg === null).length
    for (const rows of [b.byDiameter, b.byKind]) { near(rows.reduce((n, r) => n + r.drawnKg + r.estimatedKg, 0), total.knownKg); near(rows.reduce((n, r) => n + r.estimatedKg, 0), total.estimatedKg) }
    assert.equal(b.byKind.reduce((n, r) => n + r.unknownGroups, 0), missing, id)
    assert.equal(b.byDiameter.reduce((n, r) => n + r.unknownGroups, 0) + b.noSize, missing, id)
  }
  assert.equal(breakdown(beams([])).scaleKg, 0)
})
test('filtered subtotal is the sum of its rows', () => {
  const s = startReview(footingDemo().project)
  const { total } = evaluate(s.project).estimate
  near(addAmounts(boqRows(s.project, ALL_BOQ, is(s))).knownKg, total.knownKg)
  // A1 by hand: 14 bars of 1.9 m each way, 144/162 kg for each metre.
  const one = boqRows(s.project, view({ search: 'a1' }), is(s))
  assert.deepEqual(one.map((r) => r.result.memberId), ['A1'])
  near(addAmounts(one).knownKg, 2 * 14 * 1.9 * (144 / 162))
  const q = startReview(questionDemo().project), whole = evaluate(q.project).estimate.total
  let kg = 0
  for (const d of Object.keys(whole.byDiameter)) {
    const rows = boqRows(q.project, view({ diameter: d }), is(q))
    near(addAmounts(rows).knownKg, whole.byDiameter[d]); kg += addAmounts(rows).knownKg
  }
  near(kg, whole.knownKg)
  const kinds = ['footing', 'column', 'beam'].map((kind) => addAmounts(boqRows(q.project, view({ kind }), is(q))))
  near(kinds.reduce((n, a) => n + a.knownKg, 0), whole.knownKg)
  near(kinds.reduce((n, a) => n + a.estimatedKg, 0), whole.estimatedKg)
  assert.deepEqual(boqRows(q.project, view({ show: 'incomplete' }), is(q)).map((r) => [r.result.memberId, r.unknownGroups]), [['B2', 1]])
  assert.deepEqual(boqRows(q.project, view({ show: 'estimated' }), is(q)).map((r) => r.result.memberId), ['B2'])
  assert.deepEqual(boqRows(q.project, view({ type: 'type:C', only: { ids: ['C1', 'B1'], why: 'x' } }), is(q)).map((r) => r.result.memberId), ['C1'])
  assert.equal(boqRows(q.project, view({ show: 'approved' }), is(q)).length, 0)
})
test('each bar group leads to a value that is marked on a drawing', () => {
  for (const [id, demo] of Object.entries(DEMOS)) {
    const { project } = demo.make(), placed = new Set(project.fields.filter((f) => f.evidence.length).map((f) => f.id))
    for (const g of evaluate(project).estimate.members.flatMap((m) => m.groups)) if (g.inputs.length) assert.ok(placed.has(drawingValueOf(project, g)), `${id}: ${g.groupId}`)
  }
})

if (process.argv[2]) test('private project: findings are complete and agree with the estimate', () => {
  const project = JSON.parse(readFileSync(process.argv[2], 'utf8')), state = startReview(project)
  const all = findings(state, reviewQueue(state)), { estimate } = evaluate(project)
  for (const r of RESULTS) console.log(r, count(all.filter((f) => f.result === r)))
  for (const f of all) console.log('  ', f.class, '|', f.id, '|', f.result, '| members', count(f.memberIds), '| bar groups', count(new Set(f.groupKeys)), '| without quantity', count(Array(f.unknownGroups).fill(0)), '| evidence', f.evidenceId ? 'yes' : 'no', '| queue', f.queueItem ? 'yes' : 'no')
  for (const kind of ['footing', 'column', 'beam']) { const r = steelIntensity(project, kind); console.log('intensity', kind, 'covered', count(r.covered), '| left out', count(r.excluded)) }
  const missing = estimate.members.flatMap((m) => m.groups).filter((g) => g.kg === null), b = breakdown(project)
  for (const rows of [b.byDiameter, b.byKind]) near(rows.reduce((n, r) => n + r.drawnKg + r.estimatedKg, 0), estimate.total.knownKg)
  assert.equal(b.byKind.reduce((n, r) => n + r.unknownGroups, 0), missing.length)
  assert.equal(b.byDiameter.reduce((n, r) => n + r.unknownGroups, 0) + b.noSize, missing.length)
  const rows = boqRows(project, ALL_BOQ, is(state))
  near(addAmounts(rows).knownKg, estimate.total.knownKg)
  for (const id of ['sums', 'weights', 'ids']) assert.equal(all.find((f) => f.id === id).result, 'pass', id)
  console.log('bar groups without a place on a drawing', count(estimate.members.flatMap((m) => m.groups).filter((g) => !g.countedIn && !drawingValueOf(project, g))))
})
