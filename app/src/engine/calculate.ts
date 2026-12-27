// The one reinforcement calculator, used by the screens and the Excel export.
// Pure: the same project always gives the same estimate. It checks quantities; it does not design anything.
import type { BarRule, Box, Field, Group, Member, Part, Project, Status } from '../model/project.ts'
import { isSupportSteel, isVerified, typeChain } from '../model/project.ts'
import { plausibleMass } from './steel.ts'

export const ENGINE_VERSION = '1.3.0'

export type Unresolved = { fieldId: string | null; input: string; reason: string }
export type InputUse = { name: string; fieldId: string; value: number; unit: 'mm' | 'nos'; status: Status; evidence: Box[] }
/** `exact` repeats `numbers` unrounded, where rounding for display changed one of them (for example π). */
export type Step = { quantity: string; formula: string; numbers: string; exact?: string; value: number; unit: string }
export type Verification = 'unresolved' | 'unverified' | 'verified'

export type GroupResult = {
  groupId: string
  memberId: string
  role: string
  diameterMm: number | null
  count: number | null
  cutLengthMm: number | null
  totalLengthM: number | null
  kgPerM: number | null
  /** null = cannot be calculated. 0 is a real zero, or steel measured in the group named by countedIn. */
  kg: number | null
  countedIn?: string
  steps: Step[]
  /** Measuring rules used, by ID. See rules.ts. */
  ruleIds: string[]
  inputs: InputUse[]
  unresolved: Unresolved[]
  assumptions: string[]
  /** Gaps in the drawing filled by a stated assumption. Not empty: this mass is an estimate, not a measured quantity. */
  estimated: string[]
  evidence: Box[]
  verification: Verification
}
/** estimatedKg is the part of knownKg that rests on a filled gap. complete: every group has a mass, measured or estimated. */
export type Sum = { knownKg: number; estimatedKg: number; complete: boolean; byDiameter: Record<string, number> }
export type MemberResult = Sum & { memberId: string; kind: Member['kind']; groups: GroupResult[]; unresolved: Unresolved[]; verification: Verification }
export type MassBasis = { name: string; verified: boolean; kgPerM: (diameterMm: number) => number | null }
export type Estimate = {
  engineVersion: string
  massBasis: { name: string; verified: boolean }
  members: MemberResult[]
  byKind: Record<Member['kind'], Sum>
  total: Sum
  /** Quantities of the whole project that nobody has settled. While any exist the total is incomplete. */
  open: string[]
  /** Decisions that leave something out, to be shown with any total. */
  exclusions: string[]
}

/** Catches typing errors such as 120 for 12. This is not a list of standard sizes. */
const PLAUSIBLE_DIAMETER_MM = { min: 4, max: 50 }
/** Stops 1900 / 100 becoming 20 intervals because of binary rounding. */
const SPACING_TOLERANCE = 1e-9

export function massBasis(project: Project): MassBasis {
  if (project.synthetic) return { name: 'd²/162 approximation, synthetic data only', verified: true, kgPerM: (d) => (d * d) / 162 }
  const table = project.massTable
  if (!table) return { name: 'no nominal mass table yet', verified: false, kgPerM: () => null }
  // Checked here as well as on loading: a missing checker must never count as checked, nor a misread row as steel.
  const row = (d: number) => { const m = table.kgPerM[String(d)]; return m !== undefined && plausibleMass(d, m) ? m : null }
  return { name: table.source, verified: typeof table.checkedBy === 'string' && table.checkedBy.trim() !== '', kgPerM: row }
}

