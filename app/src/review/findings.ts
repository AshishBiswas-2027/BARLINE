// F002: the engineering checks as findings. Each says what was compared, over what, what that cannot show, and what it means for the estimate.
// Built on plausibility() and the other selectors, and worked out again from every state: a correction or an undo changes them.
import type { Estimate, GroupResult } from '../engine/calculate.ts'
import { fieldLookup } from '../engine/calculate.ts'
import { isProvisional, ruleById } from '../engine/rules.ts'
import { issueOf, isVerified, type Member, type Project } from '../model/project.ts'
import { connectionReport } from './connections.ts'
import { estimatesBySupport, SUPPORT_NAME } from './estimates.ts'
import { concreteM3, plausibility, type Check } from './plausibility.ts'
import { reviewQueue, type Item } from './queue.ts'
import { evaluate, type ReviewState } from './state.ts'
import { judgedUnusual, openUnusual } from './judgement.ts'
import { beamPeers, FEWEST_PEERS, UNUSUAL, unusualSpans } from './unusual.ts'

export const FINDING_CLASSES = ['completeness', 'arithmetic', 'units', 'sources', 'similar', 'rules', 'assumptions', 'unavailable'] as const
export type FindingClass = (typeof FINDING_CLASSES)[number]
export const CLASS_NAME: Record<FindingClass, string> = {
  completeness: 'Completeness', arithmetic: 'Arithmetic', units: 'Units and connections', sources: 'Sources against each other', similar: 'Similar members',
  rules: 'Confirmed rules', assumptions: 'Assumptions', unavailable: 'Not available',
}
export type FindingResult = Check['result']
export const RESULT_NAME: Record<FindingResult, string> = { pass: 'Agrees', attention: 'Needs attention', info: 'For your judgement', 'not-evaluated': 'Not evaluated' }
export const RESULTS: FindingResult[] = ['attention', 'info', 'pass', 'not-evaluated']

/** One member held against its group. */
export type PeerRow = { memberId: string; value: number; baseline: number; unit: string; group: number; reasons: string[] }
export type Finding = {
  id: string
  question: string
  class: FindingClass
  /** What the result rests on. */
  basis: string
  result: FindingResult
  /** What came out, in one or two sentences. */
  found: string
  /** How much was looked at. */
  scope: string
  compared: string
  /** What this check cannot show. */
  limit: string
  consequence: string
  memberIds: string[]
  /** Affected bar groups as member|group, so that several findings can be added up without counting steel twice. */
  groupKeys: string[]
  knownKg: number
  unknownGroups: number
  peers?: PeerRow[]
  notes?: string[]
  /** What to open beside the drawing: a review item or a value. */
  evidenceId?: string
  queueItem?: Item
  references?: true
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
const list = (ids: string[], most = 6) => (ids.length > most ? `${ids.slice(0, most - 1).join(', ')} and ${ids.length - most + 1} more` : ids.join(', '))
export const groupKey = (g: Pick<GroupResult, 'memberId' | 'groupId'>) => `${g.memberId}|${g.groupId}`
/** The same rounding noise that the total check allows. Anything larger is a real difference. */
const NOISE_KG = 1e-6
const differs = (a: number, b: number) => !(Math.abs(a - b) < NOISE_KG)

/** Steel of these bar groups, each counted once, and how many of them have no weight. */
export function steelOf(project: Project, keys: Iterable<string>): { knownKg: number; unknownGroups: number } {
  const wanted = new Set(keys)
  let knownKg = 0, unknownGroups = 0
  for (const m of evaluate(project).estimate.members) for (const g of m.groups) if (wanted.has(groupKey(g))) { if (g.kg === null) unknownGroups++; else knownKg += g.kg }
  return { knownKg, unknownGroups }
}
/** What several findings touch together. A bar group named by two of them counts once. */
export const touched = (project: Project, findings: Finding[]) => ({ ...steelOf(project, findings.flatMap((f) => f.groupKeys)), members: new Set(findings.flatMap((f) => f.memberIds)).size })

type Problem = { text: string; memberIds: string[] }
/** Adds the unrounded weights again from the bar groups, in every direction. */
export function sumProblems(e: Estimate): Problem[] {
  const problems: Problem[] = []
  const add = (what: string, a: number, b: number, memberIds: string[]) => { if (differs(a, b)) problems.push({ text: `${what}: they differ by ${Math.abs(a - b).toFixed(3)} kg`, memberIds }) }
  const everyone = e.members.map((m) => m.memberId)
  const sizes = new Map<string, number>()
  let groupsKg = 0
  for (const m of e.members) {
    let own = 0
    for (const g of m.groups) if (g.kg !== null) { own += g.kg; if (g.diameterMm !== null) sizes.set(String(g.diameterMm), (sizes.get(String(g.diameterMm)) ?? 0) + g.kg) }
    groupsKg += own
    add(`${m.memberId}, bar groups against the member`, own, m.knownKg, [m.memberId])
  }
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)
  add('Bar groups against the total', groupsKg, e.total.knownKg, everyone)
  add('Members against the total', sum(e.members.map((m) => m.knownKg)), e.total.knownKg, everyone)
  add('Categories against the total', sum(Object.values(e.byKind).map((k) => k.knownKg)), e.total.knownKg, everyone)
  add('Diameters against the total', sum(Object.values(e.total.byDiameter)), e.total.knownKg, everyone)
  for (const d of new Set([...sizes.keys(), ...Object.keys(e.total.byDiameter)])) add(`${d} mm bars`, sizes.get(d) ?? 0, e.total.byDiameter[d] ?? 0, everyone)
  return problems
}
/** Holds each weight against bars × length × mass per metre as shown on the screen. */
export function weightProblems(e: Estimate): Problem[] {
  return e.members.flatMap((m) => m.groups.flatMap((g): Problem[] => {
    if (g.kg === null || g.countedIn) return []
    const again = g.count === null || g.cutLengthMm === null || g.kgPerM === null ? NaN : (g.count * g.cutLengthMm / 1000) * g.kgPerM
    return differs(again, g.kg) ? [{ text: `${m.memberId}, ${g.role}`, memberIds: [m.memberId] }] : []
  }))
}
/** Bar groups that stand more than once in the estimate, and records that share an ID. */
export function repeatedIds(project: Project, e: Estimate): { keys: string[]; ids: string[] } {
  const twice = (all: string[]) => { const seen = new Set<string>(), again = new Set<string>(); for (const x of all) (seen.has(x) ? again : seen).add(x); return [...again] }
  return { keys: twice(e.members.flatMap((m) => m.groups.map(groupKey))), ids: twice([...project.members, ...project.groups, ...project.fields].map((r) => r.id)) }
}

