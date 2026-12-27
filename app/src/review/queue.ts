// The review queue the screens show: unchecked values grouped into questions, with a priority and the reason for it.
import type { Box, Field, IssueKind, Link, Project, Question } from '../model/project.ts'
import { ISSUE_FILTER, isClosed, issueOf, isVerified } from '../model/project.ts'
import { byRelevance } from './evidence.ts'
import { groupLabel, label, ownerLabel } from './labels.ts'
import { optionEffects, questionSteel } from './questions.ts'
import { evaluate, type ReviewState } from './state.ts'
import { judgedUnusual, openUnusual } from './judgement.ts'
import { isRoutine, reviewGroups, runs, type Section, heavyReadings, HIGH_IMPACT } from './groups.ts'
import { reviewTasks, type ReviewTask } from './tasks.ts'
import { gapId, orphanGaps } from './coverage.ts'
import { compareItems, effectUnknown } from './priority.ts'

/** F003 categories. routine: read without a problem, but no person has checked it yet. */
export const PRIORITIES = ['critical', 'high', 'medium', 'low', 'unassessed', 'routine'] as const
export type Priority = (typeof PRIORITIES)[number]
export type Effort = 'quick' | 'moderate' | 'detailed'
export type ItemStatus = 'open' | 'deferred' | 'info-requested'

export type Item = {
  id: string
  /** task: an interpretation, conflict or gap that several members share. question: one doubtful value. check: values to compare with the drawing. recheck: a correction awaiting its check. anomaly: an unusual quantity; it stays until all values of the member are checked, and blocks nothing by itself. */
  kind: 'task' | 'question' | 'check' | 'recheck' | 'link' | 'link-check' | 'members' | 'finding' | 'anomaly'
  title: string
  question: string
  priority: Priority
  reason: string
  issue: string | null
  status: ItemStatus
  effort: Effort
  tasks: ReviewTask[]
  links: Link[]
  memberIds: string[]
  exceptions: string[]
  evidence: Box[]
  steelCoveredKg: number
  /** Largest supported difference. null = not known, which is never the same as none. */
  differenceKg: number | null
  /** Set for a task. */
  about?: Question
  /** Something has no quantity until this is answered. */
  stopsQuantity?: boolean
  /** How many bar groups wait for it. */
  stops?: number
  /** Set for an unusual quantity: what may cause it. */
  facts?: string[]
  /** False for routine checks, where no other value has been read. */
  hasDoubt: boolean
  /** A heavy reading with no recorded doubt and no other open concern: listed for optional checking. */
  optional?: boolean
}