/** Finds the field a member uses for a name: the group's own field, else the member's, its type's or the common type's; then any type or member override. */
export function fieldLookup(project: Project) {
  // Indexed by owner and name: this runs for every input of every bar.
  const plain = new Map<string, Map<string, Field[]>>()
  const replacements = new Map<string, Map<string, Field>>()
  for (const f of project.fields) {
    if (f.overrides) {
      const own = replacements.get(f.owner) ?? new Map<string, Field>()
      if (!own.has(f.overrides)) own.set(f.overrides, f)
      replacements.set(f.owner, own)
    } else {
      const own = plain.get(f.owner) ?? new Map<string, Field[]>()
      own.set(f.name, [...(own.get(f.name) ?? []), f])
      plain.set(f.owner, own)
    }
  }
  const chains = new Map(project.types.map((t) => [t.id, typeChain(project, t.id)]))
  return (name: string, member: Member, group?: Group): Field | 'ambiguous' | undefined => {
    let found = group ? plain.get(group.id)?.get(name) ?? [] : []
    if (!found.length) for (const owner of [member.id, ...(chains.get(member.typeId) ?? [member.typeId])]) {
      const more = plain.get(owner)?.get(name)
      if (more) found = found.length ? [...found, ...more] : more
    }
    if (found.length > 1) return 'ambiguous'
    if (!found.length) return undefined
    const [first] = found
    const ofType = replacements.get(member.typeId)?.get(first.id) ?? first
    const own = replacements.get(member.id)
    return own?.get(ofType.id) ?? own?.get(first.id) ?? ofType
  }
}

type GroupIndex = Map<string, Group[]>
export function groupIndex(project: Pick<Project, 'groups'>): GroupIndex {
  const index: GroupIndex = new Map()
  for (const g of project.groups) { const list = index.get(g.owner); if (list) list.push(g); else index.set(g.owner, [g]) }
  return index
}
/** Shared groups minus the ones this member replaces, plus the member's own. Pass an index when asking for many members. */
export function groupsOf(project: Project, member: Member, index = groupIndex(project)): Group[] {
  const own = index.get(member.id) ?? []
  const replaced = new Set(own.map((g) => g.replaces))
  return [...(index.get(member.typeId) ?? []).filter((g) => !replaced.has(g.id)), ...own]
}

const show = (n: number) => String(Math.round(n * 1e4) / 1e4)
const signed = (terms: { times: number; text: string }[]) =>
  terms.map(({ times, text }, i) => `${times < 0 ? '− ' : i ? '+ ' : ''}${Math.abs(times) === 1 ? '' : `${show(Math.abs(times))} × `}${text}`).join(' ')

type Lookup = ReturnType<typeof fieldLookup>