export type Intensity = { kg: number; estimatedKg: number; m3: number; kgPerM3: number | null; covered: string[]; excluded: { memberId: string; why: string }[] }
/** Total kg over total m³ of the members where both are complete. Members that share bars stand together or not at all, or steel of one would be set against concrete of the other. */
export function steelIntensity(project: Project, kind: Member['kind']): Intensity {
  const lookup = fieldLookup(project)
  const members = new Map(project.members.map((m) => [m.id, m]))
  const owner = new Map(project.groups.map((g) => [g.id, g.owner]))
  const own = evaluate(project).estimate.members.filter((m) => m.kind === kind)
  const why = new Map<string, string>(), volume = new Map<string, number>()
  const shares = new Map<string, Set<string>>(own.map((m) => [m.memberId, new Set()]))
  for (const m of own) {
    const m3 = concreteM3(lookup, members.get(m.memberId)!)
    if (!m.complete) why.set(m.memberId, 'some of its steel has no quantity')
    else if (m3 === null) why.set(m.memberId, 'its width, depth or length is not recorded as a number above zero')
    else volume.set(m.memberId, m3)
    for (const g of m.groups) {
      const other = g.countedIn && owner.get(g.countedIn)
      if (other && shares.has(other)) { shares.get(m.memberId)!.add(other); shares.get(other)!.add(m.memberId) }
    }
  }
  const spread = [...why.keys()]
  for (const id of spread) for (const other of shares.get(id)!) if (!why.has(other)) { why.set(other, `it shares bars with ${id}, which is left out`); spread.push(other) }
  const used = own.filter((m) => !why.has(m.memberId))
  const [kg, estimatedKg, m3] = [used.reduce((n, m) => n + m.knownKg, 0), used.reduce((n, m) => n + m.estimatedKg, 0), used.reduce((n, m) => n + volume.get(m.memberId)!, 0)]
  return { kg, estimatedKg, m3, kgPerM3: m3 > 0 ? kg / m3 : null, covered: used.map((m) => m.memberId), excluded: [...why].map(([memberId, w]) => ({ memberId, why: w })) }
}

