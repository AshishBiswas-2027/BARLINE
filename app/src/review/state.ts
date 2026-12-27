// Corrections, checks, approvals and history. Every function takes a state and returns a new one; nothing is edited in place.
// So cancelling a preview means simply not committing it.
import type { Box, Check, Field, Group, Link, Member, Project, Question } from '../model/project.ts'
import { isClosed, isVerified, typeChain, validateProject } from '../model/project.ts'
import { calculate, ENGINE_VERSION, groupsOf, massBasis, type Estimate, type Sum } from '../engine/calculate.ts'
import { checkStructure, steelLinks, type StructureFinding } from '../engine/structure.ts'
import { formOf, readEntry } from './forms.ts'
import { isUndoubted } from './status.ts'

export type ErrorCode = 'invalid' | 'stale' | 'blocked'
export class ReviewError extends Error {
  code: ErrorCode
  blockers: Blocker[]
  constructor(code: ErrorCode, message: string, blockers: Blocker[] = []) {
    super(message)
    this.code = code
    this.blockers = blockers
  }
}

export type Who = { by: string; at: string }
/** unchecked: nothing is in doubt, only nobody has compared it with the drawing. A person may accept that by name; any other blocker must be solved. */
export type Blocker = { memberId: string; fieldId: string | null; reason: string; unchecked?: true }
/** `basis` is everything the approved number depended on. If it changes, the approval no longer applies. */
export type Approval = Who & { memberId: string; revision: number; kg: number; note: string; basis: string; /** What the person accepted without an individual check. Missing: everything was checked. */ unchecked?: { fieldIds: string[]; linkIds: string[] } }
/** before null: a new record. after null: the record is taken out, which only an alternative reading or an undo does. */
type Swap<L extends string, T> = { list: L; before: T | null; after: T } | { list: L; before: T; after: null }
/** at: the row a removed record had, so that putting it back restores the order too. */
export type Change = (Swap<'fields', Field> | Swap<'links', Link> | Swap<'groups', Group> | Swap<'questions', Question> | Swap<'members', Member>) & { at?: number }
export type Revision = Who & {
  id: number
  action: 'correct' | 'verify' | 'cross-check' | 'set-aside' | 'link' | 'approve' | 'member-list' | 'recheck' | 'question' | 'undo' | 'judge'
  reason: string
  evidence: Box[]
  assumption?: string
  /** Old and new records in full, so the original reading is never lost. */
  changes: Change[]
  before: Sum
  after: Sum
  /** The revision this one reversed. */
  undoes?: number
  /** The member an entry is about, when it changes no record. */
  about?: string
  approved: string[]
  withdrawn: Approval[]
  openFindings: string[]
  engineVersion: string
}
/** A named person accepted an unusual quantity as right. `basis`: what it rested on; if that changes, the question is open again. */
export type Judgement = Who & { memberId: string; reason: string; revision: number; basis: string }
export type ReviewState = {
  project: Project
  /** Equals revisions.length. */
  revision: number
  revisions: Revision[]
  approvals: Approval[]
  /** A person confirmed that no in-scope member is missing or repeated. */
  memberList: (Who & { basis: string }) | null
  /** Missing in reviews saved before this existed. */
  judged?: Judgement[]
}

/** Storage for S2B. save must write state in one transaction and reject if the stored revision is not expectedRevision. */
export interface ReviewStore {
  load(): Promise<unknown>
  save(state: ReviewState, expectedRevision: number | null): Promise<void>
}

type Evaluation = { estimate: Estimate; findings: StructureFinding[] }
const cache = new WeakMap<Project, Evaluation>()
/** Full recalculation, remembered per project object. Safe because projects are never edited in place. */
export function evaluate(project: Project): Evaluation {
  let e = cache.get(project)
  if (!e) cache.set(project, (e = { estimate: calculate(project), findings: checkStructure(project) }))
  return e
}

const memberListBasis = (p: Project) => JSON.stringify(p.members.filter((m) => m.inScope).map((m) => [m.id, m.kind, m.typeId, m.place]).sort())

