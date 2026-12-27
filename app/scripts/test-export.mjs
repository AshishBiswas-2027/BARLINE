// The workbook: valid file, formulas that give the calculator's values, honest labels. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { calculate } from '../src/engine/calculate.ts'
import { boqFileName, boqSheets, boqWorkbook, excelTerms, liveFormulas } from '../src/export/boq.ts'
import { at, columnName, on, writeXlsx } from '../src/export/xlsx.ts'
import { chooseOption, previewOption } from '../src/review/questions.ts'
import { startReview } from '../src/review/state.ts'
import { gapCause, gapsByCause } from '../src/review/estimates.ts'
import { frameDemo, questionDemo } from '../src/synthetic/demos.ts'
import { footingExample } from '../src/synthetic/projects.ts'

const options = { at: '2026-01-01T00:00:00Z' }
/** Reads the zip by its central directory, as a spreadsheet program does. */
function unzip(file) {
  const b = Buffer.from(file)
  const end = b.length - 22
  assert.equal(b.readUInt32LE(end), 0x06054b50)
  const parts = {}
  let p = b.readUInt32LE(end + 16)
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    const [size, length, offset] = [b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt32LE(p + 42)]
    const name = b.toString('utf8', p + 46, p + 46 + length)
    const from = offset + 30 + b.readUInt16LE(offset + 26)
    parts[name] = inflateRawSync(b.subarray(from, from + size)).toString('utf8')
    p += 46 + length
  }
  return parts
}
/** Works out the count and length formulas with JavaScript, not with the calculator. */
const evaluate = (f) => Function('ROUNDUP', 'MAX', `return ${f}`)((x) => Math.ceil(x), Math.max)
const sheet = (sheets, name) => sheets.find((s) => s.name === name)
const text = (cell) => (cell && typeof cell === 'object' ? cell.v : cell)