type Text = Pick<Finding, 'question' | 'class' | 'compared' | 'limit' | 'consequence'>
/** What each existing overview check means. Its own words for the result are kept. */
const TEXT: Record<string, Text> = {
  list: { question: 'Are all members in the list?', class: 'completeness', compared: 'Whether a named person confirmed the member list against the plan', limit: 'Different IDs do not show that every member on the plan was found. Only a person who looks at the plan can say that', consequence: 'A member that is not in the list has no steel in the total, and no other check would show it' },
  repeated: { question: 'Is every member listed only once?', class: 'completeness', compared: 'The kind and the recorded position of all members', limit: 'Two records of one member at differently written positions are not found', consequence: 'The steel of a repeated member is in the total twice' },
  calculated: { question: 'Does every bar group have a quantity?', class: 'completeness', compared: 'Each recorded bar group with its calculated weight', limit: 'Bars that nobody recorded are not found here', consequence: 'Steel without a quantity is left out of the total. Its weight is unknown, not zero' },
  sums: { question: 'Do the totals agree in every direction?', class: 'arithmetic', compared: 'Unrounded weights added by bar group, by member, by category and by diameter', limit: 'Agreeing sums show that the adding is right. They do not show that a value was read correctly', consequence: 'If they differ, no total on any screen or in Excel can be used' },
  twice: { question: 'Is every bar counted only once?', class: 'arithmetic', compared: 'Bars that run through several members with the member they are measured in, and groups with one name in a member', limit: 'It uses the recorded connections. A bar whose connection is not recorded is not found', consequence: 'The same steel would be in the total twice' },
  links: { question: 'Are the beam supports known?', class: 'units', compared: 'Each recorded beam connection with what is known about it', limit: 'A connection read by software can still name the wrong support until a person checks it', consequence: 'Supports decide how long bars are and which span measures them' },
  conflicts: { question: 'Do the sources agree with each other?', class: 'sources', compared: 'All readings recorded for one value', limit: 'Only values that were read in two places can disagree. A value read once is not tested here', consequence: 'The estimate uses one of the readings. If the other is right, the steel changes' },
  spans: { question: 'Do beams of one size carry similar steel?', class: 'similar', compared: `kg for each metre of clear span, each beam with the middle value of the finished beams of its width and depth. Pointed out when more than ${UNUSUAL} times above or below`, limit: 'An unusual value is not an error, and a usual one is not proof. Loads and spans differ. The middle value belongs to this project, it is not a standard', consequence: 'A misread bar size, number or span often shows up this way. The beam stays in the queue until its values are checked' },
  second: { question: 'Were the readings confirmed by a second source?', class: 'sources', compared: 'Machine readings without a doubt with a second printed place, where one was found', limit: 'Two printed places can repeat one mistake of the designer', consequence: 'A value read once can be wrong without any other check showing it' },
  sizes: { question: 'Are all bar sizes in the mass table?', class: 'units', compared: 'Every recorded bar diameter with the sizes of the mass table', limit: 'A wrong but standard size, such as 16 for 12, passes', consequence: 'A size outside the table has no weight' },
  similar: { question: 'Do members of one type match?', class: 'similar', compared: 'Values that a single member has of its own with the value of its type', limit: 'Members of one type share their values, so a wrong shared value is wrong in all of them and looks equal', consequence: 'A value of its own changes only that member. Check that the drawing really makes the exception' },
  rules: { question: 'Is the steel within the detailing limits of the standards?', class: 'unavailable', compared: 'Nothing', limit: 'No limit is applied until a person has confirmed the clause, its edition and that it applies to this building', consequence: 'Too much or too little steel against a code limit would not be pointed out. The structural engineer answers for that' },
  benchmark: { question: 'Is the steel typical for such a building?', class: 'unavailable', compared: 'Nothing', limit: 'No published range has been adopted, because none was shown to fit this building', consequence: 'The total cannot be called usual or unusual' },
}