export function approvalBasis(project: Project, memberId: string): string {
  const result = evaluate(project).estimate.members.find((m) => m.memberId === memberId)
  if (!result) return ''
  const rules = new Map(project.groups.map((g) => [g.id, g.rule]))
  return JSON.stringify([
    massBasis(project).name,
    result.groups.map((g) => [g.groupId, rules.get(g.groupId), g.countedIn, g.kg, g.assumptions, g.evidence, g.inputs.map((i) => [i.fieldId, i.value, i.evidence])]),
    steelLinks(project, memberId).map((l) => [l.id, l.to]),
  ])
}

/** Everything that stops this member's quantity being approved, by name. */
export function approvalBlockers(project: Project, memberId: string): Blocker[] {
  const { estimate, findings } = evaluate(project)
  const result = estimate.members.find((m) => m.memberId === memberId)
  const member = project.members.find((m) => m.id === memberId)
  if (!result || !member) return [{ memberId, fieldId: null, reason: 'not an in-scope member' }]
  const blockers = new Map<string, Blocker>()
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const add = (fieldId: string | null, reason: string, open = false) => {
    const key = fieldId ?? reason
    if (!blockers.has(key)) blockers.set(key, { memberId, fieldId, reason, ...(open && isUndoubted(fields.get(fieldId!)!) ? { unchecked: true as const } : {}) })
  }
  for (const u of result.unresolved) add(u.fieldId, `${u.input}: ${u.reason}`)
  for (const i of result.groups.flatMap((g) => g.inputs)) if (!isVerified(i)) add(i.fieldId, `${i.name}: ${i.status}, not verified`, true)
  // Blocking fields the calculation does not use yet, such as an unknown detail.
  const owners = new Set([memberId, ...typeChain(project, member.typeId), ...groupsOf(project, member).map((g) => g.id)])
  const own = project.fields.filter((f) => owners.has(f.owner))
  const replaced = new Set(own.map((f) => f.overrides))
  for (const f of own) if (f.blocking && !isVerified(f) && !replaced.has(f.id)) add(f.id, `${f.name}: ${f.status}, not verified`, f.value !== null)
  if (!estimate.massBasis.verified) add(null, `mass per metre: ${estimate.massBasis.name}, not verified`)
  for (const f of findings) if (f.blocking && f.memberIds.includes(memberId)) add(null, f.message)
  for (const q of project.questions ?? []) if (!isClosed(q) && q.memberIds.includes(memberId)) add(null, `open question: ${q.title}`)
  return [...blockers.values()]
}

/** What must be solved first. Values that are only unchecked are left out: a person may accept those by name. */
export const openExceptions = (project: Project, memberId: string) => approvalBlockers(project, memberId).filter((b) => !b.unchecked)
/** Values and connections of these members that nobody has compared with the drawing. */
export function uncheckedScope(project: Project, memberIds: string[]): { fieldIds: string[]; linkIds: string[] } {
  return {
    fieldIds: [...new Set(memberIds.flatMap((id) => approvalBlockers(project, id).flatMap((b) => (b.unchecked && b.fieldId ? [b.fieldId] : []))))],
    linkIds: [...new Set(memberIds.flatMap((id) => steelLinks(project, id).filter((l) => !isVerified(l)).map((l) => l.id)))],
  }
}
/** An approval lasts while its basis is the same and nothing stands open beyond what the person accepted. */
const lasts = (project: Project, a: Approval) => a.basis === approvalBasis(project, a.memberId) && approvalBlockers(project, a.memberId).every((b) => b.unchecked && a.unchecked?.fieldIds.includes(b.fieldId!))

/** What stops the whole estimate being called approved. A draft is always available. */
export function finalBlockers(state: ReviewState): Blocker[] {
  const approved = new Set(state.approvals.map((a) => a.memberId))
  const { estimate } = evaluate(state.project)
  const blockers = estimate.members.filter((m) => !approved.has(m.memberId))
    .map((m): Blocker => ({ memberId: m.memberId, fieldId: null, reason: 'quantity not approved' }))
  if (!estimate.members.length) blockers.push({ memberId: '', fieldId: null, reason: 'no in-scope members' })
  if (!state.memberList) blockers.push({ memberId: '', fieldId: null, reason: 'member list not checked for missing or repeated members' })
  for (const q of state.project.questions ?? []) {
    if (!isClosed(q)) blockers.push({ memberId: '', fieldId: null, reason: `open question: ${q.title}` })
    else if (q.needsEngineer && q.resolution?.role !== 'engineer') blockers.push({ memberId: '', fieldId: null, reason: `the structural engineer has not confirmed: ${q.title}` })
  }
  for (const reason of estimate.open) blockers.push({ memberId: '', fieldId: null, reason })
  return blockers
}

