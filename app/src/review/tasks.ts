// The guided review queue, derived from the current state. The screens show it; they do not decide it.
import { ISSUE_FILTER, issueOf, isVerified, typeChain, type Box, type Field, type Project, type Value } from '../model/project.ts'
import { fieldLookup, groupIndex, groupsOf, calculate } from '../engine/calculate.ts'
import { approvalBlockers, evaluate, type ReviewState } from './state.ts'

export type ReviewTask = {
  fieldId: string
  /** resolve: something is wrong or unknown. verify: a readable value that no person has checked. */
  kind: 'resolve' | 'verify'
  status: 'open' | 'deferred' | 'info-requested'
  issue: (typeof ISSUE_FILTER)[keyof typeof ISSUE_FILTER] | null
  /** One shared value is one task, however many members use it. */
  memberIds: string[]
  /** Members of the type with their own value, not changed by this task. */
  exceptions: string[]
  current: Value | null
  alternatives: Value[]
  /** Ask for an independent reading before showing current and alternatives. */
  hideCandidates: boolean
  evidence: Box[]
  evidenceGap?: string
  /** Steel now calculated for these members. Not the size of a possible error. */
  steelCoveredKg: number
  /** Total for these members under each possible value. null = cannot be known yet; never treat as zero. */
  possibleKg: { low: number; high: number } | null
}

/** In-scope members that use each field. Built once per project: only fields a member, its type or its groups own can apply. */
function usersByField(project: Project): Map<string, string[]> {
  const lookup = fieldLookup(project)
  const owned = new Map<string, string[]>()
  for (const f of project.fields) owned.set(f.owner, [...(owned.get(f.owner) ?? []), f.name])
  const results = new Map(evaluate(project).estimate.members.map((m) => [m.memberId, m.groups]))
  const users = new Map<string, string[]>()
  const index = groupIndex(project)
  for (const m of project.members) if (m.inScope) {
    const groups = groupsOf(project, m, index)
    const names = new Set([m.id, ...typeChain(project, m.typeId), ...groups.map((g) => g.id)].flatMap((o) => owned.get(o) ?? []))
    const used = new Set<string>()
    for (const g of results.get(m.id) ?? []) {
      for (const i of g.inputs) used.add(i.fieldId)
      for (const u of g.unresolved) if (u.fieldId) used.add(u.fieldId)
    }
    for (const g of [undefined, ...groups]) for (const name of names) {
      const f = lookup(name, m, g)
      if (typeof f === 'object') used.add(f.id)
    }
    for (const id of used) users.set(id, [...(users.get(id) ?? []), m.id])
  }
  return users
}

function possibleKg(project: Project, field: Field, memberIds: string[], values: Value[]) {
  if (values.length < 2) return null
  // Only the members that use the value are worked out again; the others stay in the list because lengths may be read from them.
  const own = new Set(memberIds)
  const members = project.members.map((m) => (own.has(m.id) ? m : { ...m, inScope: false }))
  const outcomes = values.map((value) => {
    const trial = calculate({ ...project, members, fields: project.fields.map((f) => (f.id === field.id ? { ...f, value } : f)) })
    const used = trial.members.filter((m) => memberIds.includes(m.memberId))
    return used.every((m) => m.complete) ? used.reduce((kg, m) => kg + m.knownKg, 0) : null
  })
  if (outcomes.some((kg) => kg === null)) return null
  return { low: Math.min(...(outcomes as number[])), high: Math.max(...(outcomes as number[])) }
}

/** Problems first; within them unknown effect first, then the largest possible difference. Then unchecked values by steel covered. */
const cache = new WeakMap<Project, ReviewTask[]>()
export function reviewTasks({ project }: ReviewState): ReviewTask[] {
  let tasks = cache.get(project)
  if (!tasks) cache.set(project, (tasks = findTasks(project)))
  return tasks
}

function findTasks(project: Project): ReviewTask[] {
  const users = usersByField(project)
  const { estimate } = evaluate(project)
  const kgOf = new Map(estimate.members.map((m) => [m.memberId, m.knownKg]))
  const spread = (t: ReviewTask) => (t.possibleKg ? t.possibleKg.high - t.possibleKg.low : Infinity)
  return project.fields.filter((f) => !isVerified(f)).flatMap((f): ReviewTask[] => {
    const memberIds = users.get(f.id)
    if (!memberIds) return []
    const readings = [...new Set(f.readings.map((r) => r.value).filter((v): v is Value => v !== null))]
    const kind = f.value === null || f.issue !== undefined || ['needs-review', 'disputed', 'deferred', 'info-requested'].includes(f.status) ? 'resolve' : 'verify'
    return [{
      fieldId: f.id, kind, memberIds,
      status: f.status === 'deferred' || f.status === 'info-requested' ? f.status : 'open',
      issue: f.issue ? ISSUE_FILTER[issueOf(f)!] : null,
      exceptions: project.fields.filter((x) => x.overrides === f.id).map((x) => x.owner),
      current: f.value,
      alternatives: readings.filter((v) => v !== f.value),
      hideCandidates: kind === 'resolve' && f.blocking,
      evidence: f.evidence, evidenceGap: f.evidenceGap,
      steelCoveredKg: memberIds.reduce((kg, id) => kg + (kgOf.get(id) ?? 0), 0),
      possibleKg: possibleKg(project, f, memberIds, [...new Set([...(f.value === null ? [] : [f.value]), ...readings])]),
    }]
  }).sort((a, b) =>
    Number(b.kind === 'resolve') - Number(a.kind === 'resolve')
    || (a.kind === 'resolve' && spread(a) !== spread(b) ? (spread(b) > spread(a) ? 1 : -1) : 0)
    || b.steelCoveredKg - a.steelCoveredKg
    || (a.fieldId < b.fieldId ? -1 : 1))
}

export function progress(state: ReviewState) {
  const { estimate } = evaluate(state.project)
  const used = new Set(reviewTasks(state).map((t) => t.fieldId))
  return {
    openTasks: used.size,
    verifiedFields: state.project.fields.filter(isVerified).length,
    members: estimate.members.length,
    readyToApprove: estimate.members.filter((m) => !approvalBlockers(state.project, m.memberId).length && !state.approvals.some((a) => a.memberId === m.memberId)).length,
    approved: state.approvals.length,
  }
}