export function findings(state: ReviewState, items: Item[] = reviewQueue(state)): Finding[] {
  const { project } = state
  const { estimate, findings: structure } = evaluate(project)
  const { members } = estimate
  const kindIn = (kind: string) => members.filter((m) => m.kind === kind)
  const everyGroup = members.flatMap((m) => m.groups)
  const keysOf = (ids: Iterable<string>) => { const s = new Set(ids); return members.filter((m) => s.has(m.memberId)).flatMap((m) => m.groups.map(groupKey)) }
  /** Bar groups that use, or wait for, one of these values. */
  const usersOf = (fieldIds: Set<string>) => everyGroup.filter((g) => g.inputs.some((i) => fieldIds.has(i.fieldId)) || g.unresolved.some((u) => u.fieldId !== null && fieldIds.has(u.fieldId)))
  const itemAt = (id: string | undefined) => (id === undefined ? undefined : items.find((i) => i.id === id) ?? items.find((i) => i.tasks.some((t) => t.fieldId === id) || i.about?.fieldIds.includes(id)))
  const itemFor = (groups: GroupResult[]) => {
    const ids = new Set(groups.map((g) => g.groupId)), waits = new Set(groups.flatMap((g) => g.unresolved.map((u) => u.fieldId))), who = new Set(groups.map((g) => g.memberId))
    return items.find((i) => i.about?.groupIds.some((g) => ids.has(g)) || i.tasks.some((t) => waits.has(t.fieldId)) || i.about?.fieldIds.some((f) => waits.has(f))) ?? items.find((i) => i.stopsQuantity && i.memberIds.some((m) => who.has(m)))
  }

  type Own = { scope: string; memberIds?: string[]; groups?: GroupResult[]; evidenceId?: string; item?: Item; peers?: PeerRow[]; notes?: string[]; references?: true }
  const make = (id: string, basis: string, result: FindingResult, found: string, text: Text, own: Own): Finding => {
    const groupKeys = own.groups ? own.groups.map(groupKey) : keysOf(own.memberIds ?? [])
    const memberIds = [...new Set(own.memberIds ?? own.groups?.map((g) => g.memberId) ?? [])]
    const queueItem = own.item ?? itemAt(own.evidenceId)
    const evidenceId = own.evidenceId ?? queueItem?.id
    return {
      id, ...text, basis, result, found, scope: own.scope, memberIds, groupKeys, ...steelOf(project, groupKeys), ...(own.peers?.length ? { peers: own.peers } : {}), ...(own.notes?.length ? { notes: own.notes } : {}),
      ...(evidenceId ? { evidenceId } : {}), ...(queueItem ? { queueItem } : {}), ...(own.references ? { references: true as const } : {}),
    }
  }

  const everyone = members.map((m) => m.memberId)
  const missing = everyGroup.filter((g) => g.kg === null)
  const machineReadings = project.fields.filter((f) => f.status === 'extracted' || f.status === 'cross-checked')
  const { groups: peerGroups, left } = beamPeers(project)
  const structural = (kind: string) => structure.filter((f) => f.kind === kind)

  /** What a check of the overview looked at and touches. */
  const ownOf = (c: Check): Own => {
    const base = { ...(c.itemId ? { evidenceId: c.itemId } : {}) }
    switch (c.id) {
      case 'list': return { ...base, scope: `${plural(everyone.length, 'member')} in the list: ${(['footing', 'column', 'beam'] as const).filter((k) => kindIn(k).length).map((k) => plural(kindIn(k).length, k)).join(', ')}`, memberIds: c.result === 'pass' ? [] : everyone }
      case 'repeated': return { ...base, scope: plural(everyone.length, 'member'), memberIds: structural('duplicate-member').flatMap((f) => f.memberIds), notes: structural('duplicate-member').map((f) => f.message) }
      case 'calculated': {
        const without = members.filter((m) => !m.groups.length).map((m) => m.memberId)
        const item = itemFor(missing)
        return { ...(item ? { item } : {}), scope: `${plural(everyGroup.length, 'bar group')} in ${plural(everyone.length, 'member')}`, groups: missing, memberIds: [...new Set([...missing.map((g) => g.memberId), ...without])], notes: without.length ? [`${list(without)}: no bar group is recorded at all`] : [] }
      }
      case 'twice': return { ...base, scope: `${plural(everyGroup.length, 'bar group')}, ${everyGroup.filter((g) => g.countedIn).length} of them measured with another member`, memberIds: structural('duplicate-steel').flatMap((f) => f.memberIds), notes: structural('duplicate-steel').map((f) => f.message) }
      case 'links': {
        const report = connectionReport(project)
        const doubtful = report.filter((x) => (c.result === 'info' ? x.class !== 'checked' : x.class === 'missing')).map((x) => x.link.from)
        return { ...base, scope: `${plural(report.length, 'connection')} of ${plural(new Set(report.map((x) => x.link.from)).size, 'beam')}`, memberIds: [...structural('wrong-connection').flatMap((f) => f.memberIds), ...doubtful], notes: structural('wrong-connection').map((f) => f.message) }
      }
      case 'conflicts': return { ...base, scope: `${plural(project.fields.filter((f) => f.readings.length > 1).length, 'value')} with more than one reading, of ${project.fields.length}`, groups: usersOf(new Set(project.fields.filter((f) => issueOf(f) === 'conflicting-readings' && !isVerified(f)).map((f) => f.id))) }
      case 'spans': {
        const every = unusualSpans(project) ?? [], odd = openUnusual(state)
        const judged = every.flatMap((u) => { const j = judgedUnusual(state, u); return j?.holds ? [`${u.memberId}, ${u.times.toFixed(1)} times: accepted by ${j.judgement.by}. ${j.judgement.reason}`] : [] })
        const alone = peerGroups.filter((g) => !g.compared)
        const beams = kindIn('beam').length, held = peerGroups.filter((g) => g.compared).flatMap((g) => g.memberIds)
        const biggest = Math.max(0, ...peerGroups.map((g) => g.memberIds.length))
        return {
          ...base, scope: held.length ? `${held.length} of ${plural(beams, 'beam')}, in ${plural(peerGroups.length - alone.length, 'size group')}` : `None of ${plural(beams, 'beam')}. The largest group of one size has ${plural(biggest, 'finished beam')}; at least ${FEWEST_PEERS} are needed`,
          memberIds: odd.map((o) => o.memberId),
          peers: odd.map((o) => ({ memberId: o.memberId, value: o.kgPerM, baseline: o.middleKgPerM, unit: 'kg/m', group: o.peers + 1, reasons: o.facts })),
          notes: [...judged, ...(alone.length ? [`Not compared: ${plural(alone.reduce((n, g) => n + g.memberIds.length, 0), 'beam')} in ${plural(alone.length, 'size')} with fewer than ${FEWEST_PEERS} finished beams`] : []), ...(left.length ? [`Not compared: ${list(left)}, because the steel or the size is not complete`] : [])],
        }
      }
      case 'second': return { ...base, scope: `${plural(machineReadings.length, 'machine reading')} of ${plural(project.fields.length, 'value')}` }
      case 'sizes': {
        const known = project.fields.filter((f) => /diameter$/i.test(f.name) && f.value !== null)
        return { ...base, scope: plural(known.length, 'recorded bar size'), groups: c.itemId ? usersOf(new Set(known.filter((f) => { const d = Number(f.value); return !Number.isInteger(d) || d <= 0 || (project.massTable !== undefined && !(String(d) in project.massTable.kgPerM)) }).map((f) => f.id))) : [], notes: project.synthetic ? ['Invented data has no mass table. Here only whole numbers above zero are asked for'] : [] }
      }
      case 'similar': {
        const types = new Map<string, number>()
        for (const m of project.members) if (m.inScope) types.set(m.typeId, (types.get(m.typeId) ?? 0) + 1)
        const shared = [...types.values()].filter((n) => n > 1)
        const own = project.fields.filter((f) => f.overrides && everyone.includes(f.owner))
        return { ...(own[0] ? { evidenceId: own[0].id } : {}), scope: `${plural(shared.reduce((a, b) => a + b, 0), 'member')} in ${plural(shared.length, 'type')} with two or more members`, memberIds: own.map((f) => f.owner) }
      }
      default: return { ...base, scope: c.id === 'rules' || c.id === 'benchmark' ? 'No member' : plural(everyone.length, 'member'), ...(c.id === 'rules' || c.id === 'benchmark' ? { references: true as const } : {}), ...(c.memberId ? { memberIds: [c.memberId] } : {}) }
    }
  }

  const out: Finding[] = []
  const wrongSums = sumProblems(estimate)
  for (const c of plausibility(state)) {
    if (c.id.startsWith('ratio-')) { out.push(intensity(c.id.slice(6) as Member['kind'])); continue }
    const text = TEXT[c.id] ?? { question: c.name, class: 'unavailable', compared: c.basis, limit: 'Not described yet', consequence: 'Not described yet' }
    const f = make(c.id, c.basis, c.result, c.detail, text, ownOf(c))
    out.push(c.id !== 'sums' ? f : { ...f, scope: `${plural(everyGroup.length, 'bar group')}, ${plural(everyone.length, 'member')}, ${plural(Object.keys(estimate.total.byDiameter).length, 'bar size')}`,
      ...(wrongSums.length ? { result: 'attention' as const, found: `${wrongSums[0].text}${wrongSums.length > 1 ? `. ${plural(wrongSums.length - 1, 'more difference')} below` : ''}`, notes: wrongSums.map((p) => p.text), memberIds: [...new Set(wrongSums.flatMap((p) => p.memberIds))], groupKeys: keysOf(wrongSums.flatMap((p) => p.memberIds)) } : {}) })
    if (wrongSums.length && c.id === 'sums') Object.assign(out.at(-1)!, steelOf(project, out.at(-1)!.groupKeys))
  }

  function intensity(kind: Member['kind']): Finding {
    const r = steelIntensity(project, kind)
    const all = kindIn(kind).length, done = r.kgPerM3 !== null
    const reasons = new Map<string, string[]>()
    for (const x of r.excluded) reasons.set(x.why, [...(reasons.get(x.why) ?? []), x.memberId])
    return make(`ratio-${kind}`, 'Comparison', done ? 'info' : 'not-evaluated',
      done ? `${r.kgPerM3!.toFixed(0)} kg/m³: ${r.kg.toFixed(2)} kg over ${r.m3.toFixed(2)} m³${r.excluded.length ? `, for ${r.covered.length} of ${plural(all, kind)} only` : ''}. Shown for judgement; no limit is applied` : `Not evaluated: no ${kind} has both complete steel and a complete concrete size that belong together`,
      { question: `How much steel is there for each m³ of concrete in the ${kind}s?`, class: 'similar', compared: 'Total steel over total concrete of the same members, never an average of single ratios',
        limit: `${kind === 'footing' ? 'Each footing is taken as one block of full depth. ' : kind === 'beam' ? 'Concrete is taken over the clear span, while bars also reach into the supports. ' : ''}No range was adopted, so the number alone is neither good nor bad`, consequence: 'A number far from your experience is a reason to look at the sizes and the bars of these members' },
      { scope: `${r.covered.length} of ${plural(all, kind)}. ${r.excluded.length ? `${r.excluded.length} left out` : 'None left out'}`, memberIds: r.covered, evidenceId: undefined,
        notes: [...(r.covered.length ? [`Covered: ${list(r.covered)}`] : []), ...[...reasons].map(([why, ids]) => `Left out: ${list(ids)}, because ${why}`), ...(r.estimatedKg > 0 ? [`${r.estimatedKg.toFixed(2)} kg of the steel used here is estimated`] : [])] })
  }

  const wrongWeights = weightProblems(estimate), weighed = everyGroup.filter((g) => g.kg !== null && !g.countedIn).length
  out.push(make('weights', 'Arithmetic', wrongWeights.length ? 'attention' : weighed ? 'pass' : 'not-evaluated', wrongWeights.length ? `${plural(wrongWeights.length, 'weight')} ${wrongWeights.length === 1 ? 'does' : 'do'} not follow from the numbers shown. First: ${wrongWeights[0].text}` : weighed ? 'Every weight follows from its own bars, length and mass per metre' : 'Not evaluated: no bar group has a weight yet',
    { question: 'Does each weight follow from its bars and length?', class: 'arithmetic', compared: 'The weight of each bar group with bars × cutting length × mass per metre, multiplied again', limit: 'It repeats the last step only. A wrong number of bars or a wrong length passes', consequence: 'A weight that does not follow from its numbers is wrong in every table and in Excel' },
    { scope: `${weighed} of ${plural(everyGroup.length, 'bar group')}. The rest have no weight or are measured with another member`, memberIds: wrongWeights.flatMap((p) => p.memberIds), notes: wrongWeights.map((p) => p.text) }))

  const again = repeatedIds(project, estimate), repeats = new Set([...again.keys, ...again.ids])
  out.push(make('ids', 'Completeness', repeats.size ? 'attention' : 'pass', repeats.size ? `${plural(repeats.size, 'ID')} ${repeats.size === 1 ? 'stands' : 'stand'} more than once` : 'Every contribution has its own ID',
    { question: 'Is each bar group in the estimate only once?', class: 'completeness', compared: 'The IDs of all members, bar groups and values, and each pair of member and bar group in the estimate', limit: 'Different IDs do not prove that every member was found, or that two records are not the same real member', consequence: 'A repeated contribution adds its steel twice' },
    { scope: `${plural(everyGroup.length, 'bar group')} in ${plural(everyone.length, 'member')}`, groups: everyGroup.filter((g) => again.keys.includes(groupKey(g))), notes: again.keys.map((k) => k.replace('|', ', ')) }))

  const reasoned = (match: RegExp) => everyGroup.filter((g) => g.unresolved.some((u) => match.test(u.reason)))
  const used = new Set(everyGroup.flatMap((g) => g.inputs.map((i) => i.fieldId)))
  const wrongUnit = reasoned(/^expected (mm|nos), recorded as/), twoRecords = reasoned(/^two fields have this name/), badNumber = reasoned(/not a valid number|must be a whole number|not a possible bar diameter|must be more than zero|cover .* larger than the member|spacing cannot be zero/)
  const unitTrouble = [...new Set([...wrongUnit, ...twoRecords, ...badNumber])]
  out.push(make('units', 'Arithmetic', unitTrouble.length ? 'attention' : used.size ? 'pass' : 'not-evaluated',
    unitTrouble.length ? [wrongUnit.length && `${plural(wrongUnit.length, 'bar group')} with a value in the wrong unit`, twoRecords.length && `${plural(twoRecords.length, 'bar group')} with two records for one value`, badNumber.length && `${plural(badNumber.length, 'bar group')} with an impossible number`].filter(Boolean).join('. ') : used.size ? 'Every length used is in mm and every number is a whole count' : 'Not evaluated: no calculation uses a value yet',
    { question: 'Are the units and records consistent?', class: 'units', compared: 'The unit that each step of a calculation needs with the unit and the number of records of the value', limit: 'A value typed in cm but labelled mm passes, unless it gives an impossible bar', consequence: 'A bar group with a wrong unit, two records or an impossible number gets no quantity' },
    { scope: `${plural(used.size, 'value')} used by ${plural(everyGroup.length, 'bar group')}`, groups: unitTrouble, ...(unitTrouble.length ? { item: itemFor(unitTrouble) } : {}) }))

  const beams = kindIn('beam')
  if (beams.length) {
    const has = new Set(project.links.filter((l) => l.kind === 'left-support' || l.kind === 'right-support').map((l) => `${l.from}|${l.kind}`))
    const open = beams.flatMap((m) => (['left-support', 'right-support'] as const).filter((k) => !has.has(`${m.memberId}|${k}`)).map((k) => ({ id: m.memberId, text: `${m.memberId}, ${k === 'left-support' ? 'left' : 'right'} end` })))
    const unknown = project.links.filter((l) => l.to === null && l.kind !== 'continues-into' && has.has(`${l.from}|${l.kind}`) && beams.some((b) => b.memberId === l.from))
    const item = items.find((i) => i.links.some((l) => unknown.includes(l)) || i.about?.linkIds?.some((id) => unknown.some((l) => l.id === id)))
    const parts = [unknown.length ? `${plural(unknown.length, 'beam end')} with a support that is not known` : '', open.length ? `${plural(open.length, 'beam end')} without any support record. A free end also has none` : ''].filter(Boolean)
    out.push(make('ends', 'Connections', unknown.length ? 'attention' : open.length ? 'info' : 'pass', parts.join('. ') || 'Both ends of every beam have a named support',
      { question: 'Does every beam have a support at both ends?', class: 'units', compared: 'Two ends for each beam with the recorded left and right supports', limit: 'It does not show that the named support is the right one', consequence: 'Without its support, the length of a bar into that support is not known or is assumed' },
      { scope: `${beams.length * 2} ends of ${plural(beams.length, 'beam')}`, memberIds: [...unknown.map((l) => l.from), ...open.map((o) => o.id)], ...(item ? { item } : {}), notes: open.length ? [`No record: ${list(open.map((o) => o.text))}`] : [] }))
  }

  const settled = !estimate.open.length && !estimate.exclusions.length
  const noRecord = settled && !project.supportSteel
  out.push(make('whole', 'Completeness', estimate.open.length ? 'attention' : estimate.exclusions.length ? 'info' : noRecord ? 'not-evaluated' : 'pass', estimate.open[0] ?? estimate.exclusions[0] ?? (noRecord ? 'Not evaluated: this example does not say anything about chairs and separators' : 'Chairs and separators are recorded as bar groups'),
    { question: 'Are chairs and separators settled?', class: 'completeness', compared: 'The decision recorded for the whole project with the bar groups', limit: 'Whether the decision is right depends on the contract, not on the drawings alone', consequence: 'While it is open, the total stays incomplete whatever else is solved' },
    { scope: 'The whole project', notes: [...estimate.open, ...estimate.exclusions].slice(1) }))

  const guessed = everyGroup.filter((g) => g.kg !== null && g.estimated.length > 0)
  const gaps = new Set(project.fields.filter((f) => f.gapFill !== undefined).map((f) => f.id))
  const estimateItem = items.find((i) => i.tasks.some((t) => gaps.has(t.fieldId)) || i.about?.fieldIds.some((f) => gaps.has(f))) ?? (guessed.length ? itemFor(guessed) : undefined)
  const { estimatedKg, knownKg } = estimate.total
  out.push(make('estimated', 'Recorded assumptions', guessed.length ? 'info' : 'pass', guessed.length ? `${estimatedKg.toFixed(2)} kg of the ${knownKg.toFixed(2)} kg in the total rests on assumptions` : 'No calculated weight fills a gap of the drawings with an assumption',
    { question: 'How much of the total rests on assumptions?', class: 'assumptions', compared: 'Each calculated bar group with the assumptions recorded for its values and its shape', limit: 'Only recorded assumptions are found. The estimate is already inside the total and is never added again', consequence: 'If an assumption is wrong, this part of the total changes' },
    { scope: `${guessed.length} of ${plural(everyGroup.length, 'bar group')}`, groups: guessed, ...(guessed.length && estimateItem ? { item: estimateItem } : {}), notes: [...estimatesBySupport(project).map((r) => `${SUPPORT_NAME[r.support]}: ${r.kg.toFixed(2)} kg in ${plural(r.groups, 'bar group')}`), ...(missing.length ? [`${plural(missing.length, 'more bar group')} ${missing.length === 1 ? 'has' : 'have'} no quantity at all and ${missing.length === 1 ? 'is' : 'are'} not part of this`] : [])] }))

  const { massBasis } = estimate
  out.push(make('mass', 'Engineering rule', project.synthetic ? 'not-evaluated' : massBasis.verified ? 'pass' : 'attention', project.synthetic ? `Not evaluated: this is invented data, weighed with the ${massBasis.name}` : massBasis.verified ? `A person compared the table with its source: ${massBasis.name}` : `Nobody has confirmed the table: ${massBasis.name}`,
    { question: 'Is the mass per metre confirmed?', class: 'rules', compared: 'Whether a named person compared the mass table with its source', limit: 'It is the nominal mass. Delivered bars may differ within the tolerance of the standard', consequence: 'Every weight is multiplied by it, so an error would change the whole total' },
    { scope: plural(Object.keys(estimate.total.byDiameter).length, 'bar size'), references: true }))
  const rules = [...new Set(everyGroup.flatMap((g) => g.ruleIds))], provisional = rules.filter((id) => { const r = ruleById.get(id); return !r || isProvisional(r) })
  const citing = rules.filter((id) => ruleById.get(id)?.references.length)
  out.push(make('measuring', 'Engineering rule', !rules.length ? 'not-evaluated' : provisional.length ? 'info' : 'pass', !rules.length ? 'Not evaluated: no calculation uses a rule yet' : provisional.length ? `${provisional.length} of ${plural(citing.length, 'rule')} that cite a standard ${provisional.length === 1 ? 'rests' : 'rest'} on a page nobody has confirmed` : `${plural(citing.length, 'rule')} that cite a standard were confirmed on the page`,
    { question: 'Are the measuring rules confirmed on the page they cite?', class: 'rules', compared: 'The rules used in this estimate with the record of who read the cited page', limit: 'A confirmed rule can still be the wrong rule for one detail', consequence: 'A rule that nobody confirmed stays provisional. The weight is calculated, and the way of measuring is open to question' },
    { scope: `${plural(rules.length, 'rule')} used, ${citing.length} of them citing a standard`, groups: everyGroup.filter((g) => g.ruleIds.some((r) => provisional.includes(r))), references: true, notes: provisional.map((id) => `${id}: ${ruleById.get(id)?.title ?? 'not in the list of rules'}`) }))

  // One order for reading: by class, and what needs attention first inside it.
  return out.sort((a, b) => FINDING_CLASSES.indexOf(a.class) - FINDING_CLASSES.indexOf(b.class) || RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result))
}

