// Measuring rules, references and the nominal mass table. Usage: node --experimental-strip-types scripts/test-rules.mjs
// Expected bend lengths come from tests/derive_bends.py, which walks the bar and shares no formula with the engine.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { calculate } from '../src/engine/calculate.ts'
import { measure, measuredLengthMm } from '../src/engine/measurement.ts'
import { closedTies, crossLinks, footingBars, part } from '../src/engine/recipes.ts'
import { REFERENCES, RULES, isProvisional, ruleById } from '../src/engine/rules.ts'
import { nominalMassTable, plausibleMass } from '../src/engine/steel.ts'
import { validateProject } from '../src/model/project.ts'
import * as R from '../src/review/state.ts'
import { verdict } from '../src/review/plausibility.ts'
import { footingExample, frameExample } from '../src/synthetic/projects.ts'

const CHECKLIST = new URL('../../data/s1/reference_checklist.md', import.meta.url)
const near = (actual, expected, tolerance = 0.01) => assert.ok(actual !== null && Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`)
const field = (p, id) => p.fields.find((f) => f.id === id)
const add = (p, owner, values) => { for (const [name, value] of Object.entries(values)) p.fields.push({ ...p.fields[0], id: `${owner}.${name}`, owner, name, value, unit: 'mm' }) }
const groupOf = (p, member, end) => calculate(p).members.find((m) => m.memberId === member).groups.find((g) => g.groupId.endsWith(end))
const real = (table) => { const p = footingExample(); p.synthetic = false; p.massTable = table; return p }
const verified = (p) => { const s = R.startReview(p); return R.verify(s, { fieldIds: p.fields.map((f) => f.id) }, { by: 'Tester', at: '2026-12-26T16:00:00+05:30', basis: 'drawing', note: '' }).project }
const zones = [{ length: [part('height')], spacing: 'endSpacing' }]

/** The synthetic column with its ties and links measured along the bar. */
function columnAlongBar(values) {
  const p = frameExample()
  p.groups.find((g) => g.id === 'type:C/ties').rule = closedTies(zones, { hooks: 'along-bar' })
  p.groups.find((g) => g.id === 'type:C/links').rule = crossLinks('width', zones, 'links', [135, 90])
  add(p, 'type:C', values)
  return p
}
function footingWithLegs(values) {
  const p = footingExample()
  for (const g of p.groups) g.rule = footingBars(g.id.endsWith('along-length') ? 'length' : 'width', 'right-angle')
  add(p, 'type:A', values)
  return p
}

test('nominal mass table agrees with diameter × density for every size', () => {
  const table = nominalMassTable()
  assert.equal(Object.keys(table.kgPerM).length, 13)
  for (const [d, m] of Object.entries(table.kgPerM)) {
    assert.ok(plausibleMass(Number(d), m), d)
    assert.ok(Math.abs(m / ((Math.PI / 4) * d * d * 0.00785) - 1) < 0.006, `${d} mm differs by more than rounding`)
  }
  assert.equal(table.checkedBy, null)
  table.kgPerM[12] = 9 // a caller cannot change the shared table
  assert.equal(nominalMassTable().kgPerM[12], 0.888)
})

test('real projects: table mass, never the approximation; unchecked table blocks approval', () => {
  const p = verified(real(nominalMassTable()))
  assert.deepEqual(validateProject(p), [])
  near(calculate(p).members[0].knownKg, 2 * 14 * 1.9 * 0.888, 1e-9)
  assert.deepEqual(R.approvalBlockers(p, 'A1').map((b) => b.fieldId), [null])
  assert.match(R.approvalBlockers(p, 'A1')[0].reason, /mass per metre/)
  assert.deepEqual(R.approvalBlockers({ ...p, massTable: nominalMassTable('Tester') }, 'A1'), [])
  const odd = real(nominalMassTable()); field(odd, 'type:A.diameter').value = 14 // not a size in the table
  assert.equal(calculate(odd).members[0].groups[0].kg, null)
})

test('regression: a mass table without a named checker is never treated as checked', () => {
  for (const checkedBy of [undefined, '', '  ']) {
    const p = real({ ...nominalMassTable(), checkedBy })
    assert.equal(calculate(p).massBasis.verified, false)
    assert.match(validateProject(p).join(), /name who checked/)
  }
})

test('regression: a misread mass such as 8.88 for 12 mm is refused', () => {
  const p = real({ source: 'x', checkedBy: 'Tester', kgPerM: { 12: 8.88 } })
  assert.match(validateProject(p).join(), /8.88 kg\/m is not possible/)
  assert.equal(calculate(p).members[0].groups[0].kg, null)
})

test('regression: a hook or leg cannot hide a side that does not exist', () => {
  const tie = frameExample(); field(tie, 'type:C.cover').value = 160 // width 300
  assert.equal(groupOf(tie, 'C1', '/ties').kg, null)
  assert.match(groupOf(tie, 'C1', '/ties').unresolved[0].reason, /cover is larger/)
  const bar = footingWithLegs({ endLeg: 300, bendRadius: 24 }); field(bar, 'type:A.length').value = 80
  assert.equal(groupOf(bar, 'A1', '/along-length').kg, null)
})

test('ties, links and bent bars match the walked bar', () => {
  const p = columnAlongBar({ hookTail: 80, bendRadius: 16 })
  assert.deepEqual(validateProject(p), [])
  near(groupOf(p, 'C1', '/ties').cutLengthMm, 1436.496)
  near(groupOf(p, 'C1', '/links').cutLengthMm, 410.54)
  const ring = frameExample()
  ring.groups.find((g) => g.id === 'type:C/ties').rule = closedTies(zones, { size: 'ring', hooks: 'along-bar' })
  add(ring, 'type:C', { ringWidth: 250, ringDepth: 400, hookTail: 65, bendRadius: 32 })
  near(groupOf(ring, 'C1', '/ties').cutLengthMm, 1449.292)
  near(groupOf(footingWithLegs({ endLeg: 300, bendRadius: 24 }), 'A1', '/along-length').cutLengthMm, 2450.248)
})

test('IS 2502 allowances are reproduced to half a bar diameter', () => {
  // Inside sizes 2d smaller than outside sizes, so 2(A+E) + 24d is the outside perimeter + 16d.
  const d = 8, cut = groupOf(columnAlongBar({ hookTail: 8 * d, bendRadius: 2 * d }), 'C1', '/ties').cutLengthMm
  near(cut, 2 * (220 + 420) + 16 * d, d / 2)
  assert.ok(Math.abs(cut - (2 * (220 + 420) + 24 * d)) > 7 * d) // using outside sizes in that formula is wrong by 8d
})

test('bend radius and hook tail have no default', () => {
  const g = groupOf(columnAlongBar({}), 'C1', '/ties')
  assert.equal(g.kg, null)
  assert.deepEqual(g.unresolved.map((u) => u.input).sort(), ['bendRadius', 'hookTail'])
  const p = columnAlongBar({ hookTail: 80, bendRadius: 16 }) // present but unchecked: blocks approval by name
  const names = R.approvalBlockers(p, 'C1').map((b) => b.fieldId)
  for (const id of ['type:C.hookTail', 'type:C.bendRadius']) assert.ok(names.includes(id))
})

test('swapping footing directions follows the bars, not the drawing order', () => {
  const p = footingExample(); field(p, 'type:A.length').value = 3000 // width 2000
  const along = groupOf(p, 'A1', '/along-length'), across = groupOf(p, 'A1', '/along-width')
  assert.deepEqual([along.count, along.cutLengthMm], [14, 2900]) // spread over 2000 - 100 - 12
  assert.deepEqual([across.count, across.cutLengthMm], [21, 1900]) // spread over 3000 - 100 - 12 = 2888
})

test('every result names its rules, and every rule and reference is real', () => {
  const ids = (list) => list.map((x) => x.id)
  assert.equal(new Set(ids(RULES)).size, RULES.length)
  assert.equal(new Set(ids(REFERENCES)).size, REFERENCES.length)
  for (const r of RULES) for (const id of r.references) assert.ok(ids(REFERENCES).includes(id), `${r.id} cites ${id}`)
  // change only when a person says they compared the page; a rule stays provisional until every page it cites is checked
  assert.deepEqual(REFERENCES.filter((r) => r.checkedBy).map((r) => r.id), ['REF-01', 'REF-06', 'REF-09'])
  for (const id of ['RUL-09', 'RUL-13', 'RUL-14']) assert.equal(isProvisional(ruleById.get(id)), true, id)
  for (const m of [...calculate(frameExample()).members, ...calculate(footingExample()).members]) for (const g of m.groups) {
    assert.ok(g.ruleIds.length && g.ruleIds.every((id) => ruleById.has(id)), g.groupId)
  }
  assert.ok(groupOf(frameExample(), 'C1', '/ties').ruleIds.includes('RUL-06'))
  assert.ok(groupOf(columnAlongBar({ hookTail: 80, bendRadius: 16 }), 'C1', '/ties').ruleIds.includes('RUL-13'))
  const bad = footingExample(); bad.groups[0].rule.ruleIds = ['RUL-99']
  assert.match(validateProject(bad).join(), /invalid calculation rule/)
})

test('the rules document lists every rule and reference', () => {
  const rules = readFileSync(new URL('../../docs/ENGINEERING_RULES.md', import.meta.url), 'utf8')
  const register = readFileSync(new URL('../../docs/ENGINEERING_REFERENCE_REGISTER.md', import.meta.url), 'utf8')
  for (const { id } of RULES) assert.ok(rules.includes(`| ${id} |`), id)
  for (const { id } of REFERENCES) assert.ok(register.includes(`| ${id} |`), id)
})

test('measured length: nearest 5 mm, exact half up', () => {
  for (const [raw, measured] of [[1900, 1900], [1897.4999, 1895], [1897.5, 1900], [1902.4999, 1900], [1902.5, 1905], [1436.496, 1435], [0.1 * 3 * 1000 + 2.2, 300]]) assert.equal(measuredLengthMm(raw), measured, String(raw))
})

/** One group of `count` bars, each `cut` mm long, priced at `kgPerM`, in an estimate of its own. */
const estimateOf = (...groups) => ({ total: { complete: true }, members: groups.map(([kind, diameterMm, count, cut, kgPerM]) => ({ kind, groups: [{ diameterMm, count, cutLengthMm: cut, kgPerM, totalLengthM: (count * cut) / 1000, kg: ((count * cut) / 1000) * kgPerM }] })) })

test('category mass: nearest 1 kg per category, not only on the grand total', () => {
  const two = estimateOf(['footing', 12, 1, 1400, 1], ['footing', 16, 1, 1400, 1]) // 1.4 kg each
  const r = measure(two)
  assert.deepEqual(r.rows.map((x) => x.reportKg), [1, 1])
  assert.equal(r.reportKg, 2) // rounding only the grand total of 2.8 would give 3
  assert.equal(measure(estimateOf(['footing', 12, 1, 2500, 1])).reportKg, 3) // exact half goes up
  assert.equal(measure(estimateOf(['footing', 12, 1, 2495, 1])).reportKg, 2)
  const kinds = estimateOf(['footing', 12, 1, 1400, 1], ['beam', 12, 1, 1400, 1])
  assert.equal(measure(kinds).reportKg, 2) // default: footing and beam are two categories of 1.4 kg
  assert.equal(measure(kinds, 'diameter').reportKg, 3) // one category of 2.8 kg: the choice matters
})

test('the measurement view keeps raw values and does not change the estimate', () => {
  const p = footingExample(); field(p, 'type:A.width').value = 2001 // cutting length 1901
  const e = calculate(p), before = JSON.stringify(e)
  const r = measure(e)
  assert.equal(JSON.stringify(e), before)
  near(r.rawKg, e.total.knownKg, 1e-9)
  assert.ok(r.measuredKg < r.rawKg) // 1901 is measured as 1900
  assert.equal(r.reportKg, r.rows.reduce((t, x) => t + x.reportKg, 0))
  assert.equal(r.provisional, true)
})

test('chairs and separators: never silently zero in a real project', () => {
  const p = verified(real(nominalMassTable('Tester')))
  const open = calculate(p)
  assert.equal(open.total.complete, false)
  assert.match(open.open[0], /Chairs and separators/)
  assert.equal(measure(open).complete, false)
  const approved = R.approve(R.startReview(p), p.members.map((m) => m.id), { by: 'Tester', at: '2026-12-26T16:30:00+05:30' })
  assert.ok(R.finalBlockers(approved).some((b) => /Chairs/.test(b.reason)))
  const out = calculate({ ...p, supportSteel: { status: 'excluded', note: 'Not in this bill', by: 'Tester' } })
  assert.equal(out.total.complete, true)
  assert.match(out.exclusions[0], /excluded by Tester: Not in this bill/)
  assert.equal(verdict(approved, []).level, 'insufficient') // not "ready to approve"
  assert.match(validateProject({ ...p, supportSteel: { status: 'excluded', note: 'x', by: null } }).join(), /name and a reason/)
  assert.match(validateProject({ ...p, supportSteel: { status: 'measured', note: 'x', by: 'Tester' } }).join(), /no bar group/)
  assert.equal(calculate(footingExample()).total.complete, true) // synthetic demos unchanged
})

test('a recorded chair is measured; a missing dimension leaves it unresolved', () => {
  const p = footingExample()
  p.supportSteel = { status: 'measured', note: 'Invented chair', by: 'Tester' }
  p.groups.push({ id: 'A1/chairs', owner: 'A1', role: 'chairs', evidence: p.groups[0].evidence, rule: { diameter: 'diameter', count: { by: 'number', input: 'count' }, cut: [part('seat'), part('leg', 2), part('foot', 2)], assumptions: ['Bend geometry ignored in this example'] } })
  add(p, 'A1/chairs', { diameter: 12, seat: 200, leg: 300, foot: 150 })
  assert.equal(groupOf(p, 'A1', '/chairs').kg, null) // no count yet
  assert.equal(calculate(p).total.complete, false)
  add(p, 'A1/chairs', { count: 4 }); field(p, 'A1/chairs.count').unit = 'nos'
  assert.deepEqual(validateProject(p), [])
  near(groupOf(p, 'A1', '/chairs').cutLengthMm, 1100, 1e-9)
  assert.equal(calculate(p).total.complete, true)
})

test('inside-dimensioned ties are converted, and hook conventions cannot be mixed', () => {
  const ring = (size, values) => {
    const p = frameExample()
    p.groups.find((g) => g.id === 'type:C/ties').rule = closedTies(zones, { size, hooks: 'along-bar' })
    add(p, 'type:C', { hookTail: 80, bendRadius: 16, ...values })
    return groupOf(p, 'C1', '/ties').cutLengthMm
  }
  near(ring('ring-inside', { ringInsideWidth: 204, ringInsideDepth: 404 }), ring('ring', { ringWidth: 220, ringDepth: 420 }), 1e-9)
  for (const extra of ['hookTail', 'bendRadius']) {
    const p = footingExample()
    p.groups[0].rule.cut.push(part('hook', 2), part(extra))
    assert.match(validateProject(p).join(), /invalid calculation rule/)
  }
})

test('cover to the main bar puts the tie one tie diameter further out on each side', () => {
  const cut = (rule, group) => { const p = frameExample(); p.groups.find((g) => g.id === group).rule = rule; add(p, 'type:C', { hookTail: 80, bendRadius: 16 }); return groupOf(p, 'C1', group.split('C')[1]).cutLengthMm }
  const tie = (coverTo) => cut(closedTies(zones, { hooks: 'along-bar', coverTo }), 'type:C/ties')
  near(tie('tie'), 1436.496)
  near(tie('main-bar'), 1500.496) // walked bar for 236 x 436 outside
  const link = (coverTo) => cut(crossLinks('width', zones, 'links', [135, 90], coverTo), 'type:C/links')
  near(link('main-bar') - link('tie'), 16, 1e-9)
})

test('the checklist and the production mass table agree, where the private file exists', { skip: !existsSync(CHECKLIST) }, () => {
  // Ashish's table, P009E3 layout: section 1, one row for each diameter
  const section = readFileSync(CHECKLIST, 'utf8').split(/^## /m).find((x) => x.startsWith('1. IS 1786')) ?? ''
  const rows = [...section.matchAll(/^\| (\d+) \| ([\d.]+) \|\s*$/gm)].map((m) => [m[1], Number(m[2])])
  assert.equal(rows.length, 13)
  assert.deepEqual(Object.fromEntries(rows), nominalMassTable().kgPerM)
})

test('tie convention sensitivity: one tie in one invented example, not a whole BOQ', () => {
  const cut = (tail, radius) => groupOf(columnAlongBar({ hookTail: tail, bendRadius: radius }), 'C1', '/ties').cutLengthMm
  const stated = frameExample(); field(stated, 'type:C.bendDeduction').value = 96
  const site = groupOf(stated, 'C1', '/ties').cutLengthMm
  assert.equal(site, 1344) // two hooks of 80, less 96
  const rise = (mm) => Math.round((mm / site - 1) * 1000) / 10
  assert.deepEqual([cut(65, 16), cut(80, 16), cut(80, 32)].map(rise), [4.6, 6.9, 8.6])
  assert.deepEqual([rise(1408), rise(1472)], [4.8, 9.5])
})

test('files saved before this ruleset still load and give the same quantity', () => {
  const p = footingExample()
  for (const g of p.groups) { delete g.rule.sides; delete g.rule.ruleIds }
  assert.deepEqual(validateProject(p), [])
  near(calculate(p).total.knownKg, 199.2888888888889, 1e-9)
})
