// Beams: supports, continuous bars, cut-offs, stirrup zones, corrections, approvals, reload, note reading, Method B. Invented values only.
// node --experimental-strip-types scripts/test-beams.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { calculate } from '../src/engine/calculate.ts'
import { nominalMassTable } from '../src/engine/steel.ts'
import { barLength, buildBeams, stirrupZones, withBeams } from '../src/model/beams.ts'
import { buildFromSchedules } from '../src/model/schedules.ts'
import { validateProject } from '../src/model/project.ts'
import { conventionScenarios } from '../src/review/conventions.ts'
import { unusualSpans } from '../src/review/plausibility.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { compareScenarios } from '../src/review/scenarios.ts'
import { approvalBlockers, approve, commitCorrection, finalBlockers, previewCorrection, restoreReview, startReview, verify } from '../src/review/state.ts'

const dir = 'tests/fixtures/schedules/'
const json = (n) => JSON.parse(readFileSync(dir + n, 'utf8'))
const [read, sharedFile, sections, use] = ['read.json', 'shared.json', 'sections.json', 'conventions.json'].map(json)
const choice = (a, b) => ({ choices: [{ times: a, source: 'invented' }, { times: b, source: 'invented' }], issue: 'assumption', evidence: [], note: 'invented' })
const beamUse = { coverTo: 'main-bar', endZoneCounts: 'ties', bendRadius: use.bendRadius, hookTail: use.hookTail, anchorage: choice(60, 50) }