function calculateGroup(project: Project, members: Map<string, Member>, lookup: Lookup, mass: MassBasis, member: Member, group: Group): GroupResult {
  const inputs = new Map<string, InputUse>()
  const unresolved: Unresolved[] = []
  const steps: Step[] = []
  const assumptions = [...(group.rule?.assumptions ?? [])]
  const estimated = new Set(group.rule?.estimate ? [group.rule.estimate] : [])
  const fail = (input: string, reason: string, fieldId: string | null = null) => {
    if (!unresolved.some((u) => u.input === input && u.reason === reason)) unresolved.push({ fieldId, input, reason })
    return null
  }

  /** Reads one input, or records why it cannot be used. Never returns a stand-in value. */
  const read = (name: string, unit: 'mm' | 'nos', of?: string): number | null => {
    const label = of ? `${of} ${name}` : name
    const owner = of ? members.get(of) : member
    if (!owner) return fail(label, 'unknown member')
    const f = lookup(name, owner, of ? undefined : group)
    if (f === 'ambiguous') return fail(label, 'two fields have this name; link one as an override')
    if (!f) return fail(label, 'not recorded')
    if (f.value === null) return fail(label, f.evidenceGap ?? 'unknown', f.id)
    if (f.unit !== unit) return fail(label, `expected ${unit}, recorded as ${f.unit}`, f.id)
    if (typeof f.value !== 'number' || !Number.isFinite(f.value) || f.value < 0) return fail(label, 'not a valid number', f.id)
    if (unit === 'nos' && !Number.isInteger(f.value)) return fail(label, 'must be a whole number', f.id)
    inputs.set(f.id, { name: label, fieldId: f.id, value: f.value, unit, status: f.status, evidence: f.evidence })
    if (f.gapFill) estimated.add(`${label}: ${f.gapFill}`)
    if (f.check?.basis === 'assumption') assumptions.push(`${label}: ${f.check.note}`)
    return f.value
  }

  const sum = (quantity: string, parts: Part[]): number | null => {
    const values = parts.map((p) => read(p.input, 'mm', p.of))
    if (values.some((v) => v === null)) return null
    const value = parts.reduce((total, p, i) => total + p.times * values[i]!, 0)
    const formula = signed(parts.map((p) => ({ times: p.times, text: p.of ? `${p.of} ${p.input}` : p.input })))
    const rounded = parts.some((p, i) => [p.times, values[i]!].some((n) => Number(show(n)) !== n))
    const exact = rounded ? { exact: parts.map((p, i) => `${p.times < 0 ? '-' : '+'}${Math.abs(p.times)}*${values[i]}`).join('').replace(/^\+/, '') } : {}
    steps.push({ quantity, formula, numbers: signed(parts.map((p, i) => ({ times: p.times, text: show(values[i]!) }))), ...exact, value, unit: 'mm' })
    return value
  }

  const countBars = (rule: BarRule): number | null => {
    if (rule.count.by === 'number') return read(rule.count.input, 'nos')
    let intervals: number | null = 0
    const { zones } = rule.count
    zones.forEach((zone, i) => {
      const at = zones.length > 1 ? ` in zone ${i + 1}` : ''
      const lengthMm = sum(`Distance between end bars${at}`, zone.length)
      const spacingMm = read(zone.spacing, 'mm')
      if (spacingMm === 0) fail(zone.spacing, 'spacing cannot be zero')
      if (lengthMm !== null && lengthMm < 0) fail(`length${at}`, 'cover and bar are larger than the member')
      if (lengthMm === null || lengthMm < 0 || !spacingMm) return void (intervals = null)
      const n = Math.ceil(lengthMm / spacingMm - SPACING_TOLERANCE)
      steps.push({ quantity: `Spaces${at}`, formula: `round up (distance / ${zone.spacing})`, numbers: `round up (${show(lengthMm)} / ${show(spacingMm)})`, value: n, unit: 'nos' })
      if (intervals !== null) intervals += n
    })
    if (intervals === null) return null
    steps.push({ quantity: 'Positions', formula: 'spaces + 1', numbers: `${intervals} + 1`, value: intervals + 1, unit: 'nos' })
    return intervals + 1
  }

  const result: GroupResult = {
    groupId: group.id, memberId: member.id, role: group.role,
    diameterMm: null, count: null, cutLengthMm: null, totalLengthM: null, kgPerM: null, kg: null,
    steps, ruleIds: group.countedIn ? ['RUL-10'] : [], inputs: [], unresolved, assumptions, estimated: [], evidence: group.evidence, verification: 'unresolved',
  }
  if (group.countedIn) return { ...result, kg: 0, countedIn: group.countedIn, assumptions: [`Same bars as ${group.countedIn}; measured there once`], verification: 'verified' }
  if (!group.rule) {
    fail(group.role, 'no calculation rule: detail not yet measured')
    return result
  }

  const { rule } = group
  const diameterMm = read(rule.diameter, 'mm')
  if (diameterMm !== null) {
    const { min, max } = PLAUSIBLE_DIAMETER_MM
    if (!Number.isInteger(diameterMm) || diameterMm < min || diameterMm > max) fail(rule.diameter, 'not a possible bar diameter')
    else {
      result.diameterMm = diameterMm
      result.kgPerM = mass.kgPerM(diameterMm)
      if (result.kgPerM === null) fail('mass per metre', `${mass.name}: nothing for ${diameterMm} mm`)
    }
  }
  const positions = countBars(rule)
  const each = rule.perPosition ? read(rule.perPosition, 'nos') : 1
  if (positions !== null && each !== null) {
    result.count = positions * each
    if (rule.perPosition) steps.push({ quantity: 'Bars', formula: `positions × ${rule.perPosition}`, numbers: `${positions} × ${each}`, value: result.count, unit: 'nos' })
  }
  for (const side of rule.sides ?? []) {
    const values = side.map((p) => read(p.input, 'mm', p.of))
    if (values.every((v) => v !== null) && side.reduce((total, p, i) => total + p.times * values[i]!, 0) <= 0) fail('cutting length', 'cover is larger than the member')
  }
  const cut = sum('Cutting length', rule.cut)
  if (cut !== null && cut <= 0) fail('cutting length', 'must be more than zero')
  else result.cutLengthMm = cut

  const counting = rule.count.by === 'number' ? ['RUL-04'] : rule.count.zones.length > 1 ? ['RUL-01', 'RUL-03'] : ['RUL-01']
  result.ruleIds = [...new Set([...counting, 'RUL-05', ...(rule.ruleIds ?? []), 'RUL-08', 'RUL-09'])]
  result.inputs = [...inputs.values()]
  result.estimated = [...estimated]
  if (unresolved.length || result.count === null || result.cutLengthMm === null || result.kgPerM === null) return result
  result.totalLengthM = (result.count * result.cutLengthMm) / 1000
  steps.push({ quantity: 'Total length', formula: 'bars × cutting length / 1000', numbers: `${result.count} × ${show(result.cutLengthMm)} / 1000`, value: result.totalLengthM, unit: 'm' })
  result.kg = result.totalLengthM * result.kgPerM
  steps.push({ quantity: 'Mass', formula: `total length × mass per metre (${mass.name})`, numbers: `${show(result.totalLengthM)} × ${show(result.kgPerM)}`, value: result.kg, unit: 'kg' })
  result.verification = mass.verified && result.inputs.every(isVerified) ? 'verified' : 'unverified'
  return result
}

