// Answers to review questions. The effect of an alternative is always worked out from the present project, on a copy.
import type { Field, Option, Project, Question } from '../model/project.ts'
import { isClosed, validateProject } from '../model/project.ts'
import { calculate, ENGINE_VERSION } from '../engine/calculate.ts'
import { arrangedGroups, arrangementOf, SHAPES, type Choice } from './arrangement.ts'
import { applyChanges, evaluate, impactOf, record, ReviewError, type Change, type Impact, type ReviewState, type Who } from './state.ts'

export type Role = 'estimator' | 'engineer'
export type Answer = Who & { role: Role; basis: 'drawing' | 'assumption'; note: string }

export const findQuestion = (project: Project, id: string): Question => {
  const q = project.questions?.find((x) => x.id === id)
  if (!q) throw new ReviewError('invalid', `unknown question ${id}`)
  return q
}
const optionOf = (q: Question, id: string): Option => {
  const o = q.options.find((x) => x.id === id)
  if (!o) throw new ReviewError('invalid', `unknown alternative ${id}`)
  return o
}

/** The records an alternative replaces. Values it sets become corrections: they still wait for a person's check. */
export function optionChanges(project: Project, option: Option): Change[] {
  if (!option.effect) throw new ReviewError('invalid', option.note ?? 'The steel of this alternative cannot be calculated from what is known')
  const { fields, groups, without, outOfScope = [] } = option.effect
  const byId = new Map(project.fields.map((f) => [f.id, f]))
  const changes: Change[] = []
  for (const { id, value } of fields) {
    const before = byId.get(id)
    if (!before || before.value === value) continue
    const { check: _check, gapFill: _gap, gapSupport: _support, ...rest } = before
    const after: Field = { ...rest, value, status: 'corrected', issue: 'assumption', failedChecks: [], evidenceGap: rest.evidenceGap ?? 'Taken from the chosen alternative', readings: [...before.readings, { method: 'human', version: ENGINE_VERSION, raw: `Chosen alternative: ${option.label}`, value }] }
    changes.push({ list: 'fields', before, after })
  }
  const present = new Map(project.groups.map((g) => [g.id, g]))
  for (const g of groups) if (JSON.stringify(present.get(g.id)) !== JSON.stringify(g)) changes.push({ list: 'groups', before: present.get(g.id) ?? null, after: g })
  // The values of a removed bar group go with it; without their group they would belong to nothing.
  const gone = new Set(without.filter((id) => present.has(id)))
  for (const before of project.fields) if (gone.has(before.owner) || gone.has(byId.get(before.overrides ?? '')?.owner ?? '')) changes.push({ list: 'fields', before, after: null })
  for (const id of gone) changes.push({ list: 'groups', before: present.get(id)!, after: null })
  for (const m of project.members) if (outOfScope.includes(m.id) && m.inScope) changes.push({ list: 'members', before: m, after: { ...m, inScope: false } })
  return changes
}

export type OptionEffect = { option: Option; differenceKg: number | null; members: number }
const effects = new WeakMap<Project, Map<string, OptionEffect[]>>()
/** What each alternative does to the total. null = cannot be calculated, which is never the same as no effect. */
export function optionEffects(project: Project, q: Question): OptionEffect[] {
  let known = effects.get(project)
  if (!known) effects.set(project, (known = new Map()))
  let list = known.get(q.id)
  if (!list) known.set(q.id, (list = q.options.map((option) => {
    if (!option.effect) return { option, differenceKg: null, members: q.memberIds.length }
    const base = evaluate(project).estimate
    const changes = optionChanges(project, option)
    // Only members that use a changed record are worked out again; the rest cannot change.
    const touched = new Set(changes.flatMap((c) => [(c.after ?? c.before)!.id, ...(c.list === 'groups' ? [(c.after ?? c.before)!.owner] : [])]))
    const typeOf = new Map(project.members.map((m) => [m.id, m.typeId]))
    const uses = new Set(base.members.filter((m) => touched.has(m.memberId) || touched.has(typeOf.get(m.memberId)!) || m.groups.some((g) => touched.has(g.groupId) || g.inputs.some((i) => touched.has(i.fieldId)) || g.unresolved.some((u) => u.fieldId !== null && touched.has(u.fieldId)))).map((m) => m.memberId))
    const changed = applyChanges(project, changes)
    const trial = calculate({ ...changed, members: changed.members.map((m) => (uses.has(m.id) ? m : { ...m, inScope: false })) })
    const before = base.members.reduce((kg, m) => kg + (uses.has(m.memberId) ? m.knownKg : 0), 0)
    const after = new Map(trial.members.map((m) => [m.memberId, m.knownKg]))
    return { option, differenceKg: trial.total.knownKg - before, members: base.members.filter((m) => uses.has(m.memberId) && Math.abs((after.get(m.memberId) ?? 0) - m.knownKg) > 1e-9).length }
  })))
  return list
}

