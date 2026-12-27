// Overview checks (F002). Each says what it compared. A check that cannot run says so; it never counts as a pass.
import { fieldLookup } from '../engine/calculate.ts'
import { isClosed, issueOf, isVerified, type Member, type Project } from '../model/project.ts'
import { connectionReport } from './connections.ts'
import { openUnusual } from './judgement.ts'
import { FEWEST_PEERS, UNUSUAL, unusualSpans } from './unusual.ts'
import { label, ownerLabel } from './labels.ts'
import { evaluate, finalBlockers, type ReviewState } from './state.ts'
import { exceptionsOf, type Item } from './queue.ts'
import { runs } from './groups.ts'
import { isUndoubted, valueStatuses } from './status.ts'

export type Check = {
  id: string
  name: string
  /** What the result rests on, so arithmetic is never mistaken for an engineering rule. */
  basis: 'Completeness' | 'Arithmetic' | 'Connections' | 'Comparison' | 'Engineering rule' | 'Benchmark'
  result: 'pass' | 'attention' | 'info' | 'not-evaluated'
  detail: string
  /** Review item or member to open. */
  itemId?: string
  memberId?: string
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A long list of members, shortened so that the text stays readable. */
const names = (ids: string[], joiner = ', ') => (ids.length > 5 ? `${ids.slice(0, 4).join(', ')} and ${ids.length - 4} more` : ids.join(joiner))

const LENGTH: Record<Member['kind'], string> = { footing: 'length', column: 'height', beam: 'clearSpan' }
/** Concrete of one member as a plain block, from its recorded sizes. null: a size is missing, zero or not a number. */
export function concreteM3(lookup: ReturnType<typeof fieldLookup>, m: Member): number | null {
  const sides = ['width', 'depth', LENGTH[m.kind]].map((n) => lookup(n, m))
  if (sides.some((f) => typeof f !== 'object' || typeof f.value !== 'number' || f.value <= 0)) return null
  return sides.reduce((v, f) => v * ((f as { value: number }).value / 1000), 1)
}
/** Total kg over total m³ for a category. Averaging each member's ratio would overweight small members (F002 section 4.2). */
export function steelPerVolume(project: Project, kind: Member['kind']): { kgPerM3: number; m3: number } | { missing: string } {
  const { byKind } = evaluate(project).estimate
  if (!byKind[kind].complete) return { missing: 'some steel is still unknown' }
  const lookup = fieldLookup(project)
  let m3 = 0
  for (const m of project.members) if (m.inScope && m.kind === kind) {
    const own = concreteM3(lookup, m)
    if (own === null) return { missing: `${m.id} has no complete concrete size` }
    m3 += own
  }
  return m3 > 0 ? { kgPerM3: byKind[kind].knownKg / m3, m3 } : { missing: 'no members' }
}

export function plausibility(state: ReviewState): Check[] {
  const { project } = state
  const { estimate, findings } = evaluate(project)
  const checks: Check[] = []
  const add = (c: Check) => checks.push(c)
  const n = estimate.members.length

  add(state.memberList
    ? { id: 'list', name: 'All members are in the list', basis: 'Completeness', result: 'pass', detail: `${plural(n, 'member')} confirmed by ${state.memberList.by}` }
    : { id: 'list', name: 'All members are in the list', basis: 'Completeness', result: 'attention', detail: `${plural(n, 'member')} listed; nobody has compared them with the plan`, itemId: 'members' })
  const repeated = findings.filter((f) => f.kind === 'duplicate-member')
  add({ id: 'repeated', name: 'No member is listed twice', basis: 'Completeness', result: repeated.length ? 'attention' : 'pass', detail: repeated[0]?.message ?? `${plural(n, 'member')} at different places`, ...(repeated[0] ? { itemId: `finding:${repeated[0].id}` } : {}) })
  const unknown = estimate.members.filter((m) => !m.complete)
  add({ id: 'calculated', name: 'Every bar group has a quantity', basis: 'Completeness', result: unknown.length ? 'attention' : 'pass', ...(unknown[0] ? { memberId: unknown[0].memberId } : {}),
    detail: unknown.length ? `${names(unknown.map((m) => m.memberId))}: ${unknown[0].unresolved[0].input} ${unknown[0].unresolved[0].reason}` : `${plural(estimate.members.flatMap((m) => m.groups).length, 'bar group')} calculated` })

  const byMember = estimate.members.reduce((kg, m) => kg + m.knownKg, 0)
  const byDiameter = Object.values(estimate.total.byDiameter).reduce((a, b) => a + b, 0)
  const agree = Math.abs(byMember - byDiameter) < 1e-6
  add({ id: 'sums', name: 'Totals agree by member and by diameter', basis: 'Arithmetic', result: agree ? 'pass' : 'attention', detail: agree ? 'Both ways of adding give the same total' : `They differ by ${Math.abs(byMember - byDiameter).toFixed(3)} kg` })
  const twice = findings.filter((f) => f.kind === 'duplicate-steel')
  add({ id: 'twice', name: 'No bar is counted twice', basis: 'Arithmetic', result: twice.length ? 'attention' : 'pass', detail: twice[0]?.message ?? 'Bars through several members are measured once', ...(twice[0] ? { itemId: `finding:${twice[0].id}` } : {}) })

  if (project.links.length) {
    const wrong = findings.filter((f) => f.kind === 'wrong-connection')
    const all = connectionReport(project)
    const missing = all.filter((c) => c.class === 'missing'), stops = missing.filter((c) => c.stopsQuantity), unchecked = all.filter((c) => c.class !== 'missing' && c.class !== 'checked')
    const first = stops[0]?.link ?? missing[0]?.link
    const asked = project.questions?.find((q) => first && q.linkIds?.includes(first.id) && !isClosed(q))
    const parts = [
      wrong.length ? `${plural(wrong.length, 'connection')} cannot be right` : '',
      missing.length ? `${plural(missing.length, 'support')} not known${stops.length ? `; ${stops.length} of them ${stops.length === 1 ? 'stops' : 'stop'} a calculation` : '; none of them stops a calculation'}` : '',
      unchecked.length ? `${plural(unchecked.length, 'connection')} found on the drawings, waiting for a person to check` : '',
    ].filter(Boolean)
    add({ id: 'links', name: 'Beam supports are known', basis: 'Connections', result: wrong.length || missing.length ? 'attention' : unchecked.length ? 'info' : 'pass', detail: parts.join('. ') || `${plural(all.length, 'connection')} checked`,
      ...(wrong[0] ? { itemId: `finding:${wrong[0].id}` } : first ? { itemId: asked?.id ?? `link:${first.id}` } : unchecked[0] ? { itemId: `links:${runs(project.links)(unchecked[0].link.from)}` } : {}) })
  }

  const differing = project.fields.filter((f) => issueOf(f) === 'conflicting-readings' && !isVerified(f))
  add({ id: 'conflicts', name: 'Sources agree with each other', basis: 'Comparison', result: differing.length ? 'attention' : 'pass', ...(differing[0] ? { itemId: differing[0].id } : {}),
    detail: differing.length ? `${plural(differing.length, 'value')} read differently in two places: ${names(differing.map((f) => `${label(f.name).toLowerCase()} of ${ownerLabel(project, f.owner)}`))}` : 'No value has two different readings on record' })
  if (estimate.members.some((m) => m.kind === 'beam')) {
    const all = unusualSpans(project), odd = all && openUnusual(state), judged = (all?.length ?? 0) - (odd?.length ?? 0)
    add({ id: 'spans', name: 'Beams of one size carry similar steel', basis: 'Comparison', result: !odd ? 'not-evaluated' : odd.length ? 'attention' : judged ? 'info' : 'pass', ...(odd?.[0] ? { itemId: `unusual:${odd[0].memberId}`, memberId: odd[0].memberId } : {}),
      detail: !odd ? `Not evaluated: fewer than ${FEWEST_PEERS} finished beams share a size` : odd.length ? `${plural(odd.length, 'beam')} differ from the middle value of like beams, for each metre of clear span. ${((n) => (n ? `No reason was found for ${n} of them` : 'A possible reason was found for each, which is not proof'))(odd.filter((o) => !o.explained).length)}. First: ${odd[0].memberId}, ${odd[0].times.toFixed(1)} times${odd[0].facts[0] ? `. ${odd[0].facts[0]}` : ''}` : judged ? `${plural(judged, 'unusual beam')} accepted as right by a person, with a reason. Nothing else stands out` : `No finished beam is more than ${UNUSUAL} times above or below the others of its size` })
  }

  const machine = project.fields.filter(isUndoubted)
  const second = machine.filter((f) => f.agreesWith)
  if (machine.length) add({ id: 'second', name: 'Readings are confirmed by a second source', basis: 'Comparison', result: 'info', detail: `${second.length} of ${plural(machine.length, 'machine reading')} ${second.length === 1 ? 'has' : 'have'} a second printed place that agrees. The rest were read once; agreeing sums do not show that they were read correctly` })
  const sizes = project.fields.filter((f) => /diameter$/i.test(f.name) && f.value !== null)
  const strange = sizes.filter((f) => { const d = Number(f.value); return !Number.isInteger(d) || d <= 0 || (project.massTable && !(String(d) in project.massTable.kgPerM)) })
  if (sizes.length) add({ id: 'sizes', name: 'Bar sizes are standard sizes', basis: 'Arithmetic', result: strange.length ? 'attention' : 'pass', ...(strange[0] ? { itemId: strange[0].id } : {}), detail: strange.length ? `${plural(strange.length, 'bar size')} not in the mass table` : `${plural(sizes.length, 'bar size')} found in the mass table` })
  const own = project.fields.filter((f) => f.overrides)
  const peers = estimate.members.length > new Set(project.members.map((m) => m.typeId)).size
  add({ id: 'similar', name: 'Members of one type match', basis: 'Comparison', result: own.length ? 'info' : peers ? 'pass' : 'not-evaluated', ...(own[0] ? { memberId: own[0].owner } : {}),
    detail: own.length ? own.map((f) => `${f.owner} has its own ${label(f.name).toLowerCase()}: ${f.value} instead of ${project.fields.find((x) => x.id === f.overrides)?.value ?? 'unknown'}`).join('; ') : peers ? 'No member differs from its type' : 'No two members share a type' })
  for (const kind of ['footing', 'column', 'beam'] as const) if (estimate.members.some((m) => m.kind === kind)) {
    const r = steelPerVolume(project, kind)
    add({ id: `ratio-${kind}`, name: `Steel per m³ of concrete, ${kind}s`, basis: 'Comparison', ...('missing' in r ? { result: 'not-evaluated', detail: `Not evaluated: ${r.missing}` } : { result: 'info', detail: `${r.kgPerM3.toFixed(0)} kg/m³ over ${r.m3.toFixed(2)} m³${kind === 'footing' ? ', taking each footing as one block of full depth' : ''}. Shown for judgement; no limit is applied` }) })
  }
  add({ id: 'rules', name: 'Detailing limits from standards', basis: 'Engineering rule', result: 'not-evaluated', detail: 'Not evaluated: no clause has been checked for this project' })
  add({ id: 'benchmark', name: 'Typical steel for similar buildings', basis: 'Benchmark', result: 'not-evaluated', detail: 'Not evaluated: no suitable source has been adopted' })
  return checks
}

export type Verdict = { level: 'discrepancy' | 'insufficient' | 'review' | 'approve' | 'clear'; title: string; text: string }
/** F002 section 5, first match wins. */
export function verdict(state: ReviewState, items: Item[]): Verdict {
  const { estimate } = evaluate(state.project)
  const critical = items.filter((i) => i.priority === 'critical')
  const doubts = items.filter((i) => i.kind === 'task' || i.kind === 'question' || i.kind === 'link' || i.kind === 'recheck')
  const unknown = estimate.members.filter((m) => !m.complete)
  if (critical.length) return { level: 'discrepancy', title: 'There is a significant discrepancy', text: critical[0].title }
  if (unknown.length) return { level: 'insufficient', title: 'The total is incomplete', text: `The steel in ${names(unknown.map((m) => m.memberId), ' and ')} cannot be calculated yet. The total leaves out what is unknown.` }
  if (estimate.open.length) return { level: 'insufficient', title: 'The total is incomplete', text: `${estimate.open[0]}.` }
  if (doubts.length) return { level: 'review', title: doubts.length === 1 ? 'One question could change this total' : `${doubts.length} questions could change this total`, text: doubts[0].reason + '.' }
  const exceptions = exceptionsOf(state.project, items).length
  if (exceptions) return { level: 'review', title: 'The total is calculated but not fully checked', text: `No known problems are open. ${plural(exceptions, 'check')} with a large effect ${exceptions === 1 ? 'is' : 'are'} left.` }
  if (finalBlockers(state).length && items.some((i) => i.priority !== 'low')) return { level: 'approve', title: 'No exception is open', text: 'You can approve. Values that nobody compared with the drawing must be accepted by name, and stay marked as not checked.' }
  if (finalBlockers(state).length) return { level: 'approve', title: 'Everything is checked and ready to approve', text: 'Approve the quantities you accept.' }
  const accepted = [...valueStatuses(state).values()].filter((s) => s === 'accepted').length
  return { level: 'clear', title: 'All quantities are approved', text: `${accepted ? `${plural(accepted, 'value')} ${accepted === 1 ? 'was' : 'were'} accepted without an individual check. ` : ''}No significant issue was found in the checks that ran. Checks marked “not evaluated” were not part of this.` }
}

export { unusualSpans }