function addUp(parts: Pick<GroupResult, 'kg' | 'diameterMm' | 'estimated'>[], complete: boolean): Sum {
  const sum: Sum = { knownKg: 0, estimatedKg: 0, complete, byDiameter: {} }
  for (const { kg, diameterMm, estimated } of parts) {
    if (kg === null || diameterMm === null) continue
    sum.knownKg += kg
    if (estimated.length) sum.estimatedKg += kg
    sum.byDiameter[diameterMm] = (sum.byDiameter[diameterMm] ?? 0) + kg
  }
  return sum
}

/** Real projects only: chairs and separators must be measured, or left out by a named decision. */
function supportSteel(project: Project): { open: string[]; exclusions: string[] } {
  const s = project.supportSteel
  const decided = !!s && s.status !== 'unresolved' && !!s.by?.trim() && !!s.note.trim()
  if (decided && s.status === 'measured' && project.groups.some((g) => isSupportSteel(g.role))) return { open: [], exclusions: [] }
  if (decided && s.status !== 'measured') {
    const what = s.status === 'excluded' ? 'excluded' : 'recorded as not required'
    return { open: [], exclusions: [`Chairs and separators ${what} by ${s.by}: ${s.note}`] }
  }
  if (project.synthetic && !s) return { open: [], exclusions: [] }
  return { open: [`Chairs and separators: quantity not settled${s?.note ? ` (${s.note})` : ''}`], exclusions: [] }
}

/** Calculates every in-scope member. When a sum is not `complete`, knownKg is only a part of the answer: label it draft. */
export function calculate(project: Project): Estimate {
  const mass = massBasis(project)
  const lookup = fieldLookup(project)
  const index = groupIndex(project)
  const byId = new Map(project.members.map((m) => [m.id, m]))
  const members = project.members.filter((m) => m.inScope).map((member): MemberResult => {
    const groups = groupsOf(project, member, index).map((g) => calculateGroup(project, byId, lookup, mass, member, g))
    const unresolved = groups.flatMap((g) => g.unresolved)
    if (!groups.length) unresolved.push({ fieldId: null, input: 'reinforcement', reason: 'no bar groups recorded' })
    const verification = unresolved.length ? 'unresolved' : groups.every((g) => g.verification === 'verified') ? 'verified' : 'unverified'
    return { memberId: member.id, kind: member.kind, groups, unresolved, verification, ...addUp(groups, !unresolved.length) }
  })
  const totalOf = (list: MemberResult[]) => addUp(list.flatMap((m) => m.groups), list.length > 0 && list.every((m) => m.complete))
  const ofKind = (kind: Member['kind']) => totalOf(members.filter((m) => m.kind === kind))
  const { open, exclusions } = supportSteel(project)
  const total = totalOf(members)
  return {
    engineVersion: ENGINE_VERSION,
    massBasis: { name: mass.name, verified: mass.verified },
    members,
    byKind: { footing: ofKind('footing'), column: ofKind('column'), beam: ofKind('beam') },
    total: { ...total, complete: total.complete && !open.length },
    open,
    exclusions,
  }
}