/** Bar groups of the question that have no mass, and the ones whose mass rests on a filled gap. */
export function questionSteel(project: Project, q: Question) {
  const own = new Set(q.groupIds)
  const groups = evaluate(project).estimate.members.flatMap((m) => m.groups).filter((g) => own.has(g.groupId))
  const estimated = groups.filter((g) => g.kg !== null && g.estimated.length)
  return { missing: groups.filter((g) => g.kg === null).map((g) => g.groupId), estimated: estimated.map((g) => g.groupId), estimatedKg: estimated.reduce((kg, g) => kg + g.kg!, 0) }
}

export type OptionPreview = Impact & { questionId: string; optionId: string }
export function previewOption(state: ReviewState, questionId: string, optionId: string): OptionPreview {
  const changes = optionChanges(state.project, optionOf(findQuestion(state.project, questionId), optionId))
  const project = applyChanges(state.project, changes)
  // What cannot be saved must not be offered as a preview either.
  const problems = validateProject(project)
  if (problems.length) throw new ReviewError('invalid', `This alternative does not fit the present project (${problems[0]}). Correct the values one by one instead`)
  return { ...impactOf(state, project), questionId, optionId }
}

const closing = (q: Question, a: Answer, status: 'CONFIRMED' | 'CORRECTED', option?: string): Question => ({ ...q, status, resolution: { by: a.by, at: a.at, role: a.role, basis: a.basis, note: a.note.trim(), ...(option ? { option } : {}) } })
const reasoned = (note: string) => { if (!note.trim()) throw new ReviewError('invalid', 'Say what you compared, or why this is accepted'); return note.trim() }

/** Uses another reading. The question closes as corrected; the values it set still need their own check. */
export function chooseOption(state: ReviewState, preview: OptionPreview, a: Answer): ReviewState {
  if (preview.baseRevision !== state.revision) throw new ReviewError('stale', 'The estimate changed after this preview. Preview the alternative again.')
  const q = findQuestion(state.project, preview.questionId)
  const changes = optionChanges(state.project, optionOf(q, preview.optionId))
  return record(state, { by: a.by, at: a.at, action: 'question', reason: reasoned(a.note), ...(a.basis === 'assumption' ? { assumption: a.note.trim() } : { evidence: q.evidence }) }, [...changes, { list: 'questions', before: q, after: closing(q, a, 'CORRECTED', preview.optionId) }])
}

/** What stops the present reading being accepted, or null. */
export function confirmBlocker(project: Project, q: Question): string | null {
  const { missing } = questionSteel(project, q)
  const unknown = q.fieldIds.filter((id) => project.fields.find((f) => f.id === id)?.value === null)
  if (missing.length) return `${missing.length} bar ${missing.length === 1 ? 'group has' : 'groups have'} no quantity yet, so there is nothing to accept. Enter the missing values, set the question aside, or ask the engineer`
  return unknown.length ? 'A value is still unknown. Enter it first' : null
}
/** Accepts the present reading, and with it the values the question settles. This checks data; it approves no quantity. */
export function confirmQuestion(state: ReviewState, id: string, a: Answer): ReviewState {
  const q = findQuestion(state.project, id)
  if (isClosed(q)) throw new ReviewError('invalid', 'This question is already answered')
  const blocked = confirmBlocker(state.project, q)
  if (blocked) throw new ReviewError('invalid', blocked)
  const note = reasoned(a.note)
  const own = new Set(q.fieldIds)
  const checks = state.project.fields.filter((f) => own.has(f.id) && f.status !== 'verified').map((before): Change => {
    const { issue: _issue, ...rest } = before
    return { list: 'fields', before, after: { ...rest, status: 'verified', check: { by: a.by, at: a.at, basis: a.basis, note } } }
  })
  return record(state, { by: a.by, at: a.at, action: 'question', reason: note, ...(a.basis === 'assumption' ? { assumption: note } : { evidence: q.evidence }) }, [...checks, { list: 'questions', before: q, after: closing(q, a, 'CONFIRMED') }])
}