const END: Record<Link['kind'], string> = { 'left-support': 'left end', 'right-support': 'right end', 'continues-into': 'next span', supports: 'column above', 'on-grid': 'gridline' }
const WHY: Record<IssueKind, string> = {
  'unreadable': 'The value could not be read',
  'conflicting-readings': 'Two places on the drawings give different values',
  'dimension-not-matched': 'Only one reading exists. The software did not find the matching dimension on the plan',
  'uncorroborated': 'Only one reading exists, and nothing else confirms it',
  'missing': 'The value is not given, so the steel cannot be calculated',
  'invalid-notation': 'The note is not in a form that can be calculated',
  'ambiguous-association': 'It is not clear which member this note belongs to',
  'duplicate-or-missing-member': 'A member may be repeated or missing',
  'conflicting-revisions': 'Two drawing revisions differ',
  'support-geometry': 'The support is not clear',
  'continuity': 'It is not clear whether the bars continue',
  'assumption': 'The value rests on an assumption',
  'standards-conflict': 'The drawing and a checked reference differ',
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const linkTitle = (l: Link) =>
  l.kind === 'continues-into' ? `${l.from} bars continue into ${l.to ?? 'an unknown beam'}` : l.kind === 'supports' ? `${l.from} supports ${l.to ?? 'an unknown column'}` : `${l.from} ${END[l.kind]}: ${l.to ?? 'unknown'}`

const uniqueBoxes = (boxes: Box[]) => [...new Map(boxes.map((b) => [JSON.stringify([b.source, b.page, b.rect]), b])).values()]

function fieldItem(project: Project, t: ReviewTask, f: Field): Item {
  const name = label(f.name)
  const where = ownerLabel(project, f.owner)
  const shared = t.memberIds.length > 1 ? `, and ${t.memberIds.length} members share it` : ''
  const differenceKg = t.possibleKg ? t.possibleKg.high - t.possibleKg.low : null
  const common = { id: f.id, tasks: [t], links: [], memberIds: t.memberIds, exceptions: t.exceptions, evidence: t.evidence, steelCoveredKg: t.steelCoveredKg, status: t.status, issue: t.issue }
  if (f.status === 'corrected') {
    return { ...common, kind: 'recheck', title: `${name}, ${where}`, question: `Is the corrected ${name.toLowerCase()} right?`, priority: 'medium', reason: `Corrected, but not yet checked${shared}`, effort: 'quick', differenceKg, hasDoubt: true }
  }
  const issue = issueOf(f)
  const why = issue ? WHY[issue] : (f.failedChecks[0] ?? 'Marked for review, with no cause recorded')
  return {
    ...common, kind: 'question', title: `${name}, ${where}`, question: `What ${name.toLowerCase()} does the drawing give for ${where}?`,
    priority: f.issue || f.failedChecks.length ? 'high' : 'unassessed', reason: `${why}${shared}`, effort: f.value === null ? 'detailed' : 'moderate', differenceKg, hasDoubt: true,
  }
}

const TASK_ISSUE: Record<Question['status'], string> = { CONFLICT: 'inconsistency', MISSING_INFORMATION: 'missing information', ENGINEER_CLARIFICATION: 'engineering conflict', PROVISIONAL: 'assumption', NEEDS_REVIEW: 'extraction uncertainty', DEFERRED: 'missing information', CONFIRMED: '', CORRECTED: '' }
/** Priority by rule, with the reason in words. No score: what is missing or in conflict comes first, then what is assumed. */
function taskItem(project: Project, q: Question, covered: (ids: string[]) => number): Item {
  const { missing, estimated } = questionSteel(project, q)
  const effects = optionEffects(project, q)
  const known = effects.flatMap((e) => (e.differenceKg === null ? [] : [Math.abs(e.differenceKg)]))
  const largest = known.length ? Math.max(...known) : 0
  const reason = [
    missing.length ? `${plural(missing.length, 'bar group')} cannot be calculated until this is settled` : '',
    q.status === 'CONFLICT' ? 'The drawings give more than one answer' : '',
    estimated.length ? `${plural(estimated.length, 'bar group')} ${estimated.length === 1 ? 'rests' : 'rest'} on an assumption` : '',
    !missing.length && !estimated.length && q.status !== 'CONFLICT' ? { PROVISIONAL: 'A provisional answer is in use', NEEDS_REVIEW: 'The reading needs a person', ENGINEER_CLARIFICATION: 'Waiting for the structural engineer', DEFERRED: 'Set aside', MISSING_INFORMATION: 'The information was not found', CONFIRMED: '', CORRECTED: '' }[q.status] : '',
  ].filter(Boolean).join('. ')
  return {
    id: q.id, kind: 'task', about: q, title: q.title, question: q.question, reason: q.memberIds.length ? `${reason}. ${plural(q.memberIds.length, 'member')} affected` : reason,
    priority: missing.length || q.status === 'CONFLICT' ? 'high' : 'medium', issue: TASK_ISSUE[q.status],
    status: q.status === 'DEFERRED' ? 'deferred' : q.status === 'ENGINEER_CLARIFICATION' ? 'info-requested' : 'open', effort: q.options.length ? 'moderate' : 'detailed',
    tasks: [], links: [], memberIds: q.memberIds, exceptions: [], evidence: byRelevance(project, q.evidence), stopsQuantity: missing.length > 0, stops: missing.length, steelCoveredKg: covered(q.memberIds), hasDoubt: true,
    // An alternative without a calculable effect leaves the difference unknown, unless another one already shows a size.
    differenceKg: missing.length || (!largest && effects.some((e) => e.differenceKg === null)) || !effects.length ? null : largest,
  }
}

/** Every open piece of review work, most useful first. Recalculated from the current state, so corrections reorder it. */
export function reviewQueue(state: ReviewState): Item[] {
  const { project } = state
  const { estimate, findings } = evaluate(project)
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const kgOf = new Map(estimate.members.map((m) => [m.memberId, m.knownKg]))
  const covered = (ids: string[]) => ids.reduce((kg, id) => kg + (kgOf.get(id) ?? 0), 0)
  const items: Item[] = []
  /** Bar groups without a quantity, by the value they wait for. */
  const waiting = new Map<string, number>()
  for (const m of estimate.members) for (const g of m.groups) if (g.kg === null) for (const id of new Set(g.unresolved.flatMap((u) => (u.fieldId ? [u.fieldId] : [])))) waiting.set(id, (waiting.get(id) ?? 0) + 1)
  const checks = new Map<string, ReviewTask[]>()
  /** A type with one member and that member are one thing to a reviewer. */
  const onlyMember = new Map(project.members.filter((m) => project.members.filter((x) => x.typeId === m.typeId).length === 1).map((m) => [m.id, m.typeId]))
  const groupOwner = new Map(project.groups.map((g) => [g.id, g.owner]))

  const openQuestions = (project.questions ?? []).filter((q) => !isClosed(q))
  for (const q of openQuestions) items.push(taskItem(project, q, covered))
  /** Values asked inside an open question are not asked again one by one. A corrected one still gets its own check. */
  const absorbed = new Set(openQuestions.flatMap((q) => q.fieldIds))

  for (const t of reviewTasks(state)) {
    const f = fields.get(t.fieldId)!
    if (absorbed.has(f.id) && f.status !== 'corrected') continue
    if (t.kind === 'resolve' || f.status === 'corrected') items.push({ ...fieldItem(project, t, f), stops: waiting.get(f.id) ?? 0 })
    else {
      // One item for a member or type, however many bar groups its values belong to: they are read from the same detail.
      const at = f.overrides ? f.owner : groupOwner.get(f.owner) ?? f.owner
      const owner = f.overrides ? at : onlyMember.get(at) ?? at
      checks.set(owner, [...(checks.get(owner) ?? []), t])
    }
  }
  const order = new Map(project.fields.map((f, i) => [f.id, i]))
  const heavy = heavyReadings(project)
  /** Members with another open concern. A heavy reading on one of them is still asked. */
  const concerned = new Set([...openUnusual(state).map((u) => u.memberId), ...findings.filter((f) => f.kind !== 'unknown-connection').flatMap((f) => f.memberIds)])
  for (const [owner, tasks] of checks) {
    // The order they were read in follows the schedule, so rows and drawing run the same way.
    tasks.sort((a, b) => order.get(a.fieldId)! - order.get(b.fieldId)!)
    const own = tasks.filter((t) => fields.get(t.fieldId)!.overrides)
    const memberIds = [...new Set(tasks.flatMap((t) => t.memberIds))]
    const where = ownerLabel(project, owner)
    const large = tasks.filter((t) => heavy.has(t.fieldId)).length
    const different = own.map((t) => {
      const f = fields.get(t.fieldId)!
      return `${label(f.name)} is ${f.value} where the other members use ${fields.get(f.overrides!)?.value ?? 'an unknown value'}`
    })
    const asked = own.length > 0 || tasks.some((t) => heavy.has(t.fieldId) && t.memberIds.some((id) => concerned.has(id)))
    items.push({
      id: `check:${owner}`, kind: 'check', title: own.length ? `${label(fields.get(own[0].fieldId)!.name)}, ${where} only` : groupLabel(project, owner), tasks, links: [], memberIds, exceptions: [],
      question: tasks.length === 1 ? 'Does this value match the drawing?' : `Do these ${tasks.length} values match the drawing?`,
      priority: asked ? 'medium' : 'routine', optional: large > 0 && !asked, issue: own.length ? 'inconsistency' : null, status: 'open',
      reason: own.length ? different.join('; ') : large ? `${large === tasks.length ? 'Each value decides' : `${large} of the ${tasks.length} values ${large === 1 ? 'decides' : 'each decide'}`} at least ${HIGH_IMPACT * 100}% of the steel. Read once, with no second source` : `${plural(tasks.length, 'value')} read without a problem, not yet checked by a person`,
      effort: tasks.length <= 6 ? 'quick' : 'moderate', evidence: uniqueBoxes(tasks.flatMap((t) => t.evidence)), steelCoveredKg: covered(memberIds), differenceKg: null, hasDoubt: own.length > 0,
    })
  }

  const askedLinks = new Set(openQuestions.flatMap((q) => q.linkIds ?? []))
  const linkChecks = new Map<string, Link[]>()
  /** The first span of a run of continuous spans: their supports are checked together, on one drawing. */
  const runOf = runs(project.links)
  for (const l of project.links) {
    if (isVerified(l) || askedLinks.has(l.id)) continue
    const steel = l.kind !== 'supports' && l.kind !== 'on-grid'
    const base = { tasks: [], exceptions: [], memberIds: [l.from], steelCoveredKg: covered([l.from]), differenceKg: null, issue: 'missing information', hasDoubt: true } as const
    const status: ItemStatus = l.status === 'deferred' || l.status === 'info-requested' ? l.status : 'open'
    if (l.to === null) {
      items.push({
        ...base, tasks: [], exceptions: [], memberIds: [l.from], id: `link:${l.id}`, kind: 'link', title: l.kind === 'left-support' || l.kind === 'right-support' ? `Support at the ${END[l.kind]} of ${l.from}` : `${l.from}, ${END[l.kind]}`, links: [l], evidence: l.evidence, status, effort: 'moderate',
        question: l.kind === 'continues-into' ? `Which beam do the bars of ${l.from} continue into?` : l.kind === 'supports' ? `Which column does ${l.from} support?` : `What does the ${END[l.kind]} of ${l.from} rest on?`,
        priority: steel ? 'high' : 'low', reason: steel ? 'The support is unknown; it decides bar lengths and what is counted twice' : 'Not recorded; it does not change the steel',
      })
    } else { const at = runOf(l.from); linkChecks.set(at, [...(linkChecks.get(at) ?? []), l]) }
  }
  for (const [from, links] of linkChecks) {
    const spans = [...new Set(links.map((l) => l.from))]
    const steel = links.some((l) => l.kind !== 'supports' && l.kind !== 'on-grid')
    items.push({
      id: `links:${from}`, kind: 'link-check', title: `${spans.length > 1 ? `${from} and ${plural(spans.length - 1, 'more span')}` : from}, connections`, question: links.length === 1 ? 'Is this connection right?' : `Are these ${links.length} connections right?`, links, tasks: [], exceptions: [], memberIds: spans,
      evidence: uniqueBoxes(links.flatMap((l) => l.evidence)), priority: steel ? 'routine' : 'low', issue: null, status: 'open', effort: 'quick', steelCoveredKg: covered(spans), differenceKg: null, hasDoubt: false,
      reason: steel ? 'Supports decide bar lengths and what is counted twice' : 'Reported only; it does not change the steel',
    })
  }

  for (const f of findings) if (f.kind !== 'unknown-connection') {
    items.push({
      id: `finding:${f.id}`, kind: 'finding', title: f.message, question: f.message, priority: f.blocking ? 'critical' : 'medium', reason: f.kind === 'wrong-connection' ? 'The recorded connection cannot be right' : 'The same steel may be counted twice',
      issue: 'inconsistency', status: 'open', effort: 'detailed', tasks: [], links: [], memberIds: f.memberIds, exceptions: [], evidence: uniqueBoxes(project.members.filter((m) => f.memberIds.includes(m.id)).flatMap((m) => m.evidence)),
      steelCoveredKg: covered(f.memberIds), differenceKg: null, hasDoubt: true,
    })
  }
  // Nothing else in the queue would lead to these gaps, for example a checked value that the calculator refuses.
  for (const g of orphanGaps(project)) {
    const title = `No quantity for ${g.memberIds.length > 3 ? plural(g.memberIds.length, 'member') : g.memberIds.join(', ')}: ${label(g.input).toLowerCase()}`
    items.push({
      id: gapId(g), kind: 'finding', title, question: title, priority: 'high', reason: `${g.reason.replace(/^./, (c) => c.toUpperCase())}. ${g.groups.length ? `${plural(g.groups.length, 'bar group')} cannot be calculated` : 'No bar group is recorded, so no steel is counted'}`,
      issue: 'missing information', status: 'open', effort: 'detailed', tasks: [], links: [], memberIds: g.memberIds, exceptions: [], evidence: uniqueBoxes(project.members.filter((m) => g.memberIds.includes(m.id)).flatMap((m) => m.evidence)),
      steelCoveredKg: covered(g.memberIds), differenceKg: null, hasDoubt: true, stopsQuantity: true, stops: g.groups.length,
    })
  }
  for (const u of openUnusual(state)) if (estimate.members.find((m) => m.memberId === u.memberId)!.verification !== 'verified') {
    const m = project.members.find((x) => x.id === u.memberId)!
    const old = judgedUnusual(state, u)?.judgement
    items.push({
      id: `unusual:${u.memberId}`, kind: 'anomaly', title: `${u.memberId} carries ${u.times > 1 ? 'more' : 'less'} steel than like beams`, question: `Is the steel of ${u.memberId} read correctly?`, facts: u.facts,
      reason: `${u.times.toFixed(1)} times the middle value of ${plural(u.peers, 'beam')} of its size, for each metre of clear span. ${u.explained ? 'A possible reason was found, which is not proof' : 'No reason was found here'}${old ? `. ${old.by} accepted it earlier (${old.reason}), but something it rests on has changed` : ''}`,
      priority: 'medium', issue: 'inconsistency', status: 'open', effort: 'moderate', tasks: [], links: [], memberIds: [u.memberId], exceptions: [],
      evidence: byRelevance(project, uniqueBoxes([...project.fields.filter((f) => f.owner === m.id && f.name === 'clearSpan').flatMap((f) => f.evidence), ...m.evidence])), steelCoveredKg: covered([u.memberId]), differenceKg: null, hasDoubt: true,
    })
  }
  if (!state.memberList) {
    const all = project.members.filter((m) => m.inScope)
    items.push({
      id: 'members', kind: 'members', title: 'Member list', question: `Does the drawing show these ${plural(all.length, 'member')} and no others?`, priority: 'medium', reason: 'A missed member would leave out its steel, and no other check would show it',
      issue: 'missing information', status: 'open', effort: 'quick', tasks: [], links: [], memberIds: all.map((m) => m.id), exceptions: [], evidence: uniqueBoxes(all.flatMap((m) => m.evidence)), steelCoveredKg: estimate.total.knownKg, differenceKg: null, hasDoubt: true,
    })
  }
  return items.sort(compareItems)
}

const difference = (i: Item) => (i.differenceKg ?? (i.hasDoubt ? Infinity : -1))
const descending = (a: number, b: number) => (a === b ? 0 : b > a ? 1 : -1)

export type QueueView = { status: 'open' | 'aside' | 'all'; priority: Priority | 'all'; kind: 'all' | 'footing' | 'column' | 'beam'; issue: string; quick: boolean; section: Section | 'all'; /** queue: what needs a person. routine: read without an exception, for optional checks. */ tab: 'queue' | 'routine' | 'heavy' | 'settled'; /** Only decisions whose effect in kg is unknown. */ unknown: boolean; /** Groups shown with their items. */ opened: string[]; search: string; sort: 'recommended' | 'difference' | 'steel' | 'members' | 'effort' }
/** What a person is asked by default: every open item except routine checks. */
export const exceptionsOf = (project: Project, items: Item[]) => reviewGroups(project, items).filter((g) => !isRoutine(g.section) && g.section !== 'aside').flatMap((g) => g.items)
export const DEFAULT_VIEW: QueueView = { status: 'open', priority: 'all', kind: 'all', issue: 'all', quick: false, section: 'all', tab: 'queue', unknown: false, opened: [], search: '', sort: 'recommended' }
export const ISSUES = [...new Set([...Object.values(ISSUE_FILTER), 'assumption'])]

const EFFORTS: Effort[] = ['quick', 'moderate', 'detailed']
/** Applies filters and sorting. The workspace walks this same list, so Next follows what the estimator sees. */
export function viewQueue(project: Project, items: Item[], v: QueueView): Item[] {
  const kindOf = new Map(project.members.map((m) => [m.id, m.kind]))
  const words = v.search.trim().toLowerCase()
  const sectionOf = new Map(reviewGroups(project, items).flatMap((g) => g.items.map((i) => [i.id, g.section] as const)))
  const list = items.filter((i) =>
    (v.tab === 'routine') === isRoutine(sectionOf.get(i.id))
    && (v.section === 'all' || sectionOf.get(i.id) === v.section)
    && (v.status === 'all' || (v.status === 'open') === (i.status === 'open'))
    && (v.priority === 'all' || i.priority === v.priority)
    && (v.kind === 'all' || i.memberIds.some((id) => kindOf.get(id) === v.kind))
    && (v.issue === 'all' || i.issue === v.issue)
    && (!v.unknown || effectUnknown(i))
    && (!v.quick || i.effort === 'quick')
    && (!words || `${i.title} ${i.reason} ${i.memberIds.join(' ')}`.toLowerCase().includes(words)))
  if (v.sort === 'recommended') return list
  // Critical items stay on top whatever the sort (F003 section 3).
  const by: Record<Exclude<QueueView['sort'], 'recommended'>, (a: Item, b: Item) => number> = {
    difference: (a, b) => descending(difference(a), difference(b)),
    steel: (a, b) => descending(a.steelCoveredKg || Infinity, b.steelCoveredKg || Infinity),
    members: (a, b) => b.memberIds.length - a.memberIds.length,
    effort: (a, b) => EFFORTS.indexOf(a.effort) - EFFORTS.indexOf(b.effort),
  }
  const order = by[v.sort]
  return [...list].sort((a, b) => Number(b.priority === 'critical') - Number(a.priority === 'critical') || order(a, b) || compareItems(a, b))
}
