// The order of the risk queue and its words, unknown effects, what is settled or reopened, coverage, and that no open point gets lost (F003).
// node --experimental-strip-types scripts/test-priority.mjs [private project.json]. Invented values; a private file is only counted.
import { count } from './quiet.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { countedBars, part } from '../src/engine/recipes.ts'
import { validateProject } from '../src/model/project.ts'
import { blockerLines, coverage, COVERAGE_CLASSES, reconcile } from '../src/review/coverage.ts'
import { HIGH_IMPACT, isRoutine, lightReadings, reviewGroups, reviewSummary } from '../src/review/groups.ts'
import { compareGroups, compareItems, effectUnknown, GROUP_KEYS, stopsQuantity, whyHere } from '../src/review/priority.ts'
import { DEFAULT_VIEW, reviewQueue, viewQueue } from '../src/review/queue.ts'
import { chooseOption, confirmQuestion, parkQuestion, previewOption } from '../src/review/questions.ts'
import { decisions, dependency, moved, parked, seenNow } from '../src/review/resolved.ts'
import { approve, commitCorrection, confirmMemberList, evaluate, finalBlockers, openExceptions, previewCorrection, setAside, setLink, startReview, undo, verify } from '../src/review/state.ts'
import { DEMOS, footingDemo, frameDemo, questionDemo } from '../src/synthetic/demos.ts'

const who = { by: 'Test', at: '2026-01-01T00:00:00Z' }
const seen = { ...who, basis: 'drawing', note: 'seen' }
const near = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
const box = { source: 'S', page: 1, rect: [0, 0, 10, 10], role: 'value' }
const edit = (project, id, part) => ({ ...project, fields: project.fields.map((f) => (f.id === id ? { ...f, ...part } : f)) })
const listOf = (state) => { const items = reviewQueue(state); return { items, groups: reviewGroups(state.project, items) } }
const correct = (s, fieldId, value) => commitCorrection(s, previewCorrection(s, { fieldId, value }), { ...who, reason: 'read again', assumption: 'invented' })
const standing = (s, id) => decisions(s).find((d) => d.target === id || d.id === id)?.standing
const whole = (state) => { const { items, groups } = listOf(state); const r = reconcile(state, items, groups); assert.deepEqual([r.lost, r.repeated], [[], []]); const keys = r.entries.map((e) => `${e.set}|${e.id}`); assert.equal(new Set(keys).size, keys.length); return r }

/** Beams of one size: [clear span, number of bars, members]. Bars of 16 mm run 50 mm into each support. */
function beams(list) {
  const f = (owner, name, value) => ({ id: `${owner}.${name}`, owner, name, unit: name === 'count' ? 'nos' : 'mm', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw: String(value), value }], failedChecks: [], blocking: true, status: 'extracted' })
  const p = {
    version: 1, name: 'Invented beams', synthetic: true, sources: [{ id: 'S', sha256: 'x', fileName: 's.pdf', sheets: [{ page: 1, sheet: '1', revision: '0' }] }],
    types: list.map((_, i) => ({ id: `type:N${i}`, kind: 'beam' })), members: list.flatMap(([, , n = 1], i) => Array.from({ length: n }, (_, k) => ({ id: n > 1 ? `N${i}-${k + 1}` : `N${i}`, kind: 'beam', typeId: `type:N${i}`, place: `${i}/${k}`, inScope: true, evidence: [box] }))),
    groups: list.map((_, i) => ({ id: `type:N${i}/bars`, owner: `type:N${i}`, role: 'bars', evidence: [box], rule: countedBars([part('clearSpan'), part('anchorage', 2)]) })),
    fields: list.flatMap(([span, bars], i) => [f(`type:N${i}`, 'width', 300), f(`type:N${i}`, 'depth', 500), f(`type:N${i}`, 'clearSpan', span), f(`type:N${i}/bars`, 'count', bars), f(`type:N${i}/bars`, 'diameter', 16), f(`type:N${i}/bars`, 'anchorage', 50)]), links: [],
  }
  assert.deepEqual(validateProject(p), [])
  return p
}
const like = [[5000, 4], [5000, 4], [5200, 4], [4800, 4], [5000, 4]]

