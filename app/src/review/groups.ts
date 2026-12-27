// Puts review items that belong together into one group, and groups into sections (F003). Nothing is merged or dropped: every
// item stays a separate record with its own check, and stands in exactly one group.
import type { Link, Project } from '../model/project.ts'
import { issueOf } from '../model/project.ts'
import { connectionReport } from './connections.ts'
import { evaluate, type ReviewState } from './state.ts'
import { isUndoubted, valueStatuses } from './status.ts'
import { label, ownerLabel } from './labels.ts'
import { supportOf } from './estimates.ts'
import type { Item } from './queue.ts'
import { coverage } from './coverage.ts'
import { compareGroups, effectUnknown } from './priority.ts'

export const SECTIONS = ['blockers', 'conflicts', 'estimates', 'impact', 'anomalies', 'optional', 'routine'] as const
export type Section = (typeof SECTIONS)[number] | 'aside'
export const SECTION_NAME: Record<Section, string> = { blockers: 'Blocks a calculation', conflicts: 'Conflicting or unclear', estimates: 'Estimates and assumptions', impact: 'High-impact checks', anomalies: 'Unusual quantities', optional: 'Heavy readings, optional check', routine: 'Routine checks', aside: 'Set aside' }
/** Sections a person is not asked about: they stay listed under “Routine checks”, and nothing in them is called checked. */
export const isRoutine = (s: Section | undefined) => s === 'routine' || s === 'optional'
/** From this share of the calculated steel on, a single unconfirmed reading is asked. A planning value that can be changed (DEC-055); it says nothing about accuracy. */
export const HIGH_IMPACT = 0.01
export const SECTION_TEXT: Record<Section, string> = {
  blockers: 'Some steel has no quantity until these are answered. It is not in the total.',
  conflicts: 'The drawings disagree, or a reading is not certain.',
  estimates: 'An assumption or a provisional answer is in use.',
  impact: 'The member list, corrected values, values where one member differs from the rest, and heavy readings on a member with another open concern.',
  optional: `One machine reading decides at least ${HIGH_IMPACT * 100}% of the steel and nothing else confirms it. No doubt is recorded for it, so it is not asked. Check these first if you have time. ${HIGH_IMPACT * 100}% is a planning value of this product, not a standard.`,
  anomalies: 'Much more or less steel than like members. An unusual quantity is not proof of a mistake.',
  routine: 'No exception was found. That is not proof that they were read correctly.',
  aside: 'Left open on purpose. They still block approval.',
}
export type Group = { id: string; section: Section; title: string; /** Why these items stand together. Empty for a single item. */ why: string; items: Item[]; memberIds: string[]; /** Each member once. */ steelKg: number }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const lower = (s: string) => s.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())

/** The first span of the run of continuous spans that a beam belongs to. */
export function runs(links: Link[]): (id: string) => string {
  const before = new Map(links.flatMap((l) => (l.kind === 'continues-into' && l.to !== null ? [[l.to, l.from] as const] : [])))
  return (id) => { const seen = new Set<string>(); let at = id; while (before.has(at) && !seen.has(at)) { seen.add(at); at = before.get(at)! } return at }
}

function baseSection(project: Project, i: Item, stops: Set<string>): Section {
  if (i.status !== 'open') return 'aside'
  if (i.priority === 'critical' || i.stopsQuantity || i.tasks.some((t) => t.current === null) || i.links.some((l) => stops.has(l.id))) return 'blockers'
  if (i.kind === 'anomaly') return 'anomalies'
  if (i.kind === 'members' || i.kind === 'recheck') return 'impact'
  if (i.kind === 'check') return i.optional ? 'optional' : i.priority !== 'routine' ? 'impact' : 'routine'
  // A connection that a person entered, or that was marked doubtful, is not a routine reading.
  if (i.kind === 'link-check') return i.links.some((l) => l.status !== 'extracted' && l.status !== 'cross-checked') ? 'impact' : 'routine'
  if (i.about && i.about.status !== 'CONFLICT') return i.about.assumption !== null || i.about.nature === 'estimating assumption' || i.about.nature === 'engineer decision' || i.about.status === 'PROVISIONAL' ? 'estimates' : 'conflicts'
  if (i.kind === 'question') return issueOf(project.fields.find((f) => f.id === i.id)!) === 'assumption' ? 'estimates' : 'conflicts'
  return 'conflicts'
}

type Root = { key: string; title?: string; why?: string }
/**
 * What an item waits for. Two items share a root only when the project records it: the same named unknown, one failed comparison
 * of one member type, one schedule sheet, or one run of continuous spans. Like wording or an equal number is never enough.
 */
