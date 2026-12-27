// The review history as structured feedback: what was read, what a person made of it, and what it did to the steel.
// It is made from the history on request and stays on this computer. Nothing is trained and nothing is sent.
import type { Reading, Value } from '../model/project.ts'
import type { ReviewState, Revision } from './state.ts'

/** Machine readings are never feedback by themselves; they stand inside each record as the reading that was judged. */
export type FeedbackSource = 'human-reviewed' | 'engineer-confirmed' | 'automatic'
export type FeedbackRecord = {
  revision: number
  action: Revision['action']
  source: FeedbackSource
  by: string
  at: string
  reason: string
  assumption?: string
  questionId?: string
  category?: string
  answer?: string
  values: { fieldId: string; name: string; before: Value | null; after: Value | null; firstReading: Reading | null; doubts: string[]; estimatedBefore: boolean }[]
  kgBefore: number
  kgAfter: number
  /** Taken back later. Kept, because a withdrawn answer is information too. */
  undone: boolean
}
const JUDGES = new Set<Revision['action']>(['correct', 'verify', 'question', 'link', 'cross-check', 'set-aside', 'undo'])

export function feedbackRecords(state: ReviewState): FeedbackRecord[] {
  const taken = new Set(state.revisions.map((r) => r.undoes))
  return state.revisions.filter((r) => JUDGES.has(r.action)).map((r) => {
    const change = r.changes.find((c) => c.list === 'questions')
    const q = change?.list === 'questions' ? change.after ?? change.before : undefined
    return {
      revision: r.id, action: r.action, by: r.by, at: r.at, reason: r.reason, ...(r.assumption ? { assumption: r.assumption } : {}),
      source: r.action === 'cross-check' ? 'automatic' : q?.resolution?.role === 'engineer' && r.action === 'question' ? 'engineer-confirmed' : 'human-reviewed',
      ...(q ? { questionId: q.id, category: q.category, answer: q.resolution?.option ? q.options.find((o) => o.id === q.resolution!.option)?.label ?? q.status : q.status } : {}),
      values: r.changes.flatMap((c) => {
        if (c.list !== 'fields') return []
        const f = (c.after ?? c.before)!
        return [{ fieldId: f.id, name: f.name, before: c.before?.value ?? null, after: c.after?.value ?? null, firstReading: f.readings[0] ?? null, doubts: c.before?.failedChecks ?? [], estimatedBefore: !!c.before?.gapFill }]
      }),
      kgBefore: r.before.knownKg, kgAfter: r.after.knownKg, undone: taken.has(r.id),
    }
  })
}