/** What is still missing before anybody may rely on the total. Agreeing checks never replace this. */
export function missingProof(state: ReviewState): string[] {
  const { project } = state
  const { estimate } = evaluate(project)
  const groups = estimate.members.flatMap((m) => m.groups)
  const unknown = groups.filter((g) => g.kg === null).length, empty = estimate.members.filter((m) => !m.groups.length).length
  const inputs = new Map(groups.flatMap((g) => g.inputs).map((i) => [i.fieldId, i])), unchecked = [...inputs.values()].filter((i) => !isVerified(i)).length
  return [
    ...(estimate.members.length ? [] : ['there is no member in the estimate']),
    ...(state.memberList ? [] : ['nobody has compared the member list with the plan']),
    ...(unknown ? [`${plural(unknown, 'bar group')} ${unknown === 1 ? 'has' : 'have'} no quantity`] : []),
    ...(empty ? [`${plural(empty, 'member')} ${empty === 1 ? 'has' : 'have'} no bar group recorded`] : []),
    ...(estimate.open.length ? ['chairs and separators are not settled'] : []),
    ...(unchecked ? [`${unchecked} of the ${plural(inputs.size, 'value')} used ${unchecked === 1 ? 'was' : 'were'} not compared with the drawing by a person`] : []),
  ]
}
/** The first sentences of the page. They reassure only when nothing essential is missing, and even then only about the checks that ran. */
export function findingsSummary(state: ReviewState, all: Finding[]): { title: string; text: string; proven: boolean } {
  const n = (r: FindingResult) => all.filter((f) => f.result === r).length
  const proof = missingProof(state), ran = all.length - n('not-evaluated')
  const title = n('attention') ? `${n('attention')} of ${plural(ran, 'check')} ${n('attention') === 1 ? 'needs' : 'need'} attention` : proof.length ? 'No check found a contradiction, but the total is not proven' : 'No check that ran found a problem'
  return {
    title, proven: !proof.length && !n('attention'),
    text: `${proof.length ? `The total cannot be relied on yet: ${proof.join('; ')}. ` : ''}${n('not-evaluated') ? `${plural(n('not-evaluated'), 'check')} could not run and ${n('not-evaluated') === 1 ? 'says' : 'say'} why.` : ''}`.trim(),
  }
}
