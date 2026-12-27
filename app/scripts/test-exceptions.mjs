// Exception-based review: what a person is asked, what stays routine, how values are labelled, and what an approval states.
// node --experimental-strip-types scripts/test-exceptions.mjs [private project.json]. Invented values; a private file is only counted.
import { count } from './quiet.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { countedBars, part } from '../src/engine/recipes.ts'
import { issueOf, validateProject } from '../src/model/project.ts'
import { connectionReport, connectionRows } from '../src/review/connections.ts'
import { estimatesBySupport, missingGroups, supportOf } from '../src/review/estimates.ts'
import { HIGH_IMPACT, heavyReadings, isRoutine, reviewGroups, reviewSummary, SECTIONS, steelOnValue } from '../src/review/groups.ts'
import { DEFAULT_VIEW, exceptionsOf, reviewQueue, viewQueue } from '../src/review/queue.ts'
import { approvalBlockers, approve, commitCorrection, confirmMemberList, evaluate, finalBlockers, openExceptions, previewCorrection, restoreReview, setAside, startReview, uncheckedScope, undo, verify } from '../src/review/state.ts'
import { valueStatuses } from '../src/review/status.ts'
import { unusualSpans } from '../src/review/unusual.ts'
import { plausibility, verdict } from '../src/review/plausibility.ts'
import { DEMOS, footingDemo, frameDemo, questionDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
const change = (project, id, part) => ({ ...project, fields: project.fields.map((f) => (f.id === id ? { ...f, ...part } : f)) })
const box = { source: 'S', page: 1, rect: [0, 0, 10, 10], role: 'value' }

/** Nothing doubtful may stand among the routine checks. Works on any project, so that a private one can be tested with the same rule. */
function leaks(project) {
  const state = startReview(project)
  const items = reviewQueue(state), groups = reviewGroups(project, items)
  const inGroups = groups.flatMap((g) => g.items.map((i) => i.id))
  const shown = groups.filter((g) => !isRoutine(g.section)).flatMap((g) => g.items)
  const fields = new Set(shown.flatMap((i) => [...i.tasks.map((t) => t.fieldId), ...(i.about?.fieldIds ?? [])]))
  const bars = new Set(shown.flatMap((i) => i.about?.groupIds ?? []))
  const links = new Set(shown.flatMap((i) => [...i.links.map((l) => l.id), ...(i.about?.linkIds ?? [])]))
  const used = new Set(evaluate(project).estimate.members.flatMap((m) => m.groups).flatMap((g) => [...g.inputs, ...g.unresolved].map((i) => i.fieldId)))
  return {
    repeated: inGroups.filter((id, i) => inGroups.indexOf(id) !== i), lost: items.filter((i) => !inGroups.includes(i.id)).map((i) => i.id),
    doubtful: project.fields.filter((f) => (f.blocking || used.has(f.id)) && f.status !== 'verified' && (f.value === null || f.issue || f.failedChecks.length || f.gapFill) && !fields.has(f.id)).map((f) => f.id),
    missing: missingGroups(project).filter(({ memberId, group: g }) => !bars.has(g.groupId) && !g.unresolved.some((u) => u.fieldId && fields.has(u.fieldId)) && !project.links.some((l) => l.from === memberId && l.to === null && links.has(l.id))).map(({ group }) => group.groupId),
    estimated: evaluate(project).estimate.members.flatMap((m) => m.groups).filter((g) => supportOf(project, g) && !bars.has(g.groupId) && !g.inputs.some((i) => fields.has(i.fieldId))).map((g) => g.groupId),
    links: connectionReport(project).filter((c) => c.class === 'missing' && !links.has(c.link.id)).map((c) => c.link.id),
    items, groups,
  }
}

test('one reading is never called a conflict', () => {
  const one = { issue: 'conflicting-readings', readings: [{ value: 2400 }, { value: 2400 }], failedChecks: ['Plan dimension not matched'] }
  assert.equal(issueOf(one), 'dimension-not-matched')
  assert.equal(issueOf({ ...one, failedChecks: ['Weak print'] }), 'uncorroborated')
  assert.equal(issueOf({ ...one, readings: [{ value: 2400 }, { value: 2100 }] }), 'conflicting-readings')
  assert.equal(issueOf({ ...one, issue: 'missing' }), 'missing')
  // The same doubt under its right name is still asked.
  const p = change(footingDemo().project, 'type:A.width', { status: 'needs-review', issue: 'dimension-not-matched', failedChecks: ['Plan dimension not matched'] })
  assert.equal(reviewGroups(p, reviewQueue(startReview(p))).find((g) => g.items.some((i) => i.id === 'type:A.width')).section, 'conflicts')
})
test('every item stands in one group, and no doubt is filed as routine', () => {
  for (const [id, demo] of Object.entries(DEMOS)) {
    const l = leaks(demo.make().project)
    for (const k of ['repeated', 'lost', 'doubtful', 'missing', 'estimated', 'links']) assert.deepEqual(l[k], [], `${id}: ${k}`)
    assert.ok(l.groups.filter((g) => !isRoutine(g.section)).every((g) => g.items.every((i) => i.priority !== 'routine')), `${id}: a person is asked something that is labelled routine`)
    assert.ok(l.groups.filter((g) => isRoutine(g.section)).every((g) => g.items.every((i) => i.priority === 'routine' || i.kind === 'link-check') && g.items.every((i) => !i.hasDoubt)), `${id}: something in doubt is not asked`)
    const order = l.groups.map((g) => SECTIONS.indexOf(g.section))
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'what stops a calculation comes first')
  }
})
test('the default queue leaves out routine checks, and they stay reachable', () => {
  const state = startReview(questionDemo().project), items = reviewQueue(state)
  const shown = viewQueue(state.project, items, DEFAULT_VIEW), routine = viewQueue(state.project, items, { ...DEFAULT_VIEW, tab: 'routine' })
  assert.ok(routine.length > 0)
  assert.equal(shown.length + routine.length, items.length)
  assert.deepEqual(shown.map((i) => i.id).sort(), exceptionsOf(state.project, items).map((i) => i.id).sort())
  assert.ok(routine.every((i) => i.kind === 'link-check' || i.tasks.every((t) => !state.project.fields.find((f) => f.id === t.fieldId).issue)))
  const s = reviewSummary(state, items)
  assert.equal(s.exceptionItems + s.routineItems + s.aside, s.items)
  assert.equal(s.checkedKg, 0, 'nothing counts as checked before a person checked it')
})
test('a single reading that carries much steel is asked, unless a second place confirms it', () => {
  const { project } = footingDemo()
  const heavy = heavyReadings(project), on = steelOnValue(project), total = evaluate(project).estimate.total.knownKg
  assert.ok(heavy.has('type:A.width'))
  for (const id of heavy) assert.ok(on.get(id) >= HIGH_IMPACT * total)
  const confirmed = change(project, 'type:A.width', { agreesWith: 'Printed on the plan too' })
  assert.ok(!heavyReadings(confirmed).has('type:A.width'))
  assert.equal(valueStatuses(startReview(confirmed)).get('type:A.width'), 'corroborated')
})
test('the status of a value never says more than was done', () => {
  let s = startReview(questionDemo().project)
  const of = (id) => valueStatuses(s).get(id)
  assert.equal(of('type:B1.width'), 'automatic')
  assert.equal(of('type:B2.endZone'), 'estimated')
  assert.equal(of('type:B2/bottom.anchorage'), 'insufficient')
  assert.equal(of('type:B1.clearSpan'), 'review')
  s = verify(s, { fieldIds: ['type:B1.width'] }, { ...who, basis: 'drawing', note: 'seen' })
  assert.equal(of('type:B1.width'), 'human')
  s = commitCorrection(s, previewCorrection(s, { fieldId: 'type:B1.depth', value: '500' }), { ...who, reason: 'x', evidence: [box].map((b) => ({ ...b, source: 'SYN-B' })) })
  assert.equal(of('type:B1.depth'), 'review', 'a corrected value still waits for its check')
  assert.equal([...valueStatuses(s).values()].length, s.project.fields.length)
})
test('estimated steel is split into classes without counting any of it twice', () => {
  const base = questionDemo().project
  const total = evaluate(base).estimate.total.estimatedKg
  const rows = estimatesBySupport(base)
  near(rows.reduce((kg, r) => kg + r.kg, 0), total)
  assert.deepEqual(rows.map((r) => r.support), ['weak'])
  // Two assumptions in one bar group: it goes to the weaker class, once.
  const two = change(base, 'type:B2.firstStirrup', { gapFill: 'invented', gapSupport: 'tested', status: 'needs-review', issue: 'assumption', evidence: [], evidenceGap: 'x' })
  near(estimatesBySupport(two).reduce((kg, r) => kg + r.kg, 0), evaluate(two).estimate.total.estimatedKg)
  assert.deepEqual(estimatesBySupport(two).map((r) => r.support), ['weak'])
  // An assumption without a recorded class is not presented as tested.
  assert.deepEqual(estimatesBySupport(change(base, 'type:B2.endZone', { gapSupport: undefined })).map((r) => r.support), ['untestable'])
  // Missing steel is in no class.
  assert.ok(missingGroups(base).every(({ group }) => supportOf(base, group) === null))
})
test('a connection has one class, counted from the project', () => {
  const { project } = frameDemo()
  const by = Object.fromEntries(connectionRows(project).map((r) => [r.class, r.links.map((l) => l.id)]))
  assert.deepEqual(by.missing, ['B1/left'])
  assert.equal(Object.values(by).flat().length, project.links.length)
  const doubt = (part) => connectionReport(change(project, 'type:B1.clearSpan', part)).find((c) => c.link.id === 'B1/right').class
  assert.equal(doubt({}), 'known')
  assert.equal(doubt({ issue: 'support-geometry' }), 'inferred')
  assert.equal(doubt({ gapFill: 'x', issue: 'assumption' }), 'assumed')
  assert.equal(doubt({ issue: 'conflicting-readings', readings: [{ method: 'text', version: '1', raw: '1', value: 1 }, { method: 'text', version: '1', raw: '2', value: 2 }] }), 'conflicting')
  const s = verify(startReview(project), { linkIds: ['B1/right'] }, { ...who, basis: 'drawing', note: 'seen' })
  assert.equal(connectionReport(s.project).find((c) => c.link.id === 'B1/right').class, 'checked')
  const text = plausibility(startReview(project)).map((c) => JSON.stringify(c)).join(' ')
  assert.match(text, /1 (beam )?(end|support|connection)/, 'the number of open connections comes from this project')
})