test('TST-301: a critical or unknown case stands before a large but weak anomaly', () => {
  let p = beams([...like, [5000, 40]])
  p = edit(p, 'type:N0/bars.count', { value: null, status: 'needs-review', issue: 'missing', readings: [{ method: 'vector', version: '1', raw: '?', value: null }] })
  p = { ...p, members: p.members.map((m) => (m.id === 'N2' ? { ...m, place: p.members[1].place } : m)) }
  const { items, groups } = listOf(startReview(p))
  const at = (test) => groups.findIndex((g) => g.items.some(test))
  const anomaly = at((i) => i.id === 'unusual:N5'), missing = at((i) => i.id === 'type:N0/bars.count')
  assert.equal(at((i) => i.priority === 'critical'), 0, 'the repeated member is first, although a missing value frees more bar groups')
  assert.ok(missing > 0 && missing < anomaly)
  assert.ok(groups[anomaly].steelKg > groups[missing].steelKg * 5, 'the anomaly is much heavier')
  assert.ok(effectUnknown(groups[missing].items[0]) && stopsQuantity(groups[missing].items[0]))
  // Another sort may not bury it either.
  for (const sort of ['difference', 'steel', 'members', 'effort']) assert.equal(viewQueue(p, items, { ...DEFAULT_VIEW, sort })[0].priority, 'critical', sort)
})
test('the words for the order come from the sort keys, on every example', () => {
  for (const [id, demo] of Object.entries(DEMOS)) {
    const { items, groups } = listOf(startReview(demo.make().project))
    assert.deepEqual(items.map((i) => i.id), [...items].reverse().sort(compareItems).map((i) => i.id), id)
    assert.deepEqual(groups.map((g) => g.id), [...groups].reverse().sort(compareGroups).map((g) => g.id), id)
    groups.forEach((g, n) => {
      const w = whyHere(groups, g.id), next = groups[n + 1]
      assert.ok(w.reasons.length >= 5 && w.action.length > 10)
      if (!next) return assert.equal(w.before, null)
      assert.equal(w.before.title, next.title)
      const k = GROUP_KEYS.find((x) => x.name === w.before.key)
      if (!k) return
      assert.ok(k.value(g) < k.value(next), `${id}: ${g.title} is said to stand first because of the ${k.name}`)
      assert.ok(GROUP_KEYS.slice(0, GROUP_KEYS.indexOf(k)).every((x) => x.value(g) === x.value(next)), 'the first key that differs decides')
    })
  }
  const q = listOf(startReview(questionDemo().project)).groups
  assert.match(whyHere(q, 'question:lap').reasons.join(' '), /differ by up to 35\.84 kg/)
  assert.match(whyHere(q, 'link:B1/left').reasons.join(' '), /unknown, which is never treated as none/)
})
test('an unknown effect is counted, can be filtered, and never sorts as zero', () => {
  const s = startReview(questionDemo().project), { items } = listOf(s)
  const unknown = viewQueue(s.project, items, { ...DEFAULT_VIEW, unknown: true })
  assert.deepEqual(unknown.map((i) => i.id).sort(), ['link:B1/left', 'members', 'question:anchorage', 'question:zone'])
  assert.equal(reviewSummary(s, items).unknownEffect, 4)
  const byDifference = viewQueue(s.project, items, { ...DEFAULT_VIEW, sort: 'difference' })
  assert.ok(byDifference.slice(0, 4).every(effectUnknown))
  assert.equal(byDifference[4].id, 'question:lap')
  // A view saved before this filter existed has no such field.
  const { unknown: _new, ...old } = DEFAULT_VIEW
  assert.equal(viewQueue(s.project, items, old).length, viewQueue(s.project, items, DEFAULT_VIEW).length)
})
test('TST-302: 16 or 20 mm on 500 m of bar is 444.44 kg apart, counted once', () => {
  // Ten beams, ten bars each, 4.9 m + 2 x 50 mm = 5 m. (400 - 256) / 162 x 500 = 444.444
  const p = edit(beams([[4900, 10, 10]]), 'type:N0/bars.diameter', { status: 'needs-review', issue: 'conflicting-readings', failedChecks: ['Two sizes'], readings: [16, 20].map((value) => ({ method: 'vector', version: '1', raw: String(value), value })) })
  const s = startReview(p), i = listOf(s).items.find((x) => x.id === 'type:N0/bars.diameter')
  near(i.differenceKg, 444.4444)
  near(i.steelCoveredKg, 790.1235)
  assert.equal(i.memberIds.length, 10)
  assert.equal(s.project.fields.find((f) => f.id === i.id).value, 16, 'nothing was changed')
})
test('TST-303: twelve share a value, two keep their own', () => {
  const { project: d } = footingDemo()
  const own = d.fields.find((f) => f.id === 'A4.spacing')
  const p = { ...d, members: [...d.members, ...Array.from({ length: 8 }, (_, k) => ({ ...d.members[0], id: `A${k + 5}`, place: `${k + 5}/A` }))], fields: [...d.fields, { ...own, id: 'A12.spacing', owner: 'A12' }] }
  const s = startReview(p), { items, groups } = listOf(s)
  const g = groups.find((x) => x.items.some((i) => i.id === 'type:A.spacing'))
  const dep = dependency(p, g.items)
  assert.equal(dep.memberIds.length, 10)
  assert.deepEqual(dep.own.sort(), ['A12', 'A4'])
  assert.match(dep.on, /^One shared value: Bar spacing, footing type A$/)
  near(items.find((i) => i.id === 'type:A.spacing').differenceKg, 10 * 60.8 / 3)
})
test('like wording or equal values never merge two decisions; one recorded cause does', () => {
  const doubt = { status: 'needs-review', issue: 'uncorroborated', failedChecks: ['Weak print'] }
  const p = edit(edit(beams([[5000, 4], [5000, 4]]), 'type:N0.clearSpan', doubt), 'type:N1.clearSpan', doubt)
  const places = (project) => listOf(startReview(project)).groups.filter((g) => g.items.some((i) => i.kind === 'question' || i.kind === 'task'))
  assert.equal(places(p).length, 2)
  assert.equal(places(edit(p, 'type:N0.depth', doubt)).length, 2, 'two values of one member with the same failed comparison are one decision')
  const { project } = questionDemo()
  const same = { ...project, questions: project.questions.map((q) => ({ ...q, title: 'Same title' })) }
  assert.equal(places(same).length, 4)
  const rooted = { ...project, questions: project.questions.map((q) => (['question:zone', 'question:span'].includes(q.id) ? { ...q, root: 'The missing detail sheet' } : q)) }
  const g = places(rooted).find((x) => x.items.length === 2)
  assert.equal(dependency(rooted, g.items).on, 'One unknown: The missing detail sheet')
  assert.deepEqual(dependency(rooted, g.items).memberIds.sort(), ['B1', 'B2'])
  whole(startReview(rooted))
})
test('TST-304: a correction refreshes the effect of a conflict, its rank and the checks', () => {
  let s = startReview(footingDemo().project)
  const of = () => listOf(s).items.find((i) => i.id === 'type:A.spacing')
  near(of().differenceKg, 60.8)
  // Width 2130, clear 2030: 15 or 22 bars of 1.9 m one way; 14 or 20 bars of 2.03 m the other way. (7 x 1.9 + 6 x 2.03) x 144/162 x 3
  s = correct(s, 'type:A.width', '2130')
  near(of().differenceKg, 67.9467)
  assert.equal(listOf(s).items.find((i) => i.id === 'type:A.width').kind, 'recheck')
  s = correct(s, 'type:A.spacing', '100')
  assert.equal(of().kind, 'recheck')
  assert.equal(listOf(s).groups.find((g) => g.items.some((i) => i.id === 'type:A.spacing')).section, 'impact')
  whole(s)
})
test('TST-305: without an alternative the effect is unknown, and no value is proposed', () => {
  const { groups } = listOf(startReview(frameDemo().project))
  const g = groups.find((x) => x.items[0].id === 'type:B2/bottom.anchorage')
  assert.equal(g.items[0].differenceKg, null)
  assert.deepEqual(g.items[0].tasks[0].alternatives, [])
  assert.match(whyHere(groups, g.id).action, /ask for the missing detail/)
})
test('a reading in doubt is asked whatever its weight; a light one without a doubt stays listed', () => {
  const p = beams([...like, [500, 1]]), s = startReview(p), { items } = listOf(s)
  const light = lightReadings(p, items), total = evaluate(p).estimate.total.knownKg
  const small = light.filter((r) => r.fieldId.startsWith('type:N5'))
  assert.equal(small.length, 6)
  assert.ok(small.filter((r) => r.kg !== null).every((r) => r.kg > 0 && r.kg < HIGH_IMPACT * total))
  // Width and depth are not used by the bars, so the steel they decide is unknown, and that comes first.
  assert.deepEqual(light.map((r) => r.kg === null), [...light.map((r) => r.kg === null)].sort((a, b) => b - a))
  const numbers = light.flatMap((r) => (r.kg === null ? [] : [r.kg]))
  assert.deepEqual(numbers, [...numbers].sort((a, b) => b - a))
  const doubts = [
    { status: 'needs-review' }, { status: 'disputed' }, { status: 'needs-review', issue: 'uncorroborated' }, { status: 'needs-review', failedChecks: ['Weak print'] },
    { status: 'needs-review', issue: 'assumption', gapFill: 'invented', evidence: [], evidenceGap: 'not printed' },
  ]
  for (const { fieldId } of small) for (const d of doubts) {
    const q = edit(p, fieldId, d)
    assert.deepEqual(validateProject(q), [])
    const state = startReview(q)
    const g = listOf(state).groups.find((x) => x.items.some((i) => i.tasks.some((t) => t.fieldId === fieldId)))
    assert.ok(g && !isRoutine(g.section), `${fieldId} ${JSON.stringify(d)}`)
    assert.ok(viewQueue(q, listOf(state).items, DEFAULT_VIEW).some((i) => i.tasks.some((t) => t.fieldId === fieldId)))
    whole(state)
  }
})
test('a gap that nothing else would lead to gets its own place', () => {
  // A person checked a bar size that the calculator refuses: the value is settled, the steel is still missing.
  const p = edit(beams(like), 'type:N0/bars.diameter', { value: 160, status: 'verified', check: seen })
  const s = startReview(p), { items, groups } = listOf(s)
  const gap = items.find((i) => i.id.startsWith('finding:no-quantity'))
  assert.deepEqual(gap.memberIds, ['N0'])
  assert.equal(groups[0].items[0], gap)
  assert.equal(groups[0].section, 'blockers')
  whole(s)
  // A member without any bar group adds no steel, and that must be seen.
  const bare = { ...p, groups: p.groups.filter((g) => g.owner !== 'type:N1'), fields: p.fields.filter((f) => f.owner !== 'type:N1/bars') }
  assert.ok(listOf(startReview(bare)).items.some((i) => i.stopsQuantity && i.memberIds.includes('N1') && /No bar group is recorded/.test(i.reason)))
})
test('all routine: nothing is asked, nothing is called checked, and approval is still blocked', () => {
  const p = beams(like)
  let s = startReview({ ...p, fields: p.fields.map((f) => ({ ...f, agreesWith: 'Printed on the plan too' })) })
  s = confirmMemberList(s, who, 'counted')
  const { items, groups } = listOf(s)
  assert.ok(groups.length > 0 && groups.every((g) => g.section === 'routine'))
  assert.deepEqual(viewQueue(s.project, items, DEFAULT_VIEW), [])
  assert.equal(coverage(s).checked.groups, 0)
  assert.deepEqual(blockerLines(finalBlockers(s)), ['5 members have no approved quantity'])
  // The same readings without a second source decide a lot of steel each. No doubt is recorded, so they are listed first
  // among the optional checks: not asked, not called checked, and still needed for approval.
  const single = confirmMemberList(startReview(p), who, 'counted'), listed = listOf(single)
  const optional = listed.groups.filter((g) => g.section === 'optional')
  assert.ok(optional.length > 0)
  assert.equal(listed.groups.some((g) => g.section === 'impact'), false)
  const ids = optional.flatMap((g) => g.items.map((i) => i.id))
  assert.ok(viewQueue(p, listed.items, { ...DEFAULT_VIEW, tab: 'routine' }).filter((i) => ids.includes(i.id)).length === ids.length)
  assert.equal(coverage(single).checked.groups, 0)
  assert.throws(() => approve(single, ['N0'], who), /Not approved/)
  whole(single)
})
test('a heavy reading is asked when its member has another open concern', () => {
  const p = beams([...like, [5000, 12]]), s = startReview(p), { items, groups } = listOf(s)
  assert.ok(items.some((i) => i.id === 'unusual:N5'), 'the odd beam is flagged')
  const of = (member) => groups.find((g) => g.items.some((i) => i.kind === 'check' && i.memberIds.includes(member)))
  assert.equal(of('N5').section, 'impact')
  assert.ok(viewQueue(p, items, DEFAULT_VIEW).some((i) => i.kind === 'check' && i.memberIds.includes('N5')))
  assert.equal(of('N0').section, 'optional')
  whole(s)
})
test('an unassessed value is asked and stays apart from routine', () => {
  const { items, groups } = listOf(startReview(edit(footingDemo().project, 'type:A.cover', { status: 'needs-review' })))
  const i = items.find((x) => x.id === 'type:A.cover')
  assert.equal(i.priority, 'unassessed')
  const g = groups.find((x) => x.items.includes(i))
  assert.equal(g.section, 'conflicts')
  assert.match(whyHere(groups, g.id).reasons.join(' '), /without a recorded cause/)
})

