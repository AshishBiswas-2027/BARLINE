// What a correct answer looks like for each kind of value. Every entry field in the app is built from this, and every correction is
// tested against it, so a value can never be typed in a form that the calculation cannot use.
import type { Field, Project, Value } from '../model/project.ts'
import { parseCount, parseMm } from '../engine/units.ts'

export type FormKind = 'length' | 'spacing' | 'diameter' | 'count' | 'sets' | 'note'
export type Form = { kind: FormKind; /** What to type, shown under the field. */ hint: string; /** What went wrong, and how to enter it. */ error: string; /** Bar sizes to choose from. */ sizes?: number[] }
/** Bar sizes without a mass table: the usual sizes of the invented examples. */
const USUAL = [6, 8, 10, 12, 16, 20, 25, 28, 32, 36, 40]
/** "3+1" in a column schedule: closed tie sets, then single links. */
export const SETS = /^\s*(\d+)\s*\+\s*(\d+)\s*$/
export const setsOf = (value: Value | null): { sets: number; links: number } | null => { const m = SETS.exec(String(value ?? '')); return m ? { sets: Number(m[1]), links: Number(m[2]) } : null }

export function formOf(project: Pick<Project, 'massTable'>, f: Pick<Field, 'name' | 'unit'>): Form {
  if (f.unit === 'nos') return { kind: 'count', hint: 'A whole number.', error: 'Enter a whole number of 1 or more, without a unit' }
  if (f.unit === 'mm') {
    if (/diameter\d*$/i.test(f.name) && f.name !== 'sectionDiameter') return { kind: 'diameter', sizes: project.massTable ? Object.keys(project.massTable.kgPerM).map(Number).sort((a, b) => a - b) : USUAL, hint: 'The bar size as written on the drawing.', error: 'Choose one of the bar sizes in the list' }
    if (/spacing$/i.test(f.name)) return { kind: 'spacing', hint: 'Centre to centre of the bars. Millimetres, or with a unit: 150, 150 mm or 0.15 m.', error: 'Enter a length such as 150, 150 mm or 0.15 m' }
    return { kind: 'length', hint: 'Millimetres, or with a unit: 2400, 2400 mm or 2.4 m.', error: 'Enter a length such as 150, 150 mm or 0.15 m' }
  }
  if (f.name === 'ringSets') return { kind: 'sets', hint: 'As in the schedule: the closed tie sets, outer tie included, and the single links.', error: 'Enter both numbers: closed tie sets and single links, for example 3 and 1' }
  return { kind: 'note', hint: 'The note exactly as it is written on the drawing.', error: 'Enter the note' }
}
/** The value behind a typed text, or null when it does not fit the form. */
export function readEntry(project: Pick<Project, 'massTable'>, f: Pick<Field, 'name' | 'unit'>, text: string): Value | null {
  const form = formOf(project, f)
  if (form.kind === 'count') { const n = parseCount(text); return n !== null && n > 0 ? n : null }
  if (form.kind === 'diameter') { const d = parseMm(text); return d !== null && form.sizes!.includes(d) ? d : null }
  if (form.kind === 'length' || form.kind === 'spacing') { const n = parseMm(text); return n !== null && (form.kind === 'length' || n > 0) ? n : null }
  if (form.kind === 'sets') { const s = setsOf(text); return s && s.sets > 0 ? `${s.sets}+${s.links}` : null }
  return text.trim() || null
}
