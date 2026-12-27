// What a person has really checked, and a count that shows that no open point got lost between the lists.
import { isClosed, isVerified, type Field, type Project } from '../model/project.ts'
import { steelLinks } from '../engine/structure.ts'
import type { GroupResult } from '../engine/calculate.ts'
import { supportOf } from './estimates.ts'
import { SECTION_NAME, type Group, type Section } from './groups.ts'
import type { Item } from './queue.ts'
import { approvalBlockers, evaluate, type ReviewState } from './state.ts'
import { reviewTasks } from './tasks.ts'

/**
 * Each bar group of each member in the estimate stands in one class, so the classes add up. Bars measured in another group are left out here,
 * because they are counted there. checked: a person compared every value, connection and the mass table with its source.
 */
export const COVERAGE_CLASSES = ['checked', 'assumed', 'accepted', 'unchecked', 'unknown'] as const
export type CoverageClass = (typeof COVERAGE_CLASSES)[number]
export type Coverage = Record<CoverageClass, { groups: number; kg: number }> & { /** All bar groups of members in the estimate. */ groups: number; /** Steel calculated so far. */ calculatedKg: number }

const cache = new WeakMap<ReviewState, Coverage>()
export function coverage(state: ReviewState): Coverage {
  let c = cache.get(state)
  if (!c) cache.set(state, (c = measure(state)))
  return c
}
function measure({ project, approvals }: ReviewState): Coverage {
  const { estimate } = evaluate(project)
  const none = () => ({ groups: 0, kg: 0 })
  const c: Coverage = { checked: none(), assumed: none(), accepted: none(), unchecked: none(), unknown: none(), groups: 0, calculatedKg: estimate.total.knownKg }
  const asked = new Set((project.questions ?? []).filter((q) => !isClosed(q)).flatMap((q) => q.groupIds))
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const approved = new Set(approvals.map((a) => a.memberId))
  for (const m of estimate.members) {
    const linked = steelLinks(project, m.memberId).every(isVerified)
    for (const g of m.groups) {
      if (g.countedIn) continue
      const known = linked && estimate.massBasis.verified && !asked.has(g.groupId) && g.inputs.every((i) => i.status === 'verified')
      // A person who accepts an assumption has not seen the value on a drawing.
      const assumed = g.estimated.length > 0 || g.inputs.some((i) => fields.get(i.fieldId)?.check?.basis === 'assumption')
      const at: CoverageClass = g.kg === null ? 'unknown' : known ? (assumed ? 'assumed' : 'checked') : approved.has(m.memberId) ? 'accepted' : 'unchecked'
      c.groups++
      c[at].groups++
      c[at].kg += g.kg ?? 0
    }
  }
  return c
}

/** Bar groups without a quantity that no question, value or connection in the queue would lead to. */
export function orphanGaps(project: Project): { input: string; reason: string; memberIds: string[]; groups: GroupResult[] }[] {
  const asked = new Set((project.questions ?? []).filter((q) => !isClosed(q)).flatMap((q) => q.groupIds))
  const open = new Set(project.fields.filter((f) => !isVerified(f)).map((f) => f.id))
  const unknownEnd = new Set(project.links.filter((l) => l.to === null).map((l) => l.from))
  const gaps = new Map<string, ReturnType<typeof orphanGaps>[number]>()
  const add = (memberId: string, input: string, reason: string, group?: GroupResult) => {
    const key = `${input}|${reason}`
    const g = gaps.get(key) ?? { input, reason, memberIds: [], groups: [] }
    gaps.set(key, g)
    if (!g.memberIds.includes(memberId)) g.memberIds.push(memberId)
    if (group) g.groups.push(group)
  }
  for (const m of evaluate(project).estimate.members) {
    if (!m.groups.length && !(project.questions ?? []).some((q) => !isClosed(q) && q.memberIds.includes(m.memberId))) for (const u of m.unresolved) add(m.memberId, u.input, u.reason)
    for (const g of m.groups) {
      if (g.kg !== null || asked.has(g.groupId) || unknownEnd.has(m.memberId) || g.unresolved.some((u) => u.fieldId && open.has(u.fieldId))) continue
      const u = g.unresolved[0]
      add(m.memberId, u?.input ?? g.role, u?.reason ?? 'no quantity', g)
    }
  }
  return [...gaps.values()]
}

export type Place = Section | 'settled' | 'unused'
export const placeName = (p: Place) => (p === 'settled' ? 'Settled' : p === 'unused' ? 'Not used by the estimate' : SECTION_NAME[p])
export const SETS = ['Values', 'Connections', 'Questions', 'Bar groups missing or estimated'] as const
export type Entry = { set: (typeof SETS)[number]; id: string; place: Place; reason: string; itemId?: string }
export type Reconciled = { entries: Entry[]; /** Has no place: a defect of the queue. */ lost: string[]; /** Asked twice: a defect too. */ repeated: string[] }