test('coverage counts a bar group only when a person checked all of it', () => {
  let s = startReview(footingDemo().project)
  const sums = () => { const c = coverage(s); assert.equal(COVERAGE_CLASSES.reduce((n, k) => n + c[k].groups, 0), c.groups); near(COVERAGE_CLASSES.reduce((n, k) => n + c[k].kg, 0), c.calculatedKg); return c }
  assert.deepEqual([sums().groups, sums().checked.groups], [8, 0], 'four footings, bars both ways')
  listOf(s)
  assert.equal(coverage(s).checked.groups, 0, 'looking changes nothing')
  // Everything except the shared spacing: only A4, which has its own, is complete.
  s = verify(s, { fieldIds: s.project.fields.map((f) => f.id).filter((id) => id !== 'type:A.spacing') }, seen)
  assert.equal(sums().checked.groups, 2)
  near(coverage(s).checked.kg, 57.4222)
  const all = verify(s, { fieldIds: ['type:A.spacing'] }, seen)
  assert.equal(coverage(all).checked.groups, 8)
  near(coverage(all).checked.kg, 199.2889)
  near(reviewSummary(all, reviewQueue(all)).checkedKg, 199.2889)
  // An accepted assumption is not a comparison with the drawing.
  const assumed = coverage(verify(s, { fieldIds: ['type:A.spacing'] }, { ...seen, basis: 'assumption', note: 'as the schedule' }))
  assert.deepEqual([assumed.checked.groups, assumed.assumed.groups], [2, 6])
})
test('steel accepted without a check, bars counted elsewhere and unknown steel keep their own class', () => {
  let s = verify(startReview(footingDemo().project), { fieldIds: ['type:A.spacing'] }, seen)
  s = approve(s, ['A1'], who, '', true)
  assert.deepEqual([coverage(s).accepted.groups, coverage(s).checked.groups, coverage(s).unchecked.groups], [2, 0, 6])
  near(coverage(s).accepted.kg, 47.2889)
  const f = startReview(frameDemo().project), all = evaluate(f.project).estimate.members.flatMap((m) => m.groups)
  assert.equal(coverage(f).groups, all.filter((g) => !g.countedIn).length)
  assert.equal(coverage(f).unknown.groups, 1)
  // B1 with every value checked still waits for its connections.
  const values = [...new Set(evaluate(f.project).estimate.members.find((m) => m.memberId === 'B1').groups.flatMap((g) => g.inputs.map((i) => i.fieldId)))]
  const v = verify(f, { fieldIds: values }, seen)
  assert.equal(coverage(v).checked.groups, 0)
  const linked = verify(setLink(v, 'B1/left', 'C2', { ...who, reason: 'plan' }), { linkIds: ['B1/left', 'B1/right', 'B1/next'] }, seen)
  assert.ok(coverage(linked).checked.groups > 0)
})

