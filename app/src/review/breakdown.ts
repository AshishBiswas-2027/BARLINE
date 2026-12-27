// Where the steel is: by bar size and by category, and the filtered list of the BOQ. Only adds up results of the calculator; it calculates no steel itself.
import type { GroupResult, MemberResult } from '../engine/calculate.ts'
import type { Member, Project } from '../model/project.ts'
import { evaluate } from './state.ts'

export const KIND_NAME = { footing: 'Footings', column: 'Columns', beam: 'Beams' } as const
/** drawnKg + estimatedKg is the known steel. unknownGroups have no weight at all, which is not zero. */
export type BreakdownRow = { key: string; label: string; drawnKg: number; estimatedKg: number; unknownGroups: number; members: number }
export type Breakdown = { byDiameter: BreakdownRow[]; byKind: BreakdownRow[]; /** Groups whose bar size is not known either, so no bar size can show them. */ noSize: number; /** The longest bar of both charts. One scale, so all bars can be compared. */ scaleKg: number }

export function breakdown(project: Project): Breakdown {
  const { members } = evaluate(project).estimate
  const row = (key: string, label: string, parts: { m: MemberResult; groups: GroupResult[] }[]): BreakdownRow => {
    const s = parts.map((p) => amount(p.groups))
    return { key, label, drawnKg: s.reduce((n, x) => n + x.knownKg - x.estimatedKg, 0), estimatedKg: s.reduce((n, x) => n + x.estimatedKg, 0), unknownGroups: s.reduce((n, x) => n + x.unknownGroups, 0), members: parts.length }
  }
  const sizes = [...new Set(members.flatMap((m) => m.groups.flatMap((g) => (g.diameterMm === null ? [] : [g.diameterMm]))))].sort((a, b) => a - b)
  const byDiameter = sizes.map((d) => row(String(d), `${d} mm`, members.flatMap((m) => { const groups = m.groups.filter((g) => g.diameterMm === d); return groups.length ? [{ m, groups }] : [] })))
  const byKind = (Object.keys(KIND_NAME) as Member['kind'][]).flatMap((k) => { const own = members.filter((m) => m.kind === k); return own.length ? [row(k, KIND_NAME[k], own.map((m) => ({ m, groups: m.groups })))] : [] })
  return { byDiameter, byKind, noSize: members.reduce((n, m) => n + m.groups.filter((g) => g.kg === null && g.diameterMm === null).length, 0), scaleKg: Math.max(0, ...[...byDiameter, ...byKind].map((r) => r.drawnKg + r.estimatedKg)) }
}

export type Amount = { knownKg: number; estimatedKg: number; unknownGroups: number }
export function amount(groups: Pick<GroupResult, 'kg' | 'estimated'>[]): Amount {
  const a = { knownKg: 0, estimatedKg: 0, unknownGroups: 0 }
  for (const g of groups) if (g.kg === null) a.unknownGroups++; else { a.knownKg += g.kg; if (g.estimated.length) a.estimatedKg += g.kg }
  return a
}
export const addAmounts = (list: Amount[]): Amount => list.reduce((a, b) => ({ knownKg: a.knownKg + b.knownKg, estimatedKg: a.estimatedKg + b.estimatedKg, unknownGroups: a.unknownGroups + b.unknownGroups }), { knownKg: 0, estimatedKg: 0, unknownGroups: 0 })

/** What the BOQ shows. '' means any. `only` is a set of members that another screen asked for, with the reason in words. */
export type BoqView = { search: string; show: 'all' | 'ready' | 'blocked' | 'approved' | 'incomplete' | 'estimated'; kind: 'all' | Member['kind']; type: string; diameter: string; only?: { ids: string[]; why: string } }
export const ALL_BOQ: BoqView = { search: '', show: 'all', kind: 'all', type: '', diameter: '' }
export const isFiltered = (v: BoqView) => v.search.trim() !== '' || v.show !== 'all' || v.kind !== 'all' || v.type !== '' || v.diameter !== '' || v.only !== undefined
/** One line of the BOQ. With a bar size chosen it holds only the bars of that size. */
export type BoqRow = Amount & { result: MemberResult; member: Member; /** Bar groups without a size, which may or may not belong to the chosen one. */ noSize: number }
export type Standing = { approved: (id: string) => boolean; ready: (id: string) => boolean; blocked: (id: string) => boolean }

export function boqRows(project: Project, v: BoqView, is: Standing): BoqRow[] {
  const members = new Map(project.members.map((m) => [m.id, m]))
  const words = v.search.trim().toLowerCase(), only = v.only && new Set(v.only.ids)
  return evaluate(project).estimate.members.flatMap((result): BoqRow[] => {
    const id = result.memberId, member = members.get(id)!
    if (only && !only.has(id)) return []
    if (v.kind !== 'all' && member.kind !== v.kind) return []
    if (v.type && member.typeId !== v.type) return []
    if (words && !`${id} ${member.place} ${member.kind}`.toLowerCase().includes(words)) return []
    const groups = v.diameter ? result.groups.filter((g) => String(g.diameterMm) === v.diameter) : result.groups
    if (v.diameter && !groups.length) return []
    const a = amount(groups)
    const shown = { all: true, approved: is.approved(id), ready: is.ready(id), blocked: is.blocked(id), incomplete: !result.complete, estimated: a.estimatedKg > 0 }[v.show]
    return shown === false ? [] : [{ result, member, ...a, noSize: v.diameter ? result.groups.filter((g) => g.kg === null && g.diameterMm === null).length : 0 }]
  })
}

/** The value that shows a bar group on its drawing: one marked at the bar note itself, else any value with a place. */
export function drawingValueOf(project: Project, g: GroupResult): string | null {
  const fields = fieldsOf(project)
  const at = new Set(g.evidence.map((b) => `${b.source}|${b.page}|${b.rect.join()}`))
  const placed = [...g.inputs.map((i) => i.fieldId), ...g.unresolved.flatMap((u) => (u.fieldId ? [u.fieldId] : []))].filter((id) => fields.get(id)?.evidence.some((b) => b.role === 'value'))
  return placed.find((id) => fields.get(id)!.evidence.some((b) => at.has(`${b.source}|${b.page}|${b.rect.join()}`))) ?? placed.find((id) => fields.get(id)!.owner === g.groupId) ?? placed[0] ?? null
}
const cache = new WeakMap<Project, Map<string, Project['fields'][number]>>()
function fieldsOf(project: Project) {
  let m = cache.get(project)
  if (!m) cache.set(project, (m = new Map(project.fields.map((f) => [f.id, f]))))
  return m
}