/** Gives every value, connection, question and doubtful bar group its one place. The four sets overlap, so they are never added to each other. */
export function reconcile(state: ReviewState, items: Item[], groups: Group[]): Reconciled {
  const { project } = state
  const entries: Entry[] = [], lost: string[] = [], repeated: string[] = []
  const sectionOf = new Map<string, Section>()
  for (const g of groups) for (const i of g.items) sectionOf.has(i.id) ? repeated.push(i.id) : sectionOf.set(i.id, g.section)
  for (const i of items) if (!sectionOf.has(i.id)) lost.push(i.id)
  const open = (project.questions ?? []).filter((q) => !isClosed(q))
  const index = (pairs: (readonly [string, Item])[]) => { const m = new Map<string, Item[]>(); for (const [id, i] of pairs) m.set(id, [...(m.get(id) ?? []), i]); return m }
  const direct = { Values: index(items.flatMap((i) => i.tasks.map((t) => [t.fieldId, i] as const))), Connections: index(items.flatMap((i) => i.links.map((l) => [l.id, i] as const))) }
  const byId = new Map(items.map((i) => [i.id, i]))
  const inQuestion = (id: string, of: 'fieldIds' | 'groupIds' | 'linkIds') => { const q = open.find((x) => x[of]?.includes(id)); return q && byId.get(q.id) }
  const put = (set: Entry['set'], id: string, i: Item) => entries.push({ set, id, place: sectionOf.get(i.id) ?? 'conflicts', reason: i.reason, itemId: i.id })
  const settle = (set: Entry['set'], id: string, reason: string, place: Place = 'settled') => entries.push({ set, id, place, reason })

  const used = new Set(reviewTasks(state).map((t) => t.fieldId))
  const blocking = new Set(evaluate(project).estimate.members.flatMap((m) => approvalBlockers(project, m.memberId)).flatMap((b) => b.fieldId ?? []))
  const values = (f: Field) => {
    const own = direct.Values.get(f.id) ?? []
    if (own.length > 1) repeated.push(f.id)
    const asked = own[0] ?? inQuestion(f.id, 'fieldIds')
    if (isVerified(f)) settle('Values', f.id, `Checked by ${f.check!.by}`)
    else if (asked) put('Values', f.id, asked)
    else if (used.has(f.id) || blocking.has(f.id)) lost.push(f.id)
    else settle('Values', f.id, 'No member in the estimate uses it', 'unused')
  }
  project.fields.forEach(values)
  for (const l of project.links) {
    const own = direct.Connections.get(l.id) ?? []
    if (own.length > 1) repeated.push(l.id)
    const asked = own[0] ?? inQuestion(l.id, 'linkIds')
    if (isVerified(l)) settle('Connections', l.id, `Checked by ${l.check!.by}`)
    else if (asked) put('Connections', l.id, asked)
    else lost.push(l.id)
  }
  for (const q of project.questions ?? []) {
    const i = byId.get(q.id)
    if (isClosed(q)) settle('Questions', q.id, `Answered by ${q.resolution!.by}`)
    else if (i) put('Questions', q.id, i)
    else lost.push(q.id)
  }
  const orphans = new Map(orphanGaps(project).flatMap((g) => g.groups.map((r) => [r, byId.get(gapId(g))] as const)))
  for (const m of evaluate(project).estimate.members) for (const g of m.groups) {
    if (g.kg !== null && !supportOf(project, g)) continue
    const id = `${m.memberId}|${g.groupId}`
    const waits = [...g.unresolved.flatMap((u) => u.fieldId ?? []), ...(g.kg === null ? [] : g.inputs.map((i) => i.fieldId))]
    const doubt = waits.flatMap((f) => direct.Values.get(f) ?? inQuestion(f, 'fieldIds') ?? []).sort((a, b) => Number(a.kind === 'check') - Number(b.kind === 'check'))[0]
    const end = g.kg === null ? items.find((i) => i.links.some((l) => l.from === m.memberId && l.to === null)) ?? open.filter((q) => q.linkIds?.some((l) => project.links.some((x) => x.id === l && x.from === m.memberId && x.to === null))).map((q) => byId.get(q.id))[0] : undefined
    const asked = inQuestion(g.groupId, 'groupIds') ?? doubt ?? end ?? orphans.get(g)
    if (asked) put('Bar groups missing or estimated', id, asked)
    else if (g.kg !== null && (g.inputs.every((i) => i.status === 'verified') || (project.questions ?? []).some((q) => isClosed(q) && q.groupIds.includes(g.groupId)))) settle('Bar groups missing or estimated', id, 'Its assumption was accepted by name')
    else lost.push(id)
  }
  return { entries, lost, repeated }
}
export const gapId = (g: { input: string; reason: string }) => `finding:no-quantity:${g.input}:${g.reason}`

/** What still stops the whole estimate being approved, one line for each reason. */
export function blockerLines(blockers: { memberId: string; reason: string }[]): string[] {
  const waiting = blockers.filter((b) => b.memberId).length
  return [...(waiting ? [`${waiting} ${waiting === 1 ? 'member has' : 'members have'} no approved quantity`] : []), ...new Set(blockers.filter((b) => !b.memberId).map((b) => b.reason.replace(/^./, (c) => c.toUpperCase())))]
}
