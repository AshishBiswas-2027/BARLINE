// How well the estimated steel is supported (DEC-052). Every bar group has one class, so no kg is counted twice.
import { evaluate } from './state.ts'
import { SUPPORT, type EstimateSupport, type Project } from '../model/project.ts'
import type { GroupResult } from '../engine/calculate.ts'

export const SUPPORT_NAME: Record<EstimateSupport, string> = { tested: 'Tested pattern', weak: 'Weakly supported', untestable: 'Cannot be tested here' }
export const SUPPORT_TEXT: Record<EstimateSupport, string> = {
  tested: 'The pattern held in a test on beams of this drawing set. It can still be wrong for one beam',
  weak: 'Tested with few cases, or with a mixed result',
  untestable: 'Rests on an assumption that these drawings can neither show nor refute',
}

/** The class of one estimated bar group: its least supported assumption. An assumption without a recorded class counts as untestable. null: not estimated. */
export function supportOf(project: Project, g: Pick<GroupResult, 'groupId' | 'kg' | 'estimated' | 'inputs'>): EstimateSupport | null {
  if (g.kg === null || !g.estimated.length) return null
  const { fields, rules } = indexOf(project)
  const rule = rules.get(g.groupId)
  const all = [...(rule?.estimate ? [rule.estimateSupport] : []), ...g.inputs.flatMap((i) => { const f = fields.get(i.fieldId); return f?.gapFill ? [f.gapSupport] : [] })]
  return SUPPORT[Math.max(...(all.length ? all : [undefined]).map((s) => SUPPORT.indexOf(s ?? 'untestable')))]
}
type Index = { fields: Map<string, Project['fields'][number]>; rules: Map<string, Project['groups'][number]['rule']> }
const indexes = new WeakMap<Project, Index>()
function indexOf(project: Project): Index {
  let i = indexes.get(project)
  if (!i) indexes.set(project, (i = { fields: new Map(project.fields.map((f) => [f.id, f])), rules: new Map(project.groups.map((g) => [g.id, g.rule])) }))
  return i
}

export type SupportRow = { support: EstimateSupport; groups: number; kg: number; members: string[] }
/** Estimated steel by class. The rows add up to the estimated part of the total. */
export function estimatesBySupport(project: Project, memberId?: string): SupportRow[] {
  const rows = SUPPORT.map((support): SupportRow => ({ support, groups: 0, kg: 0, members: [] }))
  for (const m of evaluate(project).estimate.members) if (!memberId || m.memberId === memberId) for (const g of m.groups) {
    const s = supportOf(project, g)
    if (!s) continue
    const row = rows[SUPPORT.indexOf(s)]
    row.groups++
    row.kg += g.kg!
    if (row.members.at(-1) !== m.memberId) row.members.push(m.memberId)
  }
  return rows.filter((r) => r.groups)
}
/** Bar groups without any quantity. Kept apart from the estimates: their weight is unknown, not zero. */
export const missingGroups = (project: Project) => evaluate(project).estimate.members.flatMap((m) => m.groups.filter((g) => g.kg === null).map((g) => ({ memberId: m.memberId, group: g })))

/** Why a bar group has no quantity. A value the software did not find is not proof that the drawing leaves it out (P009E2). */
export type GapCause = 'rule' | 'support' | 'reading'
export const GAP_NAME: Record<GapCause, string> = { rule: 'No measuring rule for this shape', support: 'Waits for another member', reading: 'Not found or not readable by the software' }
export const GAP_TEXT: Record<GapCause, string> = {
  rule: 'The bars are noted, but this calculator cannot measure how they run',
  support: 'The size of the member it rests on is not known',
  reading: 'The value may stand on the drawing; the search did not find it or could not read it',
}
export const GAP_NEXT: Record<GapCause, string> = {
  rule: 'Choose the shape seen in the cross-section, or have the engineer state how the bars run', support: 'Give the size of the supporting member, or ask for it', reading: 'Open the marked place in the app and enter the value, or ask for the information',
}
/** One cause for each group: a missing rule first, because no reading can settle it. */
export const gapCause = (g: Pick<GroupResult, 'unresolved'>): GapCause =>
  g.unresolved.some((u) => /no calculation rule/i.test(u.reason)) ? 'rule' : g.unresolved.length > 0 && g.unresolved.every((u) => /SupportWidth$/.test(u.input)) ? 'support' : 'reading'
/** Missing groups by cause. The rows add up to all groups without a quantity. */
export const gapsByCause = (project: Project) => (['rule', 'support', 'reading'] as const).map((cause) => ({ cause, groups: missingGroups(project).filter((m) => gapCause(m.group) === cause).length })).filter((r) => r.groups)