/** Beams of one size. The bars of each are its count of 16 mm bars over its span. */
function beams(list) {
  const f = (owner, name, value) => ({ id: `${owner}.${name}`, owner, name, unit: name === 'count' ? 'nos' : 'mm', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw: String(value), value }], failedChecks: [], blocking: true, status: 'extracted' })
  const p = {
    version: 1, name: 'Invented beams', synthetic: true, sources: [{ id: 'S', sha256: 'x', fileName: 's.pdf', sheets: [{ page: 1, sheet: '1', revision: '0' }] }],
    types: list.map((_, i) => ({ id: `type:N${i}`, kind: 'beam' })), members: list.map((_, i) => ({ id: `N${i}`, kind: 'beam', typeId: `type:N${i}`, place: `${i}`, inScope: true, evidence: [box] })),
    groups: list.map((_, i) => ({ id: `type:N${i}/bars`, owner: `type:N${i}`, role: 'bars', evidence: [box], rule: countedBars([part('clearSpan'), part('anchorage', 2)]) })),
    fields: list.flatMap(([span, bars, hold], i) => [f(`type:N${i}`, 'width', 300), f(`type:N${i}`, 'depth', 500), f(`type:N${i}`, 'clearSpan', span), f(`type:N${i}/bars`, 'count', bars), f(`type:N${i}/bars`, 'diameter', 16), f(`type:N${i}/bars`, 'anchorage', hold)]), links: [],
  }
  assert.deepEqual(validateProject(p), [])
  return p
}
const like = [[5000, 4, 300], [5000, 4, 300], [5200, 4, 300], [4800, 4, 300], [5000, 4, 300]]
test('an unusual quantity is explained from the project, and stays flagged', () => {
  const [heavy] = unusualSpans(beams([...like, [5000, 12, 300]]))
  assert.equal(heavy.memberId, 'N5')
  near(heavy.times, 3, 0.05)
  assert.equal(heavy.explained, false)
  // A short beam whose bars run far into the supports: a reason is found, and the flag stays.
  const p = beams([...like, [1000, 4, 1000]])
  const [short] = unusualSpans(p)
  assert.equal(short.explained, true)
  assert.ok(short.facts.some((t) => t.startsWith('Short')))
  const item = reviewQueue(startReview(p)).find((i) => i.id === 'unusual:N5')
  assert.equal(reviewGroups(p, reviewQueue(startReview(p))).find((g) => g.items.includes(item) || g.id === item.id).section, 'anomalies')
  assert.match(item.reason, /not proof/)
  assert.equal(unusualSpans(beams(like.slice(0, 4))), null, 'too few beams to compare')
})