const applyChange = (p: Project, c: Change): Project => {
  const list = (p[c.list] ?? []) as { id: string }[]
  const { before, after, at } = c
  return { ...p, [c.list]: !after ? list.filter((x) => x.id !== before!.id) : before ? list.map((x) => (x.id === after.id ? after : x)) : at === undefined ? [...list, after] : list.toSpliced(at, 0, after) }
}
/** Notes where a removed record stood, so that an undo puts it back in the same row of every screen and of the workbook. */
function placed(project: Project, changes: Change[]): Change[] {
  let p = project
  return changes.map((c) => {
    const at = c.after || !c.before ? -1 : ((p[c.list] ?? []) as { id: string }[]).findIndex((x) => x.id === c.before!.id)
    p = applyChange(p, c)
    return at < 0 ? c : { ...c, at }
  })
}

type Entry = Who & Pick<Revision, 'action' | 'reason'> & Partial<Pick<Revision, 'evidence' | 'assumption' | 'undoes' | 'about'>>

/** The only way a state changes: apply, validate, recalculate, withdraw affected approvals, append one revision. */
export function record(state: ReviewState, entry: Entry, changes: Change[], given: Approval[] = [], memberList = state.memberList): ReviewState {
  if (!entry.by.trim() || !entry.at.trim()) throw new ReviewError('invalid', 'who and when are required')
  if (!entry.reason.trim()) throw new ReviewError('invalid', 'a reason is required')
  changes = placed(state.project, changes)
  const project = changes.reduce(applyChange, state.project)
  if (changes.length) {
    const problems = validateProject(project)
    if (problems.length) throw new ReviewError('invalid', problems.join('; '))
  }
  const { estimate, findings } = evaluate(project)
  const holds = (a: Approval) => lasts(project, a)
  const revision: Revision = {
    ...entry,
    id: state.revision + 1,
    evidence: entry.evidence ?? [],
    changes,
    before: evaluate(state.project).estimate.total,
    after: estimate.total,
    approved: given.map((a) => a.memberId),
    withdrawn: state.approvals.filter((a) => !holds(a)),
    openFindings: findings.map((f) => f.id),
    engineVersion: ENGINE_VERSION,
  }
  return {
    project,
    revision: revision.id,
    revisions: [...state.revisions, revision],
    approvals: [...state.approvals.filter(holds), ...given],
    memberList: memberList && memberList.basis === memberListBasis(project) ? memberList : null,
    ...(state.judged ? { judged: state.judged } : {}),
  }
}

export function startReview(project: unknown): ReviewState {
  const problems = validateProject(project)
  if (problems.length) throw new ReviewError('invalid', problems.join('; '))
  return { project: project as Project, revision: 0, revisions: [], approvals: [], memberList: null }
}

/** Reopens saved work. If a newer engine gives a different number, the approvals it affects are withdrawn and recorded. */
export function restoreReview(saved: unknown, who: Who): ReviewState {
  const s = saved as ReviewState
  if (typeof s !== 'object' || s === null || !Array.isArray(s.revisions) || !Array.isArray(s.approvals)) throw new ReviewError('invalid', 'not a saved review')
  startReview(s.project)
  if (s.revision !== s.revisions.length || s.revisions.some((r, i) => r.id !== i + 1)) throw new ReviewError('invalid', 'the revision history is incomplete')
  const checked = record(s, { ...who, action: 'recheck', reason: 'Reopened with a different calculation result' }, [])
  return checked.approvals.length === s.approvals.length && !checked.memberList === !s.memberList ? s : checked
}

const mustFind = (project: Project, fieldId: string): Field => {
  const f = project.fields.find((x) => x.id === fieldId)
  if (!f) throw new ReviewError('invalid', `unknown field ${fieldId}`)
  return f
}

/**
 * value is what the person typed, for example "100", "0.1 m" or "14". memberId or memberIds limits the change to named
 * members. alsoFieldIds names other fields that get the same value, such as the same distance in other beams. The scope is
 * always written out; nothing is widened silently.
 */