function rootOf(project: Project, i: Item, section: Section, runOf: (id: string) => string, kindOf: Map<string, string>): Root {
  if (i.about) return i.about.root ? { key: `root:${i.about.root}`, title: i.about.root, why: 'These questions wait for the same unknown' } : { key: i.id }
  if (i.kind === 'question') {
    const f = project.fields.find((x) => x.id === i.id)!
    return f.failedChecks.length && project.types.some((t) => t.id === f.owner) ? { key: `field:${f.owner}|${issueOf(f)}|${f.failedChecks.join('|')}`, why: 'One comparison failed for all of them' } : { key: i.id }
  }
  if ((i.kind === 'check' || i.kind === 'link-check') && section === 'routine') {
    const starts = new Set(i.memberIds.map(runOf))
    const kinds = new Set(i.memberIds.map((id) => kindOf.get(id)))
    if (kinds.size !== 1) return { key: i.id }
    const [kind] = kinds
    if (kind === 'beam') return starts.size === 1 ? { key: `run:${[...starts][0]}`, why: 'One continuous beam, drawn in one elevation' } : { key: i.id }
    const box = i.evidence.find((b) => b.role === 'value')
    const sheet = box && project.sources.find((s) => s.id === box.source)?.sheets.find((s) => s.page === box.page)
    return i.kind === 'check' && box ? { key: `sheet:${kind}:${box.source}:${box.page}`, title: `${kind === 'footing' ? 'Footings' : 'Columns'} on sheet ${sheet?.sheet || `page ${box.page}`}`, why: 'Read from one sheet. Each type is still checked by itself' } : { key: i.id }
  }
  return { key: i.id }
}

const cache = new WeakMap<Item[], Group[]>()
/** Groups of the whole queue. Sections depend on all items, so this is worked out once and then filtered. */
export function reviewGroups(project: Project, items: Item[]): Group[] {
  let groups = cache.get(items)
  if (!groups) cache.set(items, (groups = build(project, items)))
  return groups
}
/** Steel that rests on one value: every calculated bar group that uses it. Values share bar groups, so these must not be added up. */
export function steelOnValue(project: Project): Map<string, number> {
  const on = new Map<string, number>()
  for (const m of evaluate(project).estimate.members) for (const g of m.groups) if (g.kg) for (const id of new Set(g.inputs.map((i) => i.fieldId))) on.set(id, (on.get(id) ?? 0) + g.kg)
  return on
}
/** Single readings without a doubt, and without a second source, that decide a large share of the steel. */
const heavyCache = new WeakMap<Project, Set<string>>()
export function heavyReadings(project: Project): Set<string> {
  const known = heavyCache.get(project)
  if (known) return known
  const total = evaluate(project).estimate.total.knownKg
  const on = steelOnValue(project)
  const heavy = new Set(project.fields.filter((f) => isUndoubted(f) && !f.agreesWith && total > 0 && (on.get(f.id) ?? 0) >= HIGH_IMPACT * total).map((f) => f.id))
  heavyCache.set(project, heavy)
  return heavy
}
export type LightReading = { fieldId: string; itemId: string; memberIds: string[]; /** Steel that rests on it. null: nothing calculated uses it yet. */ kg: number | null; /** Some bar groups that use it have no quantity, so more steel may rest on it. */ partly: boolean }
/** Single readings below the planning value, now without an exception. Listed so that a wrong one can still be found; unknown weight first, then the heaviest. */
export function lightReadings(project: Project, items: Item[]): LightReading[] {
  const on = steelOnValue(project), heavy = heavyReadings(project)
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const waiting = new Set(evaluate(project).estimate.members.flatMap((m) => m.groups).filter((g) => g.kg === null).flatMap((g) => g.inputs.map((i) => i.fieldId)))
  return reviewGroups(project, items).filter((g) => g.section === 'routine').flatMap((g) => g.items).flatMap((i) => i.tasks.flatMap((t): LightReading[] => {
    const f = fields.get(t.fieldId)!
    return isUndoubted(f) && !f.agreesWith && !heavy.has(f.id) ? [{ fieldId: f.id, itemId: i.id, memberIds: t.memberIds, kg: on.get(f.id) ?? null, partly: waiting.has(f.id) }] : []
  })).sort((a, b) => Number(b.kg === null) - Number(a.kg === null) || (b.kg ?? 0) - (a.kg ?? 0) || (a.fieldId < b.fieldId ? -1 : 1))
}
function build(project: Project, items: Item[]): Group[] {
  const { estimate } = evaluate(project)
  const kgOf = new Map(estimate.members.map((m) => [m.memberId, m.knownKg]))
  const kindOf = new Map(project.members.map((m) => [m.id, m.kind as string]))
  const stops = new Set(connectionReport(project).filter((c) => c.stopsQuantity).map((c) => c.link.id))
  const runOf = runs(project.links)
  const rank = (s: Section) => (s === 'aside' ? SECTIONS.length : SECTIONS.indexOf(s))
  const byKey = new Map<string, { section: Section; root: Root; items: Item[] }>()
  for (const i of items) {
    const section = baseSection(project, i, stops)
    const root = rootOf(project, i, section, runOf, kindOf)
    // Work that was set aside keeps its own place, or its group would hide that the rest is still open.
    const key = section === 'aside' ? `aside|${i.id}` : root.key
    const g = byKey.get(key)
    if (!g) byKey.set(key, { section, root, items: [i] })
    else { g.items.push(i); if (rank(section) < rank(g.section)) g.section = section }
  }
  const groups = [...byKey].map(([id, { section, root, items: own }]): Group => {
    const memberIds = [...new Set(own.flatMap((i) => i.memberIds))]
    return { id, section, items: own, memberIds, steelKg: memberIds.reduce((kg, m) => kg + (kgOf.get(m) ?? 0), 0), title: own.length === 1 ? own[0].title : titleOf(project, root, own, memberIds), why: own.length === 1 ? '' : root.why ?? '' }
  })
  // Within "stops a calculation": critical first, then what the estimator can read from the drawing, then what frees most bar groups.
  return groups.sort(compareGroups)
}
function titleOf(project: Project, root: Root, items: Item[], members: string[]): string {
  if (root.title) return root.title
  if (items[0].kind === 'question') {
    const f = items.map((i) => project.fields.find((x) => x.id === i.id)!)
    return `${f.map((x, n) => (n ? label(x.name).toLowerCase() : label(x.name))).join(' and ')}, ${lower(ownerLabel(project, f[0].owner))}`
  }
  return `${members.length > 2 ? `${members[0]} to ${members.at(-1)}` : members.join(' and ')}: values and connections`
}