test('unchecked values need an explicit acceptance, which names every one of them', () => {
  const s = startReview(footingDemo().project)
  assert.throws(() => approve(s, ['A1'], who, '', true), /Not approved/, 'an open conflict cannot be accepted away')
  assert.ok(openExceptions(s.project, 'A1').length > 0)
  const settled = verify(s, { fieldIds: ['type:A.spacing'] }, { ...who, basis: 'drawing', note: 'seen' })
  assert.deepEqual(openExceptions(settled.project, 'A1'), [])
  assert.throws(() => approve(settled, ['A1'], who), /not verified/, 'without the acceptance nothing changes')
  const scope = uncheckedScope(settled.project, ['A1'])
  const a = approve(settled, ['A1', 'A2'], who, '', true)
  assert.deepEqual(a.approvals[0].unchecked.fieldIds, scope.fieldIds)
  assert.ok(scope.fieldIds.includes('type:A.width') && !scope.fieldIds.includes('type:A.spacing'))
  assert.match(a.revisions.at(-1).reason, /nobody compared/)
  assert.equal(valueStatuses(a).get('type:A.width'), 'accepted')
  assert.notEqual(a.project.fields.find((f) => f.id === 'type:A.width').status, 'verified')
  assert.ok(approvalBlockers(a.project, 'A1').length, 'the values stay listed as unchecked')
  assert.equal(restoreReview(JSON.parse(JSON.stringify(a)), who).approvals.length, 2, 'the approval survives a reload')
  // Unrelated change: kept. A change of a value it rests on: withdrawn. Undo gives no approval back.
  const other = commitCorrection(a, previewCorrection(a, { fieldId: 'A4.spacing', value: '100' }), { ...who, reason: 'x', assumption: 'y' })
  assert.equal(other.approvals.length, 2)
  const p = previewCorrection(a, { fieldId: 'type:A.width', value: '2100' })
  assert.deepEqual(p.withdraws.sort(), ['A1', 'A2'])
  const changed = commitCorrection(a, p, { ...who, reason: 'x', assumption: 'y' })
  assert.equal(changed.approvals.length, 0)
  assert.equal(undo(changed, changed.revision, { ...who, reason: 'back' }).approvals.length, 0)
})
test('the whole estimate is only approved when no exception is open', () => {
  let s = startReview(footingDemo().project)
  s = verify(s, { fieldIds: ['type:A.spacing'] }, { ...who, basis: 'drawing', note: 'seen' })
  s = approve(s, ['A1', 'A2', 'A3', 'A4'], who, '', true)
  assert.ok(finalBlockers(s).some((b) => /member list/.test(b.reason)))
  s = confirmMemberList(s, who, 'counted')
  assert.deepEqual(finalBlockers(s), [])
  assert.notEqual(verdict(s, reviewQueue(s)).text, verdict(startReview(footingDemo().project), reviewQueue(startReview(footingDemo().project))).text)
  // Missing steel can never be accepted.
  const q = startReview(questionDemo().project)
  assert.throws(() => approve(q, ['B2'], who, '', true), /Not approved/)
})
test('work that was set aside keeps its own place and keeps blocking', () => {
  const s = setAside(startReview(frameDemo().project), 'type:B2/bottom.anchorage', 'deferred', { ...who, reason: 'later' })
  assert.equal(reviewGroups(s.project, reviewQueue(s)).find((g) => g.items.some((i) => i.id === 'type:B2/bottom.anchorage')).section, 'aside')
  assert.ok(openExceptions(s.project, 'B2').length)
})