export type Correction = { fieldId: string; value: string; memberId?: string; memberIds?: string[]; alsoFieldIds?: string[]; /** Other values of the same note, each with its own text, corrected in one step. */ together?: { fieldId: string; value: string }[] }
/** What a set of changes does to the estimate, worked out on a copy. */
export type Impact = {
  baseRevision: number
  totalBefore: Sum
  totalAfter: Sum
  byDiameter: Record<string, number>
  members: { memberId: string; kgBefore: number | null; kgAfter: number | null }[]
  /** Signed kg by member kind. */
  byKind: Partial<Record<Member['kind'], number>>
  /** Bar groups whose quantity becomes known, or stops being known. That is not a change from or to zero. */
  becomesKnown: string[]
  becomesUnknown: string[]
  withdraws: string[]
}
export type Preview = Impact & {
  correction: Correction
  before: Field | null
  after: Field
  /** Every record the correction touches. The first is before and after above. */
  changes: Change[]
  /** Members of the same type that keep their own value. */
  keepOwnValue: string[]
}

function typedValue(project: Project, field: Field, text: string) {
  const value = readEntry(project, field, text)
  if (value === null) throw new ReviewError('invalid', formOf(project, field).error)
  // Two side lengths of an L-shaped column would give a number, and the number would be wrong.
  const stop = field.value === null && project.questions?.find((q) => q.unsupported && !isClosed(q) && q.fieldIds.includes(field.id))
  if (stop) throw new ReviewError('invalid', stop.unsupported!)
  return value
}

function correctedField(project: Project, c: { fieldId: string; value: string; memberId?: string }): { before: Field | null; after: Field } {
  const target = mustFind(project, c.fieldId)
  const value = typedValue(project, target, c.value)
  let before: Field | null = target
  let start: Field = target
  if (c.memberId !== undefined && target.owner !== c.memberId) {
    const member = project.members.find((m) => m.id === c.memberId)
    const typeGroups = project.groups.filter((g) => g.owner === member?.typeId).map((g) => g.id)
    if (!member || ![...typeChain(project, member.typeId), ...typeGroups].includes(target.owner)) throw new ReviewError('invalid', `${c.memberId} does not use ${target.id}`)
    before = project.fields.find((f) => f.owner === member.id && f.overrides === target.id) ?? null
    start = before ?? { ...target, id: `${member.id}~${target.id}`, owner: member.id, overrides: target.id, evidence: [], evidenceGap: 'entered during review', readings: [] }
  }
  // A person who enters the assumed value has now read it, so the gap is closed even if the number is the same.
  if (before && before.value === value && !before.gapFill) throw new ReviewError('invalid', 'This is already the current value')
  const { check: _check, issue: _issue, gapFill: _gap, gapSupport: _support, ...rest } = start
  const reading = { method: 'human' as const, version: ENGINE_VERSION, raw: c.value.trim(), value }
  return { before, after: { ...rest, value, status: 'corrected', failedChecks: [], readings: [...start.readings, reading], ...(rest.evidence.length ? {} : { evidenceGap: rest.evidenceGap ?? 'entered during review' }) } }
}

const fieldChanges = (project: Project, c: Correction): { before: Field | null; after: Field }[] => {
  const members = c.memberIds ?? (c.memberId === undefined ? [undefined] : [c.memberId])
  if (!members.length) throw new ReviewError('invalid', 'Choose at least one member')
  if (c.alsoFieldIds?.length && members[0] !== undefined) throw new ReviewError('invalid', 'Choose members or similar values, not both')
  const unit = mustFind(project, c.fieldId).unit
  for (const id of c.alsoFieldIds ?? []) if (mustFind(project, id).unit !== unit) throw new ReviewError('invalid', `${id} is measured in another unit`)
  const together = c.together ?? []
  if (together.length && c.alsoFieldIds?.length) throw new ReviewError('invalid', 'Enter the values of one note, or the same value in several places, not both')
  if (new Set([c.fieldId, ...together.map((t) => t.fieldId)]).size !== together.length + 1) throw new ReviewError('invalid', 'One value is named twice')
  const same = new Set(c.alsoFieldIds ?? [])
  same.delete(c.fieldId)
  return [...[...new Set(members)].flatMap((memberId) => [{ fieldId: c.fieldId, value: c.value }, ...together].map((t) => correctedField(project, { ...t, memberId }))), ...[...same].map((fieldId) => correctedField(project, { fieldId, value: c.value }))]
}