/** Looked at, and not settled: the drawings do not show it, or the calculator cannot measure it. It stays open and keeps blocking approval. */
export function recordFinding(state: ReviewState, id: string, why: Who & { reason: string }): ReviewState {
  const before = findQuestion(state.project, id)
  if (isClosed(before)) throw new ReviewError('invalid', 'This question is already answered. Open it again first')
  const note = why.reason.trim()
  if (!note) throw new ReviewError('invalid', 'Say what you looked at and what is missing')
  return record(state, { ...why, action: 'question' }, [{ list: 'questions', before, after: { ...before, status: 'MISSING_INFORMATION', finding: { by: why.by, at: why.at, note } } }])
}

export type ArrangementPreview = Impact & { questionId: string; choice: Choice; assumed: string | null }
function arrangementChanges(project: Project, q: Question, choice: Choice, assumed: string | null): Change[] {
  const a = arrangementOf(project, q)
  if (!a) throw new ReviewError('invalid', 'This question does not wait for a tie arrangement')
  let made: ReturnType<typeof arrangedGroups>
  try { made = arrangedGroups(project, a, choice, assumed) } catch (e) { throw new ReviewError('invalid', (e as Error).message) }
  const byId = new Map(project.groups.map((g) => [g.id, g]))
  return [...made.gone.map((id): Change => ({ list: 'groups', before: byId.get(id)!, after: null })), ...made.fields.map((after): Change => ({ list: 'fields', before: null, after })), ...made.groups.map((after): Change => ({ list: 'groups', before: null, after }))]
}
/** What a tie arrangement does to the steel, on a copy. An assumed shape gives an estimate, never a drawing fact. */
export function previewArrangement(state: ReviewState, questionId: string, choice: Choice, assumed: string | null = null): ArrangementPreview {
  const changes = arrangementChanges(state.project, findQuestion(state.project, questionId), choice, assumed)
  return { ...impactOf(state, applyChanges(state.project, changes)), questionId, choice, assumed }
}
/** Saves the arrangement and closes the question. The ties still depend on their size, spacing and cover, which keep their own checks. */
export function chooseArrangement(state: ReviewState, preview: ArrangementPreview, a: Answer): ReviewState {
  if (preview.baseRevision !== state.revision) throw new ReviewError('stale', 'The estimate changed after this preview. Preview the arrangement again.')
  const q = findQuestion(state.project, preview.questionId)
  const note = reasoned(a.note)
  const changes = arrangementChanges(state.project, q, preview.choice, a.basis === 'assumption' ? `Tie arrangement assumed: ${note}` : null)
  const made = changes.flatMap((c) => (c.list === 'groups' && c.after ? [c.after.id] : []))
  const closed = { ...closing(q, a, 'CORRECTED'), groupIds: [...q.groupIds.filter((id) => !changes.some((c) => c.list === 'groups' && !c.after && c.before!.id === id)), ...made] }
  return record(state, { by: a.by, at: a.at, action: 'question', reason: `${SHAPES[preview.choice.inner].name}, ${preview.choice.long} bars on the long face and ${preview.choice.short} on the short face. ${note}`, ...(a.basis === 'assumption' ? { assumption: note } : { evidence: q.evidence }) }, [...changes, { list: 'questions', before: q, after: closed }])
}

/** Leaves the question open on purpose, or opens an answered one again. Nothing is sent to anyone. */
export function parkQuestion(state: ReviewState, id: string, status: 'DEFERRED' | 'ENGINEER_CLARIFICATION' | 'NEEDS_REVIEW', why: Who & { reason: string }): ReviewState {
  const before = findQuestion(state.project, id)
  if (before.status === status) throw new ReviewError('invalid', 'The question already has this status')
  const { resolution: _answer, ...rest } = before
  return record(state, { ...why, action: 'question' }, [{ list: 'questions', before, after: { ...rest, status } }])
}
/** Every entry that touched this question, newest first. */
export const questionHistory = (state: ReviewState, id: string) => state.revisions.filter((r) => r.changes.some((c) => c.list === 'questions' && (c.after ?? c.before)!.id === id)).reverse()