test('column names and addresses', () => {
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA'])
  assert.equal(at(4, 2, true), '$C$5')
  assert.equal(on("It's", 'A1'), "'It''s'!A1")
})
test('the file is a readable zip, text stays text, and odd characters do no harm', async () => {
  const parts = unzip(await writeXlsx([{ name: 'A & B', widths: [10], rows: [['=1+1', 'a<b>&"\u0007'], [{ v: 2, f: '1+1' }, { v: 'x', url: 'https://example.com/?a=1&b=2' }, { v: 'y', url: 'file:///C:/x' }]] }], { title: 'T' }))
  const xml = parts['xl/worksheets/sheet1.xml']
  assert.ok(xml.includes('<t xml:space="preserve">=1+1</t>'), 'a text that looks like a formula is not one')
  assert.ok(xml.includes('a&lt;b&gt;&amp;&quot;</t>'))
  assert.ok(xml.includes('<f>1+1</f><v>2</v>'))
  assert.equal(xml.match(/<hyperlink /g).length, 1, 'a local file link is never written')
  assert.ok(parts['xl/worksheets/_rels/sheet1.xml.rels'].includes('a=1&amp;b=2'))
  await assert.rejects(writeXlsx([{ name: 'a/b', widths: [], rows: [] }], { title: '' }), /Not a sheet name/)
  await assert.rejects(writeXlsx([{ name: 'a', widths: [], rows: [[NaN]] }], { title: '' }), /not a number/)
})
test('the live formulas give the same bars and lengths as the calculator', () => {
  let n = 0
  for (const p of [footingExample(), frameDemo().project, questionDemo().project]) for (const m of calculate(p).members) for (const g of m.groups) {
    const { count, cut } = liveFormulas(g)
    if (g.count !== null) { assert.equal(evaluate(count), g.count, g.groupId); n++ }
    if (g.cutLengthMm !== null) assert.ok(Math.abs(evaluate(cut) - g.cutLengthMm) < 0.01, g.groupId)
  }
  assert.ok(n > 15)
  assert.equal(excelTerms('2 × 975 − 50'), '2*975-50')
  // One bar at each end of nothing is one bar: a zero distance must not become minus one space.
  assert.equal(evaluate(liveFormulas({ groupId: 'x', count: 1, cutLengthMm: null, steps: [{ quantity: 'Distance between end bars', numbers: '100 − 100' }, { quantity: 'Spaces', numbers: 'round up (0 / 150)' }] }).count), 1)
})
test('totals, gaps and estimates are shown for what they are', () => {
  const state = startReview(questionDemo().project)
  const sheets = boqSheets(state, options)
  const rows = sheet(sheets, 'Calculations').rows.slice(4)
  const { total } = calculate(state.project)
  assert.ok(Math.abs(rows.reduce((n, r) => n + (text(r[10]) ?? 0), 0) - total.knownKg) < 1e-9)
  const unknown = rows.filter((r) => text(r[11]) === 'Unknown')
  assert.deepEqual(unknown.map((r) => [text(r[0]), r[10]]), [['B2/bottom', null]], 'an unknown quantity is empty, never 0')
  assert.match(text(unknown[0][18]), /^MISSING/)
  assert.equal(text(unknown[0][12]), 'anchorage')
  assert.equal(rows.filter((r) => text(r[11]) === 'Estimated').length, 1)
  assert.equal(new Set(rows.map((r) => text(r[0]))).size, rows.length, 'line IDs are unique')
  assert.ok(rows.every((r) => /p\.\d/.test(text(r[16]))), 'every line names a sheet and a PDF page')
  assert.equal(sheet(sheets, 'Missing quantities').rows.length, 5)
  assert.match(text(sheet(sheets, 'Summary').rows[4][0]), /^DRAFT, NOT APPROVED\. INCOMPLETE/)
  assert.ok(sheet(sheets, 'Reconciliation').rows.slice(4).every((r) => text(r[4]) === 'OK'))
  assert.match(boqFileName(state), /-r0-draft\.xlsx$/)
})
test('every value has an evidence ID with its page, and links only where there is a web address', () => {
  const state = startReview(questionDemo().project)
  const values = sheet(boqSheets(state, options), 'Drawing references').rows.slice(4)
  assert.deepEqual(values.map((r) => r[0]), state.project.fields.map((f) => f.id))
  assert.equal(values[0][12].v, `#/evidence/${encodeURIComponent(state.project.fields[0].id)}`)
  const all = (o) => boqSheets(state, { ...options, ...o }).flatMap((s) => s.rows.flat()).filter((x) => x && typeof x === 'object')
  assert.equal(all({}).filter((x) => x.url).length, 0)
  assert.equal(all({ appUrl: 'http://localhost:5173/' }).filter((x) => x.url).length, 0, 'an address on this computer is no use to a reader')
  assert.ok(all({ appUrl: 'https://boq.example/app#/overview' }).filter((x) => x.url).every((x) => x.url.startsWith('https://boq.example/app#/')))
  const names = new Set(boqSheets(state, options).map((s) => s.name))
  for (const x of all({})) if (x.link) assert.ok(names.has(/^'(.*)'!/.exec(x.link)[1]), x.link)
})
test('a correction changes the next export and is in its history', () => {
  const state = startReview(questionDemo().project)
  const next = chooseOption(state, previewOption(state, 'question:lap', 'option-1'), { by: 'Test', at: options.at, role: 'engineer', basis: 'assumption', note: 'Agreed' })
  const [a, b] = [state, next].map((s) => boqSheets(s, options))
  const grand = (s) => text(sheet(s, 'Reconciliation').rows[4][1])
  assert.ok(grand(b) > grand(a))
  assert.equal(sheet(b, 'Revision history').rows[4][4].v, 'Agreed')
  assert.ok(sheet(b, 'Conflicts and review').rows.some((r) => text(r[0]) === 'lap' && text(r[3]) === 'Corrected'))
})
test('a project without beams, questions or gaps still gives a complete workbook', async () => {
  const state = startReview(footingExample())
  const sheets = boqSheets(state, options)
  assert.ok(!sheet(sheets, 'Beams'))
  assert.equal(text(sheet(sheets, 'Missing quantities').rows[4][0]), 'None')
  assert.ok(Math.abs(text(sheet(sheets, 'Reconciliation').rows[4][1]) - 199.28888888) < 1e-6)
  assert.ok(Object.keys(unzip(await boqWorkbook(state, options))).length > 10)
})

test('bar groups are counted by diameter, with a row for an unknown diameter, and each gap has one cause', () => {
  const state = startReview(questionDemo().project), sheets = boqSheets(state, { at: '2026-01-01T00:00:00Z' }), rows = sheet(sheets, 'By diameter').rows
  const from = rows.findIndex((r) => text(r[0]) === 'Bar groups by diameter'), table = rows.slice(from + 3), n = (r, i) => r[i].v
  const all = state.project && sheet(sheets, 'Calculations').rows.slice(4)
  const total = table.at(-1); assert.equal(n(total, 1), all.length); assert.equal(n(total, 2) + n(total, 3), all.length)
  assert.ok(table.some((r) => text(r[0]) === 'Unknown diameter'))
  for (const i of [1, 2, 3]) assert.equal(table.slice(0, -1).reduce((x, r) => x + n(r, i), 0), n(total, i))
  const gaps = gapsByCause(state.project); assert.equal(gaps.reduce((x, g) => x + g.groups, 0), n(total, 3))
})
test('a gap is never blamed on the drawing when the software did not find the value', () => {
  assert.equal(gapCause({ unresolved: [{ fieldId: null, input: 'Inner ties', reason: 'no calculation rule: detail not yet measured' }] }), 'rule')
  assert.equal(gapCause({ unresolved: [{ fieldId: 'x', input: 'rightSupportWidth', reason: 'the support is not known' }] }), 'support')
  assert.equal(gapCause({ unresolved: [{ fieldId: 'x', input: 'diameter', reason: 'No bar note was matched to this bar' }] }), 'reading')
  assert.doesNotMatch(JSON.stringify(boqSheets(startReview(questionDemo().project), { at: '2026-01-01T00:00:00Z' })), /drawings do not give enough/)
})
