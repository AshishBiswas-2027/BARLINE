// A person may accept an unusual quantity with a reason (F002, TST-204). It changes no value and checks none; it only answers the
// question “is this difference right?”. The answer holds as long as the member and its comparison stay as they were (TST-306).
import { approvalBasis, record, ReviewError, type Judgement, type ReviewState, type Who } from './state.ts'
import { unusualSpans, type Unusual } from './unusual.ts'

const basisOf = (state: ReviewState, u: Unusual) => `${u.times.toFixed(1)}|${approvalBasis(state.project, u.memberId)}`
export type Judged = { judgement: Judgement; holds: boolean }
/** The last judgement on a member, and whether it still fits what is there now. */
export function judgedUnusual(state: ReviewState, u: Unusual): Judged | null {
  const judgement = state.judged?.find((j) => j.memberId === u.memberId)
  return judgement ? { judgement, holds: judgement.basis === basisOf(state, u) } : null
}
/** Unusual members nobody has judged as they are now. */
export const openUnusual = (state: ReviewState) => (unusualSpans(state.project) ?? []).filter((u) => !judgedUnusual(state, u)?.holds)

export function acceptUnusual(state: ReviewState, memberId: string, who: Who & { reason: string }): ReviewState {
  const u = (unusualSpans(state.project) ?? []).find((x) => x.memberId === memberId)
  if (!u) throw new ReviewError('invalid', `${memberId} is not unusual now, so there is nothing to accept`)
  if (judgedUnusual(state, u)?.holds) throw new ReviewError('invalid', 'This was already accepted')
  if (!who.reason.trim()) throw new ReviewError('invalid', 'Say why the difference is right')
  const next = record(state, { ...who, action: 'judge', about: memberId }, [])
  return { ...next, judged: [...(state.judged ?? []).filter((j) => j.memberId !== memberId), { memberId, by: who.by, at: who.at, reason: who.reason.trim(), revision: next.revision, basis: basisOf(state, u) }] }
}
/** Takes the acceptance back, so that the question is asked again. The history keeps both entries. */
export function reopenUnusual(state: ReviewState, memberId: string, who: Who & { reason: string }): ReviewState {
  if (!state.judged?.some((j) => j.memberId === memberId)) throw new ReviewError('invalid', 'There is no acceptance to take back')
  return { ...record(state, { ...who, action: 'judge', about: memberId }, []), judged: state.judged.filter((j) => j.memberId !== memberId) }
}
