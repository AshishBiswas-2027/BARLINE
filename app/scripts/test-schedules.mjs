// Schedule builder, footings, columns, scenarios, Method B and the output guard. Invented values only.
// node --experimental-strip-types scripts/test-schedules.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { calculate } from '../src/engine/calculate.ts'
import { nominalMassTable } from '../src/engine/steel.ts'
import { buildFromSchedules, reconcileMembers, ringSide } from '../src/model/schedules.ts'
import { validateProject } from '../src/model/project.ts'
import { mapRoundSize, mapSize } from '../src/model/notation.ts'
import { conventionScenarios } from '../src/review/conventions.ts'
import { compareScenarios } from '../src/review/scenarios.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { commitCorrection, previewCorrection, startReview } from '../src/review/state.ts'

const dir = 'tests/fixtures/schedules/'
const json = (n) => JSON.parse(readFileSync(dir + n, 'utf8'))
const read = { name: 'Invented', ...json('read.json'), sources: json('shared.json').sources }
const [shared, sections, use] = [json('shared.json').fields, json('sections.json'), json('conventions.json')]
const make = (r = read, c = use, sec = sections) => ({ ...buildFromSchedules(r, shared, c, sec), massTable: nominalMassTable(null), supportSteel: { status: 'unresolved', note: 'invented', by: null } })
const change = (id, value) => ({ ...read, fields: read.fields.map((f) => (f.id === id ? { ...f, value } : f)) })
const group = (p, member, role) => calculate(p).members.find((m) => m.memberId === member).groups.find((g) => g.role === role)
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
let n = 0, failed = 0
const test = (name, f) => { try { f(); n++; console.log('PASS', name) } catch (e) { failed++; console.log('FAIL', name, e.message) } }