/** Members whose mass changes, or becomes known or unknown, and the change by bar size. */
export function impactOf(state: ReviewState, project: Project): Impact {
  const old = evaluate(state.project).estimate
  const now = evaluate(project).estimate
  const oldById = new Map(old.members.map((m) => [m.memberId, m]))
  const kept = new Set(now.members.map((m) => m.memberId))
  const gone = old.members.filter((m) => !kept.has(m.memberId)).map((m) => ({ memberId: m.memberId, kgBefore: m.complete ? m.knownKg : null, kgAfter: 0 }))
  const members = now.members.flatMap((m) => {
    const o = oldById.get(m.memberId)
    if (!o) return [{ memberId: m.memberId, kgBefore: 0, kgAfter: m.complete ? m.knownKg : null }]
    return Math.abs(o.knownKg - m.knownKg) > 1e-9 || o.complete !== m.complete ? [{ memberId: m.memberId, kgBefore: o.complete ? o.knownKg : null, kgAfter: m.complete ? m.knownKg : null }] : []
  }).concat(gone)
  const byDiameter: Record<string, number> = {}
  for (const d of new Set([...Object.keys(old.total.byDiameter), ...Object.keys(now.total.byDiameter)])) {
    const change = (now.total.byDiameter[d] ?? 0) - (old.total.byDiameter[d] ?? 0)
    if (Math.abs(change) > 1e-9) byDiameter[d] = change
  }
  const byKind: Impact['byKind'] = {}
  for (const k of new Set([...old.members, ...now.members].map((m) => m.kind))) {
    const change = (now.byKind[k]?.knownKg ?? 0) - (old.byKind[k]?.knownKg ?? 0)
    if (Math.abs(change) > 1e-9) byKind[k] = change
  }
  const known = (e: Estimate) => new Map(e.members.flatMap((m) => m.groups.map((g) => [`${m.memberId}, ${g.role}`, g.kg !== null] as const)))
  const was = known(old), is = known(now)
  const holds = (a: Approval) => lasts(project, a)
  return {
    baseRevision: state.revision, totalBefore: old.total, totalAfter: now.total, byDiameter, byKind, members,
    becomesKnown: [...is].flatMap(([k, v]) => (v && was.get(k) !== true ? [k] : [])), becomesUnknown: [...is].flatMap(([k, v]) => (!v && was.get(k) === true ? [k] : [])),
    withdraws: state.approvals.filter((a) => !holds(a)).map((a) => a.memberId),
  }
}
export const applyChanges = (project: Project, changes: Change[]) => changes.reduce(applyChange, project)

/** Calculates the effect of a correction on a copy. The state is not touched. */
export function previewCorrection(state: ReviewState, correction: Correction): Preview {
  const all = fieldChanges(state.project, correction)
  const { before, after } = all[0]
  const ids = new Set(all.map((c) => c.after.id))
  const changes = all.map((c): Change => ({ list: 'fields', ...c }))
  const project = applyChanges(state.project, changes)
  const old = evaluate(state.project).estimate
  const now = evaluate(project).estimate
  const uses = (e: Estimate, i: number) => e.members[i].unresolved.some((u) => u.fieldId !== null && ids.has(u.fieldId)) || e.members[i].groups.some((g) => g.inputs.some((x) => ids.has(x.fieldId)))
  const rejected = now.members.flatMap((m) => m.unresolved).find((u) => (u.fieldId !== null && ids.has(u.fieldId)) || (u.fieldId === null && !old.members.some((m) => m.unresolved.some((o) => o.input === u.input && o.reason === u.reason))))
  if (rejected) throw new ReviewError('invalid', `${rejected.input}: ${rejected.reason}`)
  const members = now.members.flatMap((m, i) => (uses(old, i) || uses(now, i) ? [{ memberId: m.memberId, kgBefore: old.members[i].complete ? old.members[i].knownKg : null, kgAfter: m.complete ? m.knownKg : null }] : []))
  return { ...impactOf(state, project), members, correction, before, after, changes, keepOwnValue: state.project.fields.filter((f) => f.overrides === after.id).map((f) => f.owner) }
}