let at = 0
const box = () => ({ source: 'S', page: 2, rect: [++at * 12, 10, at * 12 + 10, 20], role: 'value' })
const size = (value) => ({ value, raw: String(value), box: box(), doubts: [] })
const column = (id, side = 'width') => ({ kind: 'column', id, side })
const zones = [[5, 100], [null, 150], [5, 100]]
const span = (id, run, left, right, clear, more = {}) => ({
  id, type: `type:${id.split('#')[0]}`, run, index: run.indexOf(id), place: `plan ${id}`, plan: box(), title: box(), left, right,
  clear: { value: clear, raw: String(clear ?? ''), boxes: [box()], doubts: [], others: [] }, width: size(250), depth: size(500),
  stirrup: { diameter: 8, zones, legs: 2, doubts: [], raw: '8T5@100+@150+5@100', box: box() }, ...more,
})
const bar = (owner, face, kind, from, to, count, diameter) => ({ owner, face, kind, from, to, sets: [{ count, diameter, raw: `${count}-${diameter}`, box: box(), doubts: [] }], doubts: [] })
const end = (support) => ({ support, at: 'end' }), mid = (support) => ({ support, at: 'middle' }), cut = (support, of, mm) => ({ support, span: of, mm, raw: String(mm), box: box() })
const pair = ['B1A', 'B1B']
const spans = [
  span('B1A', pair, column('C1#1'), column('C2#1'), 7000),
  span('B1B', pair, column('C2#1'), { kind: 'beam', id: 'B9' }, 3000),
  span('B9', ['B9'], column('C1#2', 'depth'), column('C1#1', 'depth'), 5000, { stirrup: { diameter: 8, zones, legs: 4, doubts: [], raw: 'invented', box: box() } }),
  span('B7X#1', ['B7X#1'], column('C1#1'), column('C1#2'), 2500),
  span('B7X#2', ['B7X#2'], column('C1#2'), { kind: 'free' }, 2500),
  span('B5', ['B5'], { kind: 'unknown', note: 'invented' }, column('C2#1'), 2000),
]
const through = (id, a, b) => ['top', 'bottom'].map((f) => bar(id, f, 'through', a, b, 2, 16))
const bars = [
  ...through('B1A', end(0), mid(1)), ...through('B1B', mid(1), end(2)), bar('B1A', 'top', 'extra', cut(1, 0, 900), cut(1, 1, 1100), 1, 20), bar('B1A', 'bottom', 'extra', cut(0, 0, 600), cut(1, 0, 700), 1, 12),
  ...through('B9', end(0), end(1)), ...through('B7X#1', end(0), end(1)), ...through('B7X#2', end(0), { support: 1, at: 'free end' }),
  ...through('B5', end(0), end(1)), bar('B5', 'top', 'extra', end(0), cut(0, 0, 500), 1, 16),
]
const cover = { id: 'type:every beam.cover', owner: 'type:every beam', name: 'cover', unit: 'mm', value: 40, evidence: [box()], readings: [{ method: 'text', version: '1', raw: '40', value: 40 }], failedChecks: [], blocking: true, status: 'extracted' }
const sheets = [{ page: 1, sheet: 'X-1', revision: '0' }, { page: 2, sheet: 'X-2', revision: '0' }]
const base = { ...buildFromSchedules({ name: 'Invented', ...read, sources: [{ ...sharedFile.sources[0], sheets }] }, sharedFile.fields, use, sections), massTable: nominalMassTable(null), supportSteel: { status: 'unresolved', note: 'invented', by: null } }
const make = (s = spans, b = bars, u = beamUse) => withBeams(base, buildBeams({ spans: s, bars: b }, [cover], u))
const alter = (id, change) => spans.map((s) => (s.id === id ? { ...s, ...change } : s))
const member = (p, id) => calculate(p).members.find((m) => m.memberId === id)
const group = (p, id, role) => member(p, id).groups.find((g) => g.role === role)
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`)
let n = 0, failed = 0
const test = (name, f) => { try { f(); n++; console.log('PASS', name) } catch (e) { failed++; console.log('FAIL', name, e.message) } }
const project = make()
const who = { by: 'T', at: 'now' }, why = { ...who, reason: 'r', assumption: 'a' }
const field = (id) => project.fields.find((f) => f.id === id)

test('the project is valid, and footings and columns weigh the same as without beams', () => {
  assert.deepEqual(validateProject(project), [])
  const [a, b] = [calculate(base), calculate(project)]
  for (const m of a.members) near(m.knownKg, b.members.find((x) => x.memberId === m.memberId).knownKg)
})
test('a continuous bar is counted once: shares up to the middle of the support add up to the whole bar', () => {
  const [a, b] = pair.map((id) => group(project, id, 'Bottom through bars'))
  near(a.cutLengthMm, 960 + 7000 + 200); near(b.cutLengthMm, 200 + 3000 + 960)
  near(a.cutLengthMm + b.cutLengthMm, 960 + 7000 + 400 + 3000 + 960)
})
test('reversed orientation gives the same lengths', () => {
  const back = [...pair].reverse(), [a, b] = spans
  const turned = [{ ...b, run: back, index: 0, left: b.right, right: b.left }, { ...a, run: back, index: 1, left: a.right, right: a.left }]
  const p = make([...turned, ...spans.slice(2)], [...through('B1B', end(0), mid(1)), ...through('B1A', mid(1), end(2)), bar('B1A', 'top', 'extra', cut(1, 0, 1100), cut(1, 1, 900), 1, 20), ...bars.slice(6)])
  for (const id of pair) near(group(p, id, 'Bottom through bars').cutLengthMm, group(project, id, 'Bottom through bars').cutLengthMm)
  near(group(p, 'B1A', 'Top extra bars over the left support').cutLengthMm, group(project, 'B1A', 'Top extra bars over the right support').cutLengthMm)
})
test('cut-offs run from the support centre: over a support they add, inside a span they are taken off', () => {
  near(group(project, 'B1A', 'Top extra bars over the right support').cutLengthMm, 900 + 1100)
  near(group(project, 'B1A', 'Bottom extra bars in the span').cutLengthMm, 175 + 7000 + 200 - 600 - 700)
})
test('unequal supports and the side of the column along the beam both count', () => {
  const parts = barLength([spans[2]], 'B9', { support: 0, span: 0, mm: 0 }, { support: 1, span: 0, mm: 0 }, { from: 'a', to: 'b' })
  assert.deepEqual(parts.filter((p) => p.of).map((p) => [p.input, p.of]), [['depth', 'C1#2'], ['depth', 'C1#1']])
})
test('stirrup zones: the shared stirrup at a boundary is counted once', () => {
  // 5 at an end = 4 spaces = 400 mm. Middle 7000 - 800 = 6200; / 150 = 41.3, so 42 spaces. 4 + 42 + 4 + 1 = 51
  assert.equal(group(project, 'B1A', 'Stirrups').count, 51)
  const c = 40 - 8
  near(group(project, 'B1A', 'Stirrups').cutLengthMm, 2 * (250 - 2 * c - 8 + 500 - 2 * c - 8) - 8 * 20 + 3 * 20 * Math.PI / 2 + 2 * (20 * Math.PI * 0.75 + 65), 1)
  assert.equal(stirrupZones([[5, 100], [null, 150]], 'ties'), null)
  assert.match(stirrupZones([[5, 100], [null, 150], [6, 100]], 'ties').doubts[0], /differ/)
})
test('more than two legs: the closed stirrup is measured, the inner legs stay open and the beam incomplete', () => {
  assert.ok(group(project, 'B9', 'Stirrups').kg > 0)
  assert.equal(group(project, 'B9', 'Inner stirrup legs (4 legs in all)').kg, null)
  assert.equal(member(project, 'B9').complete, false)
})
test('a free end stops at the cover', () => near(group(project, 'B7X#2', 'Top through bars').cutLengthMm, 960 + 2500 - 40))
test('repeated marks: two members, one set of questions, different lengths', () => {
  assert.equal(project.fields.filter((f) => f.id === 'type:B7X.bottomThroughBarsCount').length, 1)
  const p = previewCorrection(startReview(project), { fieldId: 'type:B7X.bottomThroughBarsCount', value: '3' })
  assert.deepEqual(p.members.map((m) => m.memberId), ['B7X#1', 'B7X#2'])
})
test('an unknown support blocks only what needs its width, and nothing becomes zero', () => {
  near(group(project, 'B5', 'Top through bars').cutLengthMm, 2000 + 2 * 960)
  assert.equal(group(project, 'B5', 'Top extra bars over the left support').kg, null)
  assert.equal(member(project, 'B5').complete, false)
  const q = reviewQueue(startReview(project))
  assert.ok(q.some((i) => i.id === 'B5.leftSupportWidth')); assert.ok(q.some((i) => i.id === 'link:B5:left'))
})
test('a known support at one end never supplies the unknown one at the other, in both directions', () => {
  const unknown = { kind: 'unknown', note: 'invented' }
  for (const [left, right, open, known] of [[unknown, column('C2#1'), 'left', 'right'], [column('C2#1'), unknown, 'right', 'left']]) {
    const p = make(alter('B5', { left, right }), bars.filter((b) => b.owner !== 'B5').concat(bar('B5', 'top', 'extra', cut(0, 0, 500), cut(1, 0, 400), 1, 16)))
    assert.deepEqual(validateProject(p), [])
    const width = (end) => p.fields.find((f) => f.id === `B5.${end}SupportWidth`)
    assert.equal(width(open).value, null, `${open} end`)
    assert.equal(width(known)?.value ?? undefined, undefined, 'the known end is read from its column, not copied to the beam')
    assert.equal(p.links.find((l) => l.id === `B5:${open}`).to, null)
    assert.equal(p.links.find((l) => l.id === `B5:${known}`).to, 'C2#1')
    assert.equal(member(p, 'B5').complete, false)
  }
})
test('a missing cut-off at one end stays missing: the calculator never borrows the other end by itself', () => {
  for (const [from, to] of [[cut(0, 0, 600), cut(1, 0, null)], [cut(0, 0, null), cut(1, 0, 600)]]) {
    const p = make(spans, bars.filter((b) => !(b.owner === 'B1A' && b.face === 'bottom' && b.kind === 'extra')).concat(bar('B1A', 'bottom', 'extra', from, to, 1, 12)))
    const g = member(p, 'B1A').groups.find((x) => /^Bottom extra/.test(x.role))
    assert.equal(g.kg, null)
    assert.equal(g.estimated.length, 0)
    // Filled on purpose, the same bar is an estimate and says what it rests on.
    const fill = (e) => (e.mm === null ? { ...e, mm: 600, gapFill: 'Taken equal to the other end' } : e)
    const filled = make(spans, bars.filter((b) => !(b.owner === 'B1A' && b.face === 'bottom' && b.kind === 'extra')).concat(bar('B1A', 'bottom', 'extra', fill(from), fill(to), 1, 12)))
    const f = member(filled, 'B1A').groups.find((x) => /^Bottom extra/.test(x.role))
    assert.ok(f.kg > 0 && f.estimated.some((t) => /other end/.test(t)))
  }
})
test('an unknown length stays unknown; an impossible one is refused', () => {
  const p = make(alter('B1A', { clear: { value: null, raw: '', boxes: [box()], doubts: [], others: [] } }))
  assert.deepEqual(validateProject(p), [])
  assert.equal(group(p, 'B1A', 'Stirrups').kg, null); assert.ok(group(p, 'B1B', 'Stirrups').kg > 0)
  for (const value of ['0', '-10', 'abc', '700']) assert.throws(() => previewCorrection(startReview(project), { fieldId: 'B1A.clearSpan', value }), `${value} was accepted`)
})
test('a corrected span changes its own shares only; a corrected column width reaches both spans and the column', () => {
  const s = startReview(project), ids = (f, v) => previewCorrection(s, { fieldId: f, value: v }).members.map((m) => m.memberId)
  assert.deepEqual(ids('B1A.clearSpan', '6500'), ['B1A'])
  const wide = ids('type:C2.width', '500')
  for (const id of ['C2#1', 'B1A', 'B1B']) assert.ok(wide.includes(id), id)
  assert.ok(!wide.includes('B9') && !wide.includes('B7X#1'))
  const p = previewCorrection(s, { fieldId: 'B1A.clearSpan', value: '6500' }), after = commitCorrection(s, p, why)
  near(calculate(after.project).total.knownKg - calculate(project).total.knownKg, Object.values(p.byDiameter).reduce((a, b) => a + b, 0))
  assert.throws(() => commitCorrection(after, p, why), (e) => e.code === 'stale')
  assert.equal(after.project.fields.find((f) => f.id === 'B1A.clearSpan').readings[0].raw, '7000')
})
test('an approval survives an unrelated correction, a shared one withdraws it, and a reload keeps the state', () => {
  const ready = { ...project, massTable: nominalMassTable('T (invented check)') }
  const s0 = startReview(ready), open = approvalBlockers(ready, 'B7X#1')
  assert.ok(open.length); assert.throws(() => approve(s0, ['B7X#1'], who), (e) => e.code === 'blocked')
  const fieldIds = [...new Set(open.map((b) => b.fieldId).filter(Boolean))], linkIds = ['B7X#1:left', 'B7X#1:right']
  // A convention has no drawing box, so it is accepted as a stated assumption, not as something seen on the drawing.
  const seen = (id) => ready.fields.find((f) => f.id === id).evidence.length > 0
  const onDrawing = verify(s0, { fieldIds: fieldIds.filter(seen), linkIds }, { ...who, basis: 'drawing', note: '' })
  const s1 = approve(verify(onDrawing, { fieldIds: fieldIds.filter((id) => !seen(id)) }, { ...who, basis: 'assumption', note: 'invented' }), ['B7X#1'], who)
  const other = commitCorrection(s1, previewCorrection(s1, { fieldId: 'B1A.clearSpan', value: '6500' }), why)
  assert.deepEqual(other.approvals.map((a) => a.memberId), ['B7X#1'])
  const again = restoreReview(JSON.parse(JSON.stringify(other)), who)
  assert.equal(again.approvals.length, 1); near(calculate(again.project).total.knownKg, calculate(other.project).total.knownKg)
  const shared = commitCorrection(other, previewCorrection(other, { fieldId: 'type:every beam.cover', value: '50' }), why)
  assert.equal(shared.approvals.length, 0)
  assert.ok(finalBlockers(shared).length)
})
test('no false alarm of steel counted twice where one support carries several beams', () => {
  assert.ok(!reviewQueue(startReview(project)).some((i) => /twice/i.test(`${i.title} ${i.why ?? ''}`)))
})
test('unlike steel in beams of one size is pointed out, and too few beams give no verdict', () => {
  assert.equal(unusualSpans(project), null)
  const many = Array.from({ length: 6 }, (_, i) => span(`B${20 + i}`, [`B${20 + i}`], column('C1#1'), column('C1#2'), 4000))
  const heavy = many.flatMap((s, i) => ['top', 'bottom'].map((f) => bar(s.id, f, 'through', end(0), end(1), i === 5 ? 8 : 2, 16)))
  assert.deepEqual(unusualSpans(make(many, heavy)).map((o) => o.memberId), ['B25'])
})
test('scenarios have the expected direction and the lap is one anchorage length for each extra stock bar', () => {
  const by = Object.fromEntries(compareScenarios(project, conventionScenarios(project)).map((s) => [s.name, s.differenceKg]))
  assert.ok(by['Beam bars anchored by Ld only, without the extra 10 diameters'] < 0)
  assert.ok(by['Beam cover measured to the outside of the stirrup'] < 0)
  // The run of two spans is 12 320 mm long: one lap in each of its four bars.
  near(by['Laps added in beam bars longer than 12 m (illustration)'], 4 * 0.96 * 1.58, 0.01)
  // Over a 400 mm column: + 400 for one 20 mm bar. In the span: 175 + 200 shorter for one 12 mm bar. The unknown support stays unknown.
  near(by['Beam cut-off lengths measured from the support face'], 0.4 * 2.47 - 0.375 * 0.888, 0.01)
})
const python = ['../.venv/Scripts/python.exe', '../.venv/bin/python'].find(existsSync)
test('beam notes: marks, bars, stirrups, lost digits, joined notes', () => {
  const code = `import sys, json; sys.path.insert(0, 'extract')