assert.equal(use.endZoneCounts, 'spaces')
const project = make()
test('the built project is valid and keeps every reading', () => {
  assert.deepEqual(validateProject(project), [])
  assert.ok(project.fields.every((f) => f.status !== 'verified'))
  assert.equal(project.fields.find((f) => f.id === 'type:F1.width').readings[0].raw, '1600x2400')
})
test('footing by hand: 11 bars of 16 mm along the length', () => {
  // across = 1600 - 120 - 16 = 1464; / 150 = 9.76, so 10 spaces and 11 bars. cut = 2280 + 300 - 2 x (2 x 48 - 40 x pi / 2)
  const g = group(project, 'F1#1', 'Bars along the length')
  assert.equal(g.count, 11)
  near(g.cutLengthMm, 2280 + 300 - 2 * (2 * 48 - (Math.PI / 2) * 40))
  near(g.kg, (11 * g.cutLengthMm) / 1000 * 1.58)
})
test('B steel runs along B and is spaced along L', () => {
  const g = group(project, 'F1#1', 'Bars along the width')
  assert.equal(g.count, Math.ceil((2400 - 120 - 12) / 125) + 1)
  assert.equal(g.diameterMm, 12)
})
test('exact spacing adds no extra bar', () => assert.equal(group(make(change('type:F2.size', '1530x1530')), 'F2#1', 'Bars along the width').count, 1400 / 175 + 1))
test('repeated footings weigh the same and are all counted', () => {
  const e = calculate(project); const [a, b, c] = ['F1#1', 'F1#2', 'F1#3'].map((id) => e.members.find((m) => m.memberId === id).knownKg)
  assert.ok(a === b && b === c); near(e.byKind.footing.knownKg, 3 * a + e.members.find((m) => m.memberId === 'F2#1').knownKg)
})
test('mixed main bars: each size has its own number and its own lap', () => {
  const [a, b] = [group(project, 'C1#1', 'Main bars, 25 mm'), group(project, 'C1#1', 'Main bars, 16 mm')]
  assert.deepEqual([a.count, b.count], [4, 8]); near(a.cutLengthMm, 3300 + 45 * 25); near(b.cutLengthMm, 3300 + 45 * 16)
})
test('a round column: one size, round ties, no question about inner ties', () => {
  const fields = read.fields.map((f) => (f.id === 'type:C4.size' ? { ...f, value: '500 DIA' } : f.id === 'type:C4.ringSets' ? { ...f, value: null } : f))
  const p = make({ ...read, fields })
  assert.deepEqual(validateProject(p), [])
  const m = calculate(p).members.find((x) => x.memberId === 'C4#1'), tie = m.groups.find((g) => g.role === 'Outer tie')
  // Centre line circle 500 - 90 - 8 = 402. Two hooks: 135 degrees at radius 16 + 4, and 65 straight.
  near(tie.cutLengthMm, Math.PI * 402 + 2 * (0.75 * Math.PI * 20 + 65))
  assert.equal(m.complete, true); assert.equal(m.groups.length, 2)
  assert.ok(!p.fields.some((f) => f.id === 'type:C4.width'))
  assert.equal(mapRoundSize({ ...read.fields[0], value: '500x500' }, 'x'), null)
})
// C4 as a round column with six bars, two links between opposite bars and a note that asks for something else.
const roundRead = { ...read, fields: read.fields.map((f) => (f.id === 'type:C4.size' ? { ...f, value: '500 DIA' } : f.id === 'type:C4.ringSets' ? { ...f, value: '3+1' } : f)) }
const circle = { inner: 'opposite-links', links: 2, estimate: 'Drawn section followed, invented', evidence: [] }
test('links across a round column: diameter less covers, two 135 degree hooks, one of each at every tie', () => {
  const p = make(roundRead, use, { ...sections, 'type:C4': circle }); assert.deepEqual(validateProject(p), [])
  const m = calculate(p).members.find((x) => x.memberId === 'C4#1'), links = m.groups.filter((g) => /across the circle/.test(g.role)), tie = m.groups.find((g) => g.role === 'Outer tie')
  assert.deepEqual(links.map((g) => g.role), ['Straight link 1 across the circle', 'Straight link 2 across the circle']); assert.equal(m.groups.length, 4); assert.equal(m.complete, true)
  // 500 - 90 = 410 outside. Each hook takes 16 + 8 off the leg and adds an arc of 135 degrees at radius 20, and 65 straight.
  for (const g of links) { near(g.cutLengthMm, 410 - 2 * 24 + 2 * (0.75 * Math.PI * 20 + 65)); assert.equal(g.count, tie.count); assert.equal(g.diameterMm, 8); assert.deepEqual(g.ruleIds.filter((r) => /14|25/.test(r)), ['RUL-14', 'RUL-25']) }
  near(links[0].kg, links[0].count * links[0].cutLengthMm / 1000 * tie.kg / (tie.count * tie.cutLengthMm / 1000), 1e-9)
  assert.ok(links.every((g) => g.estimated.length), 'shown as an estimate, because the note differs')
  const note = p.fields.find((f) => f.id === 'type:C4.ringSets'); assert.equal(note.issue, 'conflicting-readings'); assert.ok(note.failedChecks.includes(circle.estimate))
  // Cover and diameter reach the links. Nothing else in the project moves.
  const wider = calculate({ ...p, fields: p.fields.map((f) => (f.id === 'type:C4.sectionDiameter' ? { ...f, value: 600 } : f)) }).members
  near(wider.find((x) => x.memberId === 'C4#1').groups.find((g) => g.role === 'Straight link 1 across the circle').cutLengthMm, links[0].cutLengthMm + 100)
  const plain = calculate(make(roundRead)); for (const x of calculate(p).members) if (!x.memberId.startsWith('C4')) assert.deepEqual(x, plain.members.find((y) => y.memberId === x.memberId))
  assert.ok(plain.members.find((x) => x.memberId === 'C4#1').groups.some((g) => g.kg === null), 'without the section the ties stay unknown, never zero')
  assert.throws(() => make(read, use, { ...sections, 'type:C4': circle }), /not round/)
  // Leaving out the inner ties of the other columns is another question, so it does not reach these links.
  const without = conventionScenarios(p).find((x) => x.name === 'Inner ties and links left out').change(p); assert.equal(without.groups.filter((g) => /across the circle/.test(g.role)).length, 2); assert.ok(!without.groups.some((g) => g.rule && /^inner tie/i.test(g.role)))
})
test('ties in three zones: boundary ties counted once', () => {
  // 6 spaces at each end (450 mm), 2400 mm between at 175: 13.7, so 14 spaces. 6 + 14 + 6 + 1 = 27
  assert.equal(group(project, 'C1#1', 'Outer tie').count, 27)
})
test('the end number can count ties or spaces', () => {
  // Ties: 5 spaces at each end (375 mm), 2550 mm between: 14.6, so 15 spaces. 5 + 15 + 5 + 1 = 26
  const p = make(read, { ...use, endZoneCounts: 'ties' })
  assert.equal(group(p, 'C1#1', 'Outer tie').count, 26)
  near(compareScenarios(p, conventionScenarios(p)).find((s) => s.name.startsWith('The number at each column or beam end')).knownKg, calculate(project).total.knownKg)
})
test('outer tie by hand', () => {
  const d = 8, r = 16, tail = 65
  near(group(project, 'C1#1', 'Outer tie').cutLengthMm, 2 * (260 + 560) + 3 * ((Math.PI / 2) * (r + d / 2) - 2 * (r + d)) + 2 * ((3 * Math.PI / 4) * (r + d / 2) - (r + d)) + 2 * tail)
})
test('inner rings follow the bar spacing', () => {
  // Bar centres: 45 + 8 + 12.5 from each face; the inner ring spans two of four spaces.
  const span = (650 - 2 * 65.5) / 2 + 25 + 16
  const side = ringSide('S', 2, 4).reduce((t, p) => t + p.times * { S: 650, cover: 45, diameter: 8, mainDiameter: 25 }[p.input], 0)
  near(side, span)
  const roles = calculate(project).members.find((m) => m.memberId === 'C1#1').groups.map((g) => g.role)
  assert.deepEqual(roles.slice(2), ['Outer tie', 'Inner tie round the long-face bars', 'Inner tie round the short-face bars', 'Link across the short side'])
  const c2 = calculate(project).members.find((m) => m.memberId === 'C2#1')
  assert.ok(c2.complete); assert.equal(c2.groups.filter((g) => g.role.startsWith('Link')).length, 2)
})
test('one unread size, or a section that is not settled, stays unknown and is asked', () => {
  const e = calculate(project); const [c3, c4] = ['C3#1', 'C4#1'].map((id) => e.members.find((m) => m.memberId === id))
  assert.ok(!c3.complete && c3.groups.find((g) => g.role === 'Outer tie').kg === null)
  assert.ok(!c4.complete && c4.groups.find((g) => g.role === 'Outer tie').kg > 0 && c4.groups.find((g) => g.role === 'Inner ties').kg === null)
  assert.equal(e.total.complete, false)
  const ids = reviewQueue(startReview(project)).filter((i) => i.kind === 'question').map((i) => i.id)
  assert.ok(ids.includes('type:C4.ringSets') && ids.includes('type:C3.width'))
})
test('unknown notation is kept as text and not calculated', () => {
  const g = group(make(change('type:F2.steelParallelB', 'SEE DETAIL')), 'F2#1', 'Bars along the width')
  assert.equal(g.kg, null)
  assert.equal(group(make(change('type:C1.rings', '8 6@75+@175+4@75')), 'C1#1', 'Outer tie').kg, null)
  assert.equal(group(make(change('type:F2.steelParallelB', '13@175')), 'F2#1', 'Bars along the width').kg, null)
})
test('member reconciliation: a mark without a place, a label without a row', () => {
  assert.deepEqual(reconcileMembers(read), { withoutPlace: [], withoutSchedule: [] })
  assert.deepEqual(reconcileMembers({ ...read, members: read.members.filter((m) => m.typeId !== 'type:C2') }).withoutPlace, ['type:C2'])
  const stray = { ...read, members: [...read.members, { ...read.members[0], id: 'F9#1', typeId: 'type:F9' }] }
  assert.deepEqual(reconcileMembers(stray).withoutSchedule, ['F9#1'])
  assert.throws(() => make(stray), /No schedule row for F9#1/)
})
test('a common value is asked once, corrected once, and can be overridden by one type', () => {
  const s = startReview(project)
  assert.equal(reviewQueue(s).filter((i) => i.id === 'type:every footing.cover').length, 1)
  const p = previewCorrection(s, { fieldId: 'type:every footing.cover', value: '75' })
  assert.equal(p.members.length, 4); assert.ok(p.totalAfter.knownKg < p.totalBefore.knownKg)
  assert.equal(commitCorrection(s, p, { by: 'T', at: 'now', reason: 'r', assumption: 'a' }).project.fields.find((f) => f.id === 'type:every footing.cover').value, 75)
  const cover = project.fields.find((f) => f.id === 'type:every footing.cover')
  const own = { ...project, fields: [...project.fields, { ...cover, id: 'type:F2.cover', owner: 'type:F2', value: 90, overrides: cover.id }] }
  assert.deepEqual(validateProject(own), [])
  assert.ok(calculate(own).members.find((m) => m.memberId === 'F2#1').knownKg < calculate(project).members.find((m) => m.memberId === 'F2#1').knownKg)
  near(calculate(own).members[0].knownKg, calculate(project).members[0].knownKg)
})
test('correcting the tie size reaches the inner ties too', () => {
  const s = startReview(project)
  const p = previewCorrection(s, { fieldId: 'type:C1.tieDiameter', value: '10' })
  assert.deepEqual(p.members.map((m) => m.memberId), ['C1#1', 'C1#2'])
})
test('the validator rejects a bad common type', () => {
  const bad = (types) => validateProject({ ...project, types }).some((x) => /invalid common type/.test(x))
  assert.ok(bad(project.types.map((t) => (t.id === 'type:F1' ? { ...t, common: 'type:every column' } : t))))
  assert.ok(bad(project.types.map((t) => (t.id === 'type:F1' ? { ...t, common: 'type:nothing' } : t))))
})
test('sizes: two lengths or a reason', () => {
  const f = read.fields[0]
  assert.deepEqual(mapSize(f, 'x', ['a', 'b']).fields.map((x) => x.value), [1600, 2400])
  for (const value of ['L-SHAPE', '1600', '1600x', null]) assert.equal(mapSize({ ...f, value }, 'x', ['a', 'b']).ok, false)
})
test('rings at both ends of the long face: the other reading of the same three sets and one link', () => {
  const p = make(read, use, { ...sections, 'type:C1': { ...sections['type:C1'], inner: 'end-rings' } })
  assert.deepEqual(validateProject(p), [])
  const m = calculate(p).members.find((x) => x.memberId === 'C1#1'), inner = m.groups.filter((g) => /^Inner tie at/.test(g.role))
  assert.equal(inner.length, 2); near(inner[0].kg, inner[1].kg); assert.equal(m.complete, true)
  // It must equal the scenario that turns the first reading into this one.
  near(calculate(p).total.knownKg, compareScenarios(project, conventionScenarios(project)).find((s) => s.name.startsWith('Two side rings')).knownKg)
})
test('scenarios change copies only, with the expected direction', () => {
  const before = JSON.stringify(project)
  const by = Object.fromEntries(compareScenarios(project, conventionScenarios(project)).map((s) => [s.name, s.differenceKg]))
  assert.equal(JSON.stringify(project), before)
  assert.ok(by['Footing bars straight, no turned-up ends'] < by['Footing bars turned up at one end only'] && by['Footing bars turned up at one end only'] < 0)
  assert.ok(by['Column bars without any lap'] < by['Second choice of column lap'] && by['Second choice of column lap'] < 0)
  assert.ok(by['Column cover measured to the main bars'] > 0)
  assert.ok(by['Footing end leg added in full, no bend deduction'] > 0)
})
for (const [endZoneCounts, round] of [['spaces', false], ['ties', false], ['ties', true]]) test(`Method B agrees with the engine, and notices planted errors (${endZoneCounts}${round ? ', links in a round column' : ''})`, () => {
  const out = mkdtempSync(join(tmpdir(), 'boq-')), cfg = join(out, 'config.json')
  const python = ['../.venv/Scripts/python.exe', '../.venv/bin/python'].find(existsSync)
  assert.ok(python, 'the project Python is missing')
  try {
    const [readFile, sectionFile] = [join(out, 'read.json'), join(out, 'sections.json')]
    writeFileSync(readFile, JSON.stringify({ ...json('read.json'), fields: (round ? roundRead : read).fields })); writeFileSync(sectionFile, JSON.stringify(round ? { ...sections, 'type:C4': circle } : sections))
    writeFileSync(cfg, JSON.stringify({ name: 'Invented', read: [readFile], shared: `${dir}shared.json`, sections: sectionFile, conventions: { ...use, endZoneCounts }, supportSteel: { status: 'unresolved', note: 'invented', by: null }, out }))
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/estimate.mjs', cfg], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.ok(!/3300|1600|2400/.test(run.stdout))
    const check = () => spawnSync(python, ['tests/check_schedules.py', cfg], { encoding: 'utf8' })
    const good = check(); assert.equal(good.status, 0, good.stdout + good.stderr)
    const path = join(out, 'results.json'), clean = readFileSync(path, 'utf8')
    if (round) { const r = JSON.parse(clean), g = r.members.flatMap((m) => m.groups).find((x) => /across the circle/.test(x.role)); assert.ok(g, 'the links are in the results'); g.cutLengthMm += 1; writeFileSync(path, JSON.stringify(r)); assert.equal(check().status, 1) }
    for (const spoil of [(g) => { g.bars++ }, (g) => { g.cutLengthMm += 1 }, (g) => { g.kg *= 1.02 }, (g) => { g.diameterMm = 32 }]) {
      const r = JSON.parse(clean); spoil(r.members[0].groups[0]); writeFileSync(path, JSON.stringify(r)); assert.equal(check().status, 1)
    }
  } finally { rmSync(out, { recursive: true, force: true }) }
})
test('the output guard hides planted numbers in both languages, also a number handed to count()', () => {
  const planted = ['1234', '56.78', '12@150', '1600x2400', 'size=987', '-43']
  const js = spawnSync(process.execPath, ['--input-type=module', '-e', `import { count } from './scripts/quiet.mjs'; console.log(${JSON.stringify(planted)}.join(' '), 'F9 C12', count(Array(7)), 'handed over', count(4321), count('4321')); console.error('secret 4321'); throw new Error('value 8765')`], { encoding: 'utf8' })
  const python = ['../.venv/Scripts/python.exe', '../.venv/bin/python'].find(existsSync)
  const py = spawnSync(python, ['-c', `import sys; sys.path.insert(0, 'extract')\nimport quiet\nprint(${JSON.stringify(planted)}, 'F9 C12', quiet.count([0] * 7), 'handed over', quiet.count(4321), quiet.count('4321'), quiet.tally(['pass', 'pass', 'size 987']))\nprint('secret 4321', file=sys.stderr)\nraise ValueError('value 8765')`], { encoding: 'utf8' })
  for (const r of [js, py]) {
    const all = r.stdout + r.stderr
    assert.ok(!/1234|56\.78|150|1600|2400|987|43|4321|8765/.test(all), all.slice(0, 300)); assert.match(r.stdout, /F9 C12 .*7/)
  }
})
console.log(`${n} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