test('what is settled names who and when, and shows when it was opened again', () => {
  let s = verify(startReview(footingDemo().project), { fieldIds: ['type:A.spacing', 'type:A.width'] }, seen)
  assert.equal(decisions(s).length, 1, 'one step is one decision')
  assert.deepEqual([decisions(s)[0].by, decisions(s)[0].at, decisions(s)[0].revision, decisions(s)[0].standing], ['Test', who.at, 1, 'settled'])
  s = correct(s, 'type:A.width', '2100')
  const [open, still] = decisions(s)
  assert.equal(open.standing, 'reopened')
  assert.match(open.why, /change 2, a correction/)
  assert.equal(still.standing, 'settled')
  s = verify(s, { fieldIds: ['type:A.width'] }, seen)
  assert.ok(decisions(s).every((d) => d.standing === 'settled'))
  assert.equal(decisions(s).length, 2)
  s = undo(s, 3, { ...who, reason: 'too quick' })
  assert.match(decisions(s)[0].why, /change 4, an undo/)
  // Corrected and never checked: decided, and still waiting.
  assert.equal(standing(correct(startReview(footingDemo().project), 'type:A.width', '2100'), 'type:A.width'), 'waiting')
})
test('TST-306: an answered question, an approval and the member list show when their basis changed', () => {
  let s = startReview(questionDemo().project)
  s = confirmQuestion(s, 'question:span', { ...who, role: 'estimator', basis: 'drawing', note: 'measured on the elevation' })
  assert.equal(decisions(s).length, 1, 'the value inside the question is not listed again')
  const later = correct(s, 'type:B1.clearSpan', '4130')
  const d = decisions(later).find((x) => x.target === 'question:span')
  assert.equal(d.standing, 'changed')
  assert.equal(d.note, 'measured on the elevation', 'the reason that was given stays')
  assert.ok(listOf(later).items.some((i) => i.id === 'type:B1.clearSpan' && i.kind === 'recheck'), 'and a new check is asked')
  assert.equal(standing(verify(later, { fieldIds: ['type:B1.clearSpan'] }, seen), 'question:span'), 'settled')
  assert.equal(standing(parkQuestion(s, 'question:span', 'NEEDS_REVIEW', { ...who, reason: 'look again' }), 'question:span'), 'reopened')
  const undone = undo(s, 1, { ...who, reason: 'back' })
  assert.deepEqual(decisions(undone).map((x) => [x.target, x.standing]), [['question:span', 'reopened']])
  const chosen = chooseOption(s, previewOption(s, 'question:lap', 'option-1'), { ...who, role: 'estimator', basis: 'assumption', note: 'x' })
  assert.equal(standing(chosen, 'question:lap'), 'waiting')
  assert.equal(decisions(chosen).length, 2)

  let a = verify(startReview(footingDemo().project), { fieldIds: ['type:A.spacing'] }, seen)
  a = confirmMemberList(approve(a, ['A1', 'A4'], who, '', true), who, 'counted')
  assert.match(decisions(a).find((x) => x.id === 'approve:2:').outcome, /accepted without a check/)
  a = correct(a, 'A4.spacing', '100')
  const approvals = decisions(a).filter((x) => x.id.startsWith('approve'))
  assert.deepEqual(approvals.map((x) => [x.title, x.standing]), [['Quantity of A4', 'reopened'], ['Quantity of A1', 'settled']])
  assert.equal(standing(a, 'members'), 'settled')
  assert.equal(standing({ ...a, memberList: null }, 'members'), 'reopened')
})
test('set aside is visible, says by whom, and still blocks', () => {
  const s = setAside(startReview(frameDemo().project), 'type:B2/bottom.anchorage', 'deferred', { ...who, reason: 'waiting for detail 5' })
  const i = listOf(s).items.find((x) => x.status === 'deferred')
  assert.deepEqual(parked(s, i), { since: { by: 'Test', at: who.at, reason: 'waiting for detail 5' }, blocks: ['B2'] })
  assert.ok(openExceptions(s.project, 'B2').length)
  assert.ok(whole(s).entries.some((e) => e.id === 'type:B2/bottom.anchorage' && e.place === 'aside'))
  const q = parkQuestion(startReview(questionDemo().project), 'question:lap', 'ENGINEER_CLARIFICATION', { ...who, reason: 'which lap?' })
  assert.deepEqual(parked(q, listOf(q).items.find((x) => x.id === 'question:lap')).blocks.sort(), ['C1', 'C2', 'C3'])
})
test('an item that left the list says where it went', () => {
  const s = startReview(frameDemo().project), before = seenNow(s.project, listOf(s).items)
  const now = (state) => moved(state, listOf(state).items, before).map((m) => [m.title.split(',')[0], m.to])
  assert.deepEqual(now(s), [])
  assert.deepEqual(now(setAside(s, 'type:B2/bottom.anchorage', 'deferred', { ...who, reason: 'later' })), [['Anchorage beyond the support face', 'aside']])
  assert.ok(now(confirmMemberList(s, who, 'counted')).some(([t, to]) => t === 'Member list' && to === 'settled'))
  const fixed = correct(s, 'type:B2/bottom.anchorage', '300')
  assert.deepEqual(now(fixed)[0], ['Anchorage beyond the support face', 'impact'])
  assert.deepEqual(now(verify(fixed, { fieldIds: ['type:B2/bottom.anchorage'] }, seen))[0], ['Anchorage beyond the support face', 'settled'])
  assert.deepEqual(now(setLink(s, 'B1/left', 'C2', { ...who, reason: 'plan' }))[0], ['Support at the left end of B1', 'gone'])
})
test('every open point has exactly one place, before and after decisions', () => {
  for (const demo of Object.values(DEMOS)) {
    const s = startReview(demo.make().project), r = whole(s)
    assert.equal(r.entries.filter((e) => e.set === 'Values').length, s.project.fields.length)
    assert.equal(r.entries.filter((e) => e.set === 'Connections').length, s.project.links.length)
    assert.ok(r.entries.every((e) => e.reason.trim()))
  }
  let s = startReview(questionDemo().project)
  s = chooseOption(s, previewOption(s, 'question:lap', 'option-1'), { ...who, role: 'estimator', basis: 'assumption', note: 'x' })
  assert.ok(whole(s).entries.some((e) => e.id === 'question:lap' && e.place === 'settled'))
  s = confirmQuestion(s, 'question:zone', { ...who, role: 'estimator', basis: 'assumption', note: 'same size' })
  whole(s)
  // A queue that dropped or doubled an item is found out.
  const { items, groups } = listOf(s)
  const gone = items.find((i) => i.id === 'question:anchorage')
  assert.ok(reconcile(s, items.filter((i) => i !== gone), groups.filter((g) => !g.items.includes(gone))).lost.includes('question:anchorage'))
  assert.ok(reconcile(s, items, [...groups, groups[0]]).repeated.length > 0)
})

if (process.argv[2]) test('private project: every point has one place, and the order explains itself', () => {
  const state = startReview(JSON.parse(readFileSync(process.argv[2], 'utf8')))
  const { items, groups } = listOf(state)
  const r = reconcile(state, items, groups)
  for (const p of new Set(r.entries.map((e) => e.place))) console.log('  ', p, ...['Values', 'Connections', 'Questions', 'Bar groups missing or estimated'].flatMap((s) => ['|', s, count(r.entries.filter((e) => e.place === p && e.set === s))]))
  console.log('lost', count(r.lost), '| repeated', count(r.repeated), '| own gaps', count(items.filter((i) => i.id.startsWith('finding:no-quantity'))))
  console.log('decisions with an unknown effect', count(groups.filter((g) => !['routine', 'aside'].includes(g.section) && g.items.some(effectUnknown))), '| light readings', count(lightReadings(state.project, items)))
  assert.equal(r.lost.length, 0, 'lost')
  assert.equal(r.repeated.length, 0, 'repeated')
  assert.equal(coverage(state).checked.groups, 0)
  assert.ok(groups.every((g, n) => n === 0 || compareGroups(groups[n - 1], g) < 0))
})
