// How far each value can be trusted, in words that never say more than was done (exception-based review, DEC-055).
// A sum that agrees shows that the arithmetic is right. It does not show that the drawing was read correctly.
import { isClosed, isVerified, type Field, type Project } from '../model/project.ts'
import { evaluate, type ReviewState } from './state.ts'

export const VALUE_STATUSES = ['human', 'accepted', 'corroborated', 'automatic', 'no-exception', 'estimated', 'review', 'insufficient'] as const
export type ValueStatus = (typeof VALUE_STATUSES)[number]
export const STATUS_NAME: Record<ValueStatus, string> = {
  human: 'Human verified', accepted: 'Accepted without individual verification', corroborated: 'Corroborated by independent evidence', automatic: 'Automatically checked',
  'no-exception': 'No exception detected', estimated: 'Estimated', review: 'Requires human review', insufficient: 'Insufficient evidence',
}
export const STATUS_MEANS: Record<ValueStatus, string> = {
  human: 'A named person compared it with the drawing',
  accepted: 'A named person approved the member and stated that this value was not compared',
  corroborated: 'A second printed place on the drawings gives the same value. No person has checked it',
  automatic: 'Read once by software. Its form, unit and use in the calculation passed. The reading itself can still be wrong',
  'no-exception': 'Read once by software, without a doubt. No finished calculation uses it, so nothing else tested it',
  estimated: 'The drawings do not give it. An assumption fills the gap',
  review: 'In doubt, in conflict, corrected without a check, or part of an open question',
  insufficient: 'Not known. The steel that needs it is not in the total',
}

const cache = new WeakMap<ReviewState, Map<string, ValueStatus>>()
/** One status for each value, the least certain that applies. */
export function valueStatuses(state: ReviewState): Map<string, ValueStatus> {
  let all = cache.get(state)
  if (!all) cache.set(state, (all = classify(state.project, new Set(state.approvals.flatMap((a) => a.unchecked?.fieldIds ?? [])))))
  return all
}
function classify(project: Project, accepted: Set<string>) {
  const asked = new Set((project.questions ?? []).filter((q) => !isClosed(q)).flatMap((q) => q.fieldIds))
  const used = new Set(evaluate(project).estimate.members.flatMap((m) => m.groups).filter((g) => g.kg !== null).flatMap((g) => g.inputs.map((i) => i.fieldId)))
  const of = (f: Field): ValueStatus =>
    f.value === null ? 'insufficient' : f.gapFill !== undefined || f.check?.basis === 'assumption' ? 'estimated' : isVerified(f) ? 'human'
      : asked.has(f.id) || !isUndoubted(f) ? 'review' : accepted.has(f.id) ? 'accepted' : f.agreesWith ? 'corroborated' : used.has(f.id) ? 'automatic' : 'no-exception'
  return new Map(project.fields.map((f) => [f.id, of(f)]))
}
/** Read by software without a doubt. Only such a value may be accepted without an individual check. */
export const isUndoubted = (f: Pick<Field, 'status' | 'issue' | 'failedChecks' | 'gapFill'>) => (f.status === 'extracted' || f.status === 'cross-checked') && f.issue === undefined && !f.failedChecks.length && f.gapFill === undefined

export const statusRows = (state: ReviewState) => {
  const counts = new Map<ValueStatus, number>()
  for (const s of valueStatuses(state).values()) counts.set(s, (counts.get(s) ?? 0) + 1)
  return VALUE_STATUSES.flatMap((s) => (counts.has(s) ? [{ status: s, values: counts.get(s)! }] : []))
}
