// The estimate as IS 1200 (Part 8):1993 words it (REF-04). The calculator's own values are never changed; this is a
// second view beside them. Which length is rounded and what a "category" is are our readings, so results stay provisional.
import type { Estimate } from './calculate.ts'
import type { Member } from '../model/project.ts'

/** Clause 3.5.1: reinforcement lengths to the nearest 5 mm. */
export const LENGTH_STEP_MM = 5
/** Clause 3.7.1: final mass of each category to the nearest 1 kg. */
export const MASS_STEP_KG = 1

/** Nearest step, an exact half going up (the clause does not say). The small addition absorbs binary rounding. */
const nearest = (value: number, step: number) => Math.round(value / step + 1e-9) * step
export const measuredLengthMm = (rawMm: number) => nearest(rawMm, LENGTH_STEP_MM)

/** Footings, columns and beams by bar diameter is the reporting convention Ashish accepted provisionally (DEC-026). */
export type CategoryBy = 'diameter' | 'member-kind-and-diameter'
export type ReportRow = {
  kind: Member['kind'] | null
  diameterMm: number
  /** Geometry, unrounded. */
  rawLengthM: number
  rawKg: number
  /** Each bar's cutting length taken to 5 mm, then multiplied by the number of bars. */
  measuredLengthM: number
  measuredKg: number
  /** measuredKg to the nearest 1 kg. */
  reportKg: number
}
export type MeasuredReport = {
  categoryBy: CategoryBy
  rows: ReportRow[]
  rawKg: number
  measuredKg: number
  /** Sum of the rows' reportKg, so that the printed rows add up to the printed total. */
  reportKg: number
  complete: boolean
  provisional: true
}

export function measure(estimate: Estimate, categoryBy: CategoryBy = 'member-kind-and-diameter'): MeasuredReport {
  const rows = new Map<string, ReportRow>()
  for (const member of estimate.members) {
    for (const g of member.groups) {
      // Unresolved groups and bars counted elsewhere have no length of their own.
      if (g.kg === null || g.count === null || g.cutLengthMm === null || g.kgPerM === null || g.totalLengthM === null || g.diameterMm === null) continue
      const kind = categoryBy === 'diameter' ? null : member.kind
      const key = `${kind ?? ''}|${g.diameterMm}`
      const row = rows.get(key) ?? { kind, diameterMm: g.diameterMm, rawLengthM: 0, rawKg: 0, measuredLengthM: 0, measuredKg: 0, reportKg: 0 }
      const lengthM = (g.count * measuredLengthMm(g.cutLengthMm)) / 1000
      row.rawLengthM += g.totalLengthM
      row.rawKg += g.kg
      row.measuredLengthM += lengthM
      row.measuredKg += lengthM * g.kgPerM
      rows.set(key, row)
    }
  }
  const list = [...rows.values()].sort((a, b) => (a.kind ?? '').localeCompare(b.kind ?? '') || a.diameterMm - b.diameterMm)
  for (const row of list) row.reportKg = nearest(row.measuredKg, MASS_STEP_KG)
  const sum = (key: 'rawKg' | 'measuredKg' | 'reportKg') => list.reduce((total, r) => total + r[key], 0)
  return { categoryBy, rows: list, rawKg: sum('rawKg'), measuredKg: sum('measuredKg'), reportKg: sum('reportKg'), complete: estimate.total.complete, provisional: true }
}
