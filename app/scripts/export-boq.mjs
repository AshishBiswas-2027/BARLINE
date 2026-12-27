// Writes the BOQ workbook of a project file, with the same code as the export button.
// Usage: node --experimental-strip-types scripts/export-boq.mjs <project.json | demo name> <out.xlsx> [checks.json]
// checks.json: [{ name, result, detail }] for checks that ran outside the app. Prints counts only.
import { count } from './quiet.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { boqSheets, boqWorkbook } from '../src/export/boq.ts'
import { startReview } from '../src/review/state.ts'
import { DEMOS } from '../src/synthetic/demos.ts'

const [from, to, checks] = process.argv.slice(2)
const project = DEMOS[from]?.make().project ?? JSON.parse(readFileSync(from, 'utf8'))
const state = startReview(project)
const options = { at: new Date().toISOString(), outside: checks ? JSON.parse(readFileSync(checks, 'utf8')) : [] }
const file = await boqWorkbook(state, options)
writeFileSync(to, file)
const cells = boqSheets(state, options).flatMap((s) => s.rows.flat())
console.log('sheets written, with formulas', count(cells.filter((x) => x && typeof x === 'object' && x.f !== undefined)), 'and links', count(cells.filter((x) => x && typeof x === 'object' && (x.link || x.url))))