export type Reason = Who & { reason: string; evidence?: Box[]; assumption?: string }

/** Saves a previewed correction. The corrected value still needs a person's check, and nothing is approved. */
export function commitCorrection(state: ReviewState, preview: Preview, why: Reason): ReviewState {
  if (preview.baseRevision !== state.revision) throw new ReviewError('stale', 'The estimate changed after this preview. Preview the correction again.')
  if (!why.evidence?.length && !why.assumption?.trim()) throw new ReviewError('invalid', 'Point to the drawing evidence or state the assumption')
  // Worked out again from what was typed, so an altered preview cannot be saved.
  return record(state, { ...why, action: 'correct' }, fieldChanges(state.project, preview.correction).map(({ before, after }, i): Change => {
    // The place shown belongs to the value being corrected; the same place is not claimed for the similar ones.
    const shown = i === 0 || !preview.correction.alsoFieldIds?.length ? why.evidence ?? [] : []
    const known = new Set(after.evidence.map((b) => JSON.stringify(b)))
    return { list: 'fields', before, after: { ...after, evidence: [...after.evidence, ...shown.filter((b) => !known.has(JSON.stringify(b)))], ...(shown.length ? {} : { issue: 'assumption' as const }) } }
  }))
}

/** What stops this revision being taken back, or null. */
export function undoBlocker(state: ReviewState, revisionId: number): string | null {
  const r = state.revisions.find((x) => x.id === revisionId)
  if (!r?.changes.length) return 'This entry changed no data, so there is nothing to undo'
  const later = r.changes.some((c) => {
    const now = (state.project[c.list] as { id: string }[] | undefined)?.find((x) => x.id === (c.after ?? c.before)!.id)
    return JSON.stringify(now ?? null) !== JSON.stringify(c.after)
  })
  return later ? 'Something here was changed again later. Undo the later change first' : null
}
const reversed = (r: Revision): Change[] => [...r.changes].reverse().map((c) => ({ list: c.list, before: c.after, after: c.before, ...(c.at === undefined ? {} : { at: c.at }) }) as Change)
export function previewUndo(state: ReviewState, revisionId: number): Impact {
  const blocked = undoBlocker(state, revisionId)
  if (blocked) throw new ReviewError('invalid', blocked)
  return impactOf(state, applyChanges(state.project, reversed(state.revisions[revisionId - 1])))
}
/** Puts the old records back exactly, as a new entry. History only grows. Approvals withdrawn earlier are not given back. */
export function undo(state: ReviewState, revisionId: number, why: Who & { reason: string }): ReviewState {
  const blocked = undoBlocker(state, revisionId)
  if (blocked) throw new ReviewError('invalid', blocked)
  return record(state, { ...why, action: 'undo', undoes: revisionId }, reversed(state.revisions[revisionId - 1]))
}

/** The project as it stood after a revision, worked out by taking the later changes back on a copy. */
export function projectAt(state: ReviewState, revision: number): Project {
  if (revision < 0 || revision > state.revision) throw new ReviewError('invalid', `there is no revision ${revision}`)
  return state.revisions.slice(revision).reverse().reduce((p, r) => applyChanges(p, reversed(r)), state.project)
}
/** What changed between an earlier revision and now. */
export function sinceRevision(state: ReviewState, revision: number): Impact & { values: number } {
  const then = projectAt(state, revision)
  const values = new Set(state.revisions.slice(revision).filter((r) => r.action !== 'verify' && r.action !== 'cross-check').flatMap((r) => r.changes.map((c) => `${c.list}|${(c.after ?? c.before)!.id}`)))
  return { ...impactOf({ ...state, project: then, approvals: [] }, state.project), values: values.size }
}