/** The groups that still hold one of these items, with only those items in them. The order of the groups stays. */
export function narrowed(groups: Group[], shown: Item[]): Group[] {
  const keep = new Set(shown.map((i) => i.id))
  return groups.flatMap((g) => { const items = g.items.filter((i) => keep.has(i.id)); return items.length ? [items.length === g.items.length ? g : { ...g, items }] : [] })
}

/** Where the review stands, counted from the project. Exceptions are what a person is asked; routine work stays available and is never counted as checked. */
export function reviewSummary(state: ReviewState, items: Item[]) {
  const { project } = state
  const groups = reviewGroups(project, items)
  const exceptions = groups.filter((g) => !isRoutine(g.section) && g.section !== 'aside')
  const routine = groups.filter((g) => isRoutine(g.section))
  const itemsIn = (list: Group[]) => list.reduce((n, g) => n + g.items.length, 0)
  const valuesIn = (list: Group[]) => list.reduce((n, g) => n + g.items.reduce((k, i) => k + i.tasks.length + i.links.length, 0), 0)
  const { estimate } = evaluate(project)
  const all = estimate.members.flatMap((m) => m.groups)
  const checkedKg = coverage(state).checked.kg
  const accepted = [...valueStatuses(state).values()].filter((s) => s === 'accepted').length
  return {
    items: items.length, exceptions: exceptions.length, exceptionItems: itemsIn(exceptions), shared: itemsIn(exceptions) - exceptions.length,
    unknownEffect: exceptions.filter((g) => g.items.some(effectUnknown)).length, routine: routine.length, routineItems: itemsIn(routine), routineValues: valuesIn(routine), aside: itemsIn(groups.filter((g) => g.section === 'aside')),
    optional: groups.filter((g) => g.section === 'optional').length,
    members: new Set(exceptions.filter((g) => !g.items.some((i) => i.kind === 'members')).flatMap((g) => g.memberIds)).size,
    blockers: groups.filter((g) => g.section === 'blockers').length, missingGroups: all.filter((g) => g.kg === null).length, estimatedGroups: all.filter((g) => supportOf(project, g)).length,
    checkedKg, checkedShare: estimate.total.knownKg ? checkedKg / estimate.total.knownKg : 0, accepted,
  }
}