import beam_details as b
ok = [b.beam_mark('B12A') == ('B12A', True), b.beam_mark('BO') is None, b.beam_mark('C12') is None,
 b.bar_note('2-16+1-12')[0] == [(2, 16), (1, 12)], b.bar_note('-16')[0] == [(None, 16)], b.bar_note('2-17') is None,
 b.stirrup_note('8T5@100+@150+5@100C/C')['zones'] == [[5, 100], [None, 150], [5, 100]], b.stirrup_note('8T@150C/C')['zones'] == [[None, 150]],
 b.stirrup_note('8T@150C/C-4LEGGED')['legs'] == 4, b.stirrup_note('T@150C/C')['diameter'] is None, 'the two end zones differ' in b.stirrup_note('8T5@100+@150+6@100')['doubts'],
 b.stirrup_note('8T@999')['zones'][0][1] is None, len(b.apart({'text': '8T@150C/C8T@175C/C', 'box': [0, 0, 18, 2]})) == 2]
sys.exit(0 if all(ok) else 10 + ok.index(False))`
  const r = spawnSync(python, ['-c', code], { encoding: 'utf8' })
  assert.equal(r.status, 0, `note ${r.status - 10} ${r.stderr.slice(-300)}`)
})
for (const endZoneCounts of ['ties', 'spaces']) test(`Method B for beams agrees, and notices planted errors (${endZoneCounts})`, () => {
  const out = mkdtempSync(join(tmpdir(), 'boq-')), cfg = join(out, 'config.json'), put = (name, v) => writeFileSync(join(out, name), JSON.stringify(v))
  try {
    put('beams.json', { spans, bars, fields: [cover], sheets: { S: { sheets } } })
    const config = { name: 'Invented', read: [`${dir}read.json`], shared: `${dir}shared.json`, sections: `${dir}sections.json`, conventions: { ...use, beams: { ...beamUse, endZoneCounts } }, supportSteel: base.supportSteel, out }
    const estimate = () => { const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/estimate.mjs', cfg], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
    put('config.json', config); estimate(); put('before.json', JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')))
    put('config.json', { ...config, beams: join(out, 'beams.json') })
    assert.ok(!/7000|3000|2500/.test(estimate()))
    const check = () => spawnSync(python, ['tests/check_beams.py', cfg, join(out, 'before.json')], { encoding: 'utf8' })
    const good = check(); assert.equal(good.status, 0, good.stdout + good.stderr); assert.match(good.stdout, /unchanged: True/)
    const path = join(out, 'results.json'), clean = readFileSync(path, 'utf8')
    const beam = (r, id) => r.members.find((m) => m.id === id)
    for (const spoil of [(r) => { beam(r, 'B1A').groups[0].bars++ }, (r) => { beam(r, 'B1B').groups[0].cutLengthMm += 1 }, (r) => { beam(r, 'B9').groups[0].kg *= 1.02 }, (r) => { beam(r, 'B1A').groups.shift() }, (r) => { r.members[0].kg += 1 }]) {
      const r = JSON.parse(clean); spoil(r); writeFileSync(path, JSON.stringify(r)); assert.equal(check().status, 1, spoil.toString())
    }
  } finally { rmSync(out, { recursive: true, force: true }) }
})
console.log(`${n} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