/** A person confirms values or links against the drawing, or accepts a stated assumption. */
export function verify(state: ReviewState, ids: { fieldIds?: string[]; linkIds?: string[] }, check: Check): ReviewState {
  const changes: Change[] = []
  for (const id of ids.fieldIds ?? []) {
    const before = mustFind(state.project, id)
    if (before.value === null) throw new ReviewError('invalid', `${id} is unknown; enter a value first`)
    if (check.basis === 'drawing' && !before.evidence.some((b) => b.role === 'value') && !check.note.trim()) {
      throw new ReviewError('invalid', `${id} has no evidence box; note where on the drawing it was checked`)
    }
    const { issue: _issue, ...rest } = before
    changes.push({ list: 'fields', before, after: { ...rest, status: 'verified', check } })
  }
  for (const id of ids.linkIds ?? []) {
    const before = state.project.links.find((l) => l.id === id)
    if (!before || before.to === null) throw new ReviewError('invalid', `${id} has no known target to verify`)
    changes.push({ list: 'links', before, after: { ...before, status: 'verified', check } })
  }
  if (!changes.length) throw new ReviewError('invalid', 'nothing to verify')
  return record(state, { by: check.by, at: check.at, action: 'verify', reason: check.note.trim() || `Checked against the ${check.basis}` }, changes)
}

/** An automatic comparison agreed with the reading. Useful, but not verification. */
export function crossCheck(state: ReviewState, fieldIds: string[], who: Who, method: string): ReviewState {
  return record(state, { ...who, action: 'cross-check', reason: method }, fieldIds.map((id): Change => {
    const before = mustFind(state.project, id)
    if (before.status !== 'extracted') throw new ReviewError('invalid', `${id} is ${before.status}, not extracted`)
    return { list: 'fields', before, after: { ...before, status: 'cross-checked' } }
  }))
}

/** Leaves a question open on purpose. It keeps blocking approval. */
export function setAside(state: ReviewState, fieldId: string, status: 'deferred' | 'info-requested' | 'disputed', why: Who & { reason: string }): ReviewState {
  const before = mustFind(state.project, fieldId)
  const { check: _check, ...rest } = before
  return record(state, { ...why, action: 'set-aside' }, [{ list: 'fields', before, after: { ...rest, status } }])
}

/** Records what a member connects to. Verify it afterwards. */
export function setLink(state: ReviewState, linkId: string, to: string, why: Reason): ReviewState {
  const before = state.project.links.find((l) => l.id === linkId)
  if (!before) throw new ReviewError('invalid', `unknown link ${linkId}`)
  const { check: _check, ...rest } = before
  return record(state, { ...why, action: 'link' }, [{ list: 'links', before, after: { ...rest, to, status: 'corrected', evidence: [...rest.evidence, ...(why.evidence ?? [])] } }])
}

/**
 * Approves calculated quantities. All or none: one blocked member stops the whole call. Values nobody checked block it too,
 * unless the person states that they are accepted as they are. The approval then lists every one of them.
 */
export function approve(state: ReviewState, memberIds: string[], who: Who, note = '', acceptUnchecked = false): ReviewState {
  const blockers = memberIds.flatMap((id) => (acceptUnchecked ? openExceptions : approvalBlockers)(state.project, id))
  if (blockers.length) throw new ReviewError('blocked', `Not approved: ${blockers.map((b) => `${b.memberId} ${b.reason}`).join('; ')}`, blockers)
  const already = new Set(state.approvals.map((a) => a.memberId))
  const { members } = evaluate(state.project).estimate
  const given = [...new Set(memberIds)].filter((id) => !already.has(id)).map((memberId): Approval => ({
    ...who, memberId, note, revision: state.revision + 1,
    kg: members.find((m) => m.memberId === memberId)!.knownKg, basis: approvalBasis(state.project, memberId),
    ...(acceptUnchecked && approvalBlockers(state.project, memberId).length ? { unchecked: uncheckedScope(state.project, [memberId]) } : {}),
  }))
  if (!given.length) throw new ReviewError('invalid', 'nothing new to approve')
  return record(state, { ...who, action: 'approve', reason: note.trim() || (given.some((a) => a.unchecked) ? 'Approved. Values that nobody compared with the drawing are accepted as they are' : 'Quantity reviewed') }, [], given)
}

export function confirmMemberList(state: ReviewState, who: Who, note: string): ReviewState {
  const repeated = evaluate(state.project).findings.filter((f) => f.kind === 'duplicate-member')
  if (repeated.length) throw new ReviewError('blocked', repeated.map((f) => f.message).join('; '))
  return record(state, { ...who, action: 'member-list', reason: note }, [], [], { ...who, basis: memberListBasis(state.project) })
}