if (process.argv[2]) test('private project: no doubt is filed as routine, and nothing is lost', () => {
  const project = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const l = leaks(project)
  const s = reviewSummary(startReview(project), l.items)
  console.log('items', count(l.items), '| groups', count(l.groups), '| decisions that need a person', count(l.groups.filter((g) => !isRoutine(g.section) && g.section !== 'aside')))
  for (const k of SECTIONS) console.log('  ', k, 'groups', count(l.groups.filter((g) => g.section === k)), '| items', count(l.groups.filter((g) => g.section === k).flatMap((g) => g.items)))
  const shared = l.groups.filter((g) => g.items.length > 1)
  console.log('shared groups', count(shared), '| items in them', count(shared.flatMap((g) => g.items)), '| exceptions in shared groups', count(shared.filter((g) => g.section !== 'routine').flatMap((g) => g.items)))
  console.log('missing bar groups', count(missingGroups(project)), '| heavy readings', count([...heavyReadings(project)]))
  for (const r of estimatesBySupport(project)) console.log('   estimated,', r.support, count(Array(r.groups).fill(0)))
  for (const r of connectionRows(project)) console.log('   connections,', r.class, count(r.links), '| stop a quantity', count(Array(r.stops).fill(0)))
  const by = new Map(); for (const v of valueStatuses(startReview(project)).values()) by.set(v, [...(by.get(v) ?? []), v])
  for (const [k, v] of by) console.log('   values,', k, count(v))
  console.log('unusual beams', count(unusualSpans(project) ?? []), '| with a possible reason', count((unusualSpans(project) ?? []).filter((u) => u.explained)))
  for (const k of ['repeated', 'lost', 'doubtful', 'missing', 'estimated', 'links']) assert.equal(l[k].length, 0, k)
  near(estimatesBySupport(project).reduce((kg, r) => kg + r.kg, 0), evaluate(project).estimate.total.estimatedKg)
  assert.equal(l.groups.filter((g) => !isRoutine(g.section)).flatMap((g) => g.items).filter((i) => i.priority === 'routine').length, 0)
  assert.equal(s.checkedKg, 0)
})
