// Private project file, version 1. Written by app/extract (Python), read by the app.
// Affected members, review tasks and calculation dependencies are derived, never stored.

import { ruleById } from '../engine/rules.ts'
import { plausibleMass } from '../engine/steel.ts'

export const PROJECT_VERSION = 1

export type Source = {
  id: string
  sha256: string
  fileName: string
  /** `geometry` is what the page looked like when the boxes were recorded. The viewer compares it before it draws any box. */
  sheets: { page: number; sheet: string; revision: string; geometry?: PageGeometry }[]
}
/** Visible area in unrotated PDF points, and the rotation the file asks for. */
export type PageGeometry = { view: [number, number, number, number]; rotate: 0 | 90 | 180 | 270 }

/** Unrotated PDF points, origin bottom-left. Valid at any zoom or page rotation. */
export type Box = {
  source: string
  page: number // 1-based
  rect: [x0: number, y0: number, x1: number, y1: number]
  role: 'value' | 'context'
  /** What this place shows, when the records do not say it. */
  purpose?: string
}

export type Value = number | string

export type Reading = {
  method: 'text' | 'vector' | 'ocr' | 'ai' | 'human' | 'derived'
  version: string
  raw: string
  value: Value | null
}

/** Specific uncertainty -> the F003 queue's issue-type filter. */
export const ISSUE_FILTER = {
  'unreadable': 'extraction uncertainty',
  /** At least two different values were read. One value alone is never a conflict: see issueOf. */
  'conflicting-readings': 'extraction uncertainty',
  /** One reading. The software looked for the matching dimension on the plan and did not find it. */
  'dimension-not-matched': 'extraction uncertainty',
  /** One reading, and nothing else on the drawings confirms it. */
  'uncorroborated': 'extraction uncertainty',
  'missing': 'missing information',
  'invalid-notation': 'extraction uncertainty',
  'ambiguous-association': 'extraction uncertainty',
  'duplicate-or-missing-member': 'inconsistency',
  'conflicting-revisions': 'inconsistency',
  'support-geometry': 'missing information',
  'continuity': 'missing information',
  'assumption': 'missing information',
  'standards-conflict': 'engineering conflict',
} as const
export type IssueKind = keyof typeof ISSUE_FILTER

/** Different values that were read for a field. 150 and "150" are one value. */
export const distinctReadings = (f: Pick<Field, 'readings'>) => new Set(f.readings.flatMap((r) => (r.value === null ? [] : [String(r.value)]))).size
/**
 * The doubt that is really there. Older files say "conflicting" for a value that was read once and only failed a comparison;
 * a reviewer would then look for a second value that does not exist. The doubt stays, under its right name.
 */
export function issueOf(f: Pick<Field, 'issue' | 'readings' | 'failedChecks'>): IssueKind | undefined {
  if (f.issue !== 'conflicting-readings' || distinctReadings(f) > 1) return f.issue
  return f.failedChecks.some((c) => /not matched/i.test(c)) ? 'dimension-not-matched' : 'uncorroborated'
}

/**
 * How far a gap-filling assumption is supported (DEC-052). tested: its pattern held in a recorded test on this drawing set.
 * weak: tested, with a poor or small result. untestable: these drawings cannot show whether it is right.
 */
export const SUPPORT = ['tested', 'weak', 'untestable'] as const
export type EstimateSupport = (typeof SUPPORT)[number]

/**
 * Field states. Quantity approval is separate and lives in review/state.ts.
 * extracted: read by a machine. cross-checked: also passed an automatic comparison. corrected: changed, awaiting a check.
 * verified: a person checked it. Everything except verified blocks approval of the quantities that use it.
 */
export const STATUSES = ['extracted', 'cross-checked', 'needs-review', 'disputed', 'corrected', 'verified', 'deferred', 'info-requested'] as const
export type Status = (typeof STATUSES)[number]

/** Who verified a field or link, and what they checked it against. */
export type Check = { by: string; at: string; basis: 'drawing' | 'assumption'; note: string }

export type Field = {
  id: string
  /** A type, member or group ID. A shared schedule value is one field on its type. */
  owner: string
  name: string
  unit: 'mm' | 'nos' | 'text'
  /** null = unknown. 0 is allowed only when a reading states zero explicitly. */
  value: Value | null
  evidence: Box[]
  /** Required when there is no exact value box: why it is missing. */
  evidenceGap?: string
  readings: Reading[]
  failedChecks: string[]
  issue?: IssueKind
  blocking: boolean
  status: Status
  /** Set on an instance-specific value that replaces a shared field. */
  overrides?: string
  /** Present exactly when status is verified. */
  check?: Check
  /** The drawing does not give this value; it was filled by this stated assumption. Steel that uses it is an estimate. */
  gapFill?: string
  /** How well that assumption is supported. */
  gapSupport?: EstimateSupport
  /** Independent evidence that gives the same value, in words. Another reading of the same print is not independent. */
  agreesWith?: string
}

/** 'grid' holds gridline dimensions shared by many members; it has no members of its own. */
export type MemberType = {
  id: string
  kind: Member['kind'] | 'grid'
  /** A type without members that holds values shared by several types, such as the cover of every footing. Asked once. */
  common?: string
}
/** The types whose fields a member of this type may use: its own, then the common one. */
export function typeChain(project: Pick<Project, 'types'>, typeId: string): string[] {
  const common = project.types.find((t) => t.id === typeId)?.common
  return common ? [typeId, common] : [typeId]
}
export type Member = {
  id: string
  kind: 'footing' | 'column' | 'beam'
  typeId: string
  place: string
  inScope: boolean
  evidence: Box[]
}

/** One signed term of a length: `times` x the named input. `of` reads it from another member (bars through several spans). */
export type Part = { input: string; times: number; of?: string }

/**
 * How one group of identical bars is measured. Rules hold input names, never dimensions, so every number stays a field.
 * number: the drawing states the count. spacing: the drawing states a maximum spacing over one or more zones laid end to
 * end; each `length` runs between the first and last bar centres of its zone, and zones share their boundary bar.
 */
export type BarRule = {
  diameter: string
  count: { by: 'number'; input: string } | { by: 'spacing'; zones: { length: Part[]; spacing: string }[] }
  /** Bars or rings at each counted position, for example two rings for a 4-legged stirrup. */
  perPosition?: string
  /** Cutting length = sum of parts. */
  cut: Part[]
  /** Straight sides that must be longer than zero on their own; a hook must not hide an impossible one. */
  sides?: Part[][]
  /** IDs from engine/rules.ts that explain how this rule measures. */
  ruleIds?: string[]
  /** Conventions and omissions a reviewer must see. */
  assumptions: string[]
  /** The drawing shows the detail but not its shape, so the shape is assumed. Its steel is an estimate. */
  estimate?: string
  estimateSupport?: EstimateSupport
}
export type Group = {
  id: string
  owner: string
  role: string
  evidence: Box[]
  /** Missing = the detail is known to exist but cannot be measured yet. */
  rule?: BarRule
  /** Member-specific group used instead of this shared group. */
  replaces?: string
  /** The same physical bars are already measured in this other group. */
  countedIn?: string
}

export type Link = {
  id: string
  kind: 'supports' | 'left-support' | 'right-support' | 'on-grid' | 'continues-into'
  from: string
  /** null = known to exist, target unknown. */
  to: string | null
  evidence: Box[]
  status: Status
  check?: Check
}

/** Nominal mass per metre by diameter (mm). checkedBy is null until a person has checked it against the source. */
export type MassTable = { source: string; checkedBy: string | null; kgPerM: Record<string, number> }

/**
 * Chairs and separators are measured steel (IS 1200 Part 8, 11.1), so a real project must say what happened to them.
 * measured: recorded as bar groups. excluded or none-required: a named person's decision, with a reason.
 */
export type SupportSteel = { status: 'measured' | 'excluded' | 'none-required' | 'unresolved'; note: string; by: string | null }
/** A bar group whose role names it as support steel. */
export const isSupportSteel = (role: string) => /chair|separator|spacer/i.test(role)

/**
 * A review question that is bigger than one value: an interpretation, a conflict or a gap that several members share.
 * It is stored, so its status and answer have a history. Effects on quantity are calculated when shown, never stored.
 */
export const QUESTION_STATUSES = ['PROVISIONAL', 'NEEDS_REVIEW', 'CONFLICT', 'MISSING_INFORMATION', 'ENGINEER_CLARIFICATION', 'CONFIRMED', 'CORRECTED', 'DEFERRED'] as const
export type QuestionStatus = (typeof QUESTION_STATUSES)[number]
export const NATURES = ['drawing fact', 'derived calculation', 'AI interpretation', 'estimating assumption', 'missing information', 'engineer decision'] as const
/** What an alternative reading puts in place of the present one. `without` removes bar groups; `outOfScope` takes members out of the estimate. */
export type Effect = { fields: { id: string; value: number }[]; groups: Group[]; without: string[]; outOfScope?: string[] }
/** effect null: the alternative is real, but its steel cannot be calculated from what is known. */
export type Option = { id: string; label: string; effect: Effect | null; note?: string }
export type Resolution = { by: string; at: string; role: 'estimator' | 'engineer'; basis: 'drawing' | 'assumption'; note: string; option?: string }
export type Question = {
  id: string
  /** ID in the earlier questionnaire, such as R16. Null for a question that came later. */
  origin: string | null
  title: string
  category: string
  nature: (typeof NATURES)[number]
  question: string
  interpretation: string
  assumption: string | null
  options: Option[]
  memberIds: string[]
  groupIds: string[]
  /** Values this question settles. They are asked here, not one by one. */
  fieldIds: string[]
  /** Unknown connections that are the same question. */
  linkIds?: string[]
  /** Questions with the same root wait for one unknown thing, named here. The queue shows them as one group; each keeps its own answer. */
  root?: string
  evidence: Box[]
  /** Places known only by page. The viewer opens the page and says that the exact spot is not recorded. */
  pages: { source: string; page: number; note: string }[]
  confidence: { level: 'low' | 'medium' | 'high'; why: string }
  /** Decisions that belong to the structural engineer. An estimator may work with an assumption meanwhile. */
  needsEngineer: boolean
  /** Set when the calculator cannot measure the detail. No value of this question may then be entered, because the result would be wrong. */
  unsupported?: string
  /** Answers given to an earlier questionnaire, word for word. They are reports, not checks. */
  earlier?: string[]
  /** A person looked and could not settle it here. The question stays open. */
  finding?: { by: string; at: string; note: string }
  status: QuestionStatus
  resolution?: Resolution
}
/** Only an answer closes a question. */
export const isClosed = (q: Pick<Question, 'status'>) => q.status === 'CONFIRMED' || q.status === 'CORRECTED'

export type Project = {
  version: typeof PROJECT_VERSION
  name: string
  synthetic: boolean
  sources: Source[]
  types: MemberType[]
  members: Member[]
  groups: Group[]
  fields: Field[]
  links: Link[]
  /** Required for a real project. A synthetic project uses the d²/162 approximation and must not have one. */
  massTable?: MassTable
  /** Missing means not yet decided, never zero. */
  supportSteel?: SupportSteel
  questions?: Question[]
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

const isText = (x: unknown): x is string => typeof x === 'string' && x.trim() !== ''
const isCheck = (x: unknown) => isObject(x) && isText(x.by) && isText(x.at) && (x.basis === 'drawing' || (x.basis === 'assumption' && isText(x.note)))
const isParts = (x: unknown) =>
  Array.isArray(x) && x.length > 0 && x.every((p) => isObject(p) && isText(p.input) && Number.isFinite(p.times) && (p.of === undefined || isText(p.of)))
/** Two ways of giving the same hook or bend. One rule must use one of each pair, or steel is counted twice. */
const EXCLUSIVE: [string[], string[]][] = [[['hook', 'bendDeduction'], ['hookTail', 'bendRadius']], [['endBend'], ['endLeg']]]
const mixesConventions = (cut: { input: string }[]) => EXCLUSIVE.some(([a, b]) => cut.some((p) => a.includes(p.input)) && cut.some((p) => b.includes(p.input)))

function isBarRule(x: unknown): boolean {
  if (!isObject(x) || !isText(x.diameter) || !isParts(x.cut) || mixesConventions(x.cut as Part[]) || !Array.isArray(x.assumptions) || !isObject(x.count)) return false
  if (x.perPosition !== undefined && !isText(x.perPosition)) return false
  if (x.sides !== undefined && !(Array.isArray(x.sides) && x.sides.every(isParts))) return false
  if (x.estimate !== undefined && !isText(x.estimate)) return false
  if (x.estimateSupport !== undefined && !(x.estimate !== undefined && SUPPORT.includes(x.estimateSupport as EstimateSupport))) return false
  if (x.ruleIds !== undefined && !(Array.isArray(x.ruleIds) && x.ruleIds.every((id) => ruleById.has(id as string)))) return false
  if (x.count.by === 'number') return isText(x.count.input)
  const zones = x.count.zones
  return x.count.by === 'spacing' && Array.isArray(zones) && zones.length > 0 && zones.every((z) => isObject(z) && isText(z.spacing) && isParts(z.length))
}

/** Returns every problem found; an empty list means the file is safe to load. */
export function validateProject(input: unknown): string[] {
  const problems: string[] = []
  if (!isObject(input)) return ['not a project file']
  if (input.version !== PROJECT_VERSION) return [`unsupported version ${String(input.version)}`]
  const lists = ['sources', 'types', 'members', 'groups', 'fields', 'links'] as const
  for (const key of lists) {
    if (!Array.isArray(input[key]) || !input[key].every((r) => isObject(r) && typeof r.id === 'string' && r.id)) {
      problems.push(`${key} must be a list of records with IDs`)
    }
  }
  if (problems.length) return problems
  const p = input as unknown as Project

  const ids = new Set<string>()
  if (p.questions !== undefined && !(Array.isArray(p.questions) && p.questions.every((q) => isObject(q) && isText(q.id)))) return ['questions must be a list of records with IDs']
  for (const key of [...lists, 'questions'] as const) {
    for (const { id } of p[key] ?? []) {
      if (ids.has(id)) problems.push(`duplicate ID ${id}`)
      ids.add(id)
    }
  }
  const sources = new Map(p.sources.map((s) => [s.id, s]))
  const types = new Set(p.types.map((t) => t.id))
  const members = new Set(p.members.map((m) => m.id))
  const owners = new Set([...types, ...members, ...p.groups.map((g) => g.id)])
  const fields = new Map(p.fields.map((f) => [f.id, f]))
  const groups = new Map(p.groups.map((g) => [g.id, g]))
  const typeOf = new Map(p.members.map((m) => [m.id, m.typeId]))

  const checkEvidence = (id: string, evidence: unknown) => {
    if (!Array.isArray(evidence)) return void problems.push(`${id}: evidence must be a list`)
    for (const box of evidence as Box[]) {
      const pages = sources.get(box.source)?.sheets
      if (!pages?.some((s) => s.page === box.page)) problems.push(`${id}: evidence points to an unknown page`)
      const r = box.rect
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite) || r[0] >= r[2] || r[1] >= r[3]) {
        problems.push(`${id}: invalid evidence box`)
      }
    }
  }

  for (const s of p.sources) for (const sh of s.sheets ?? []) if (sh.geometry !== undefined) {
    const g = sh.geometry
    if (!isObject(g) || !Array.isArray(g.view) || g.view.length !== 4 || !g.view.every(Number.isFinite) || g.view[0] >= g.view[2] || g.view[1] >= g.view[3] || ![0, 90, 180, 270].includes(g.rotate)) problems.push(`${s.id} page ${sh.page}: invalid page geometry`)
  }
  for (const t of p.types) if (t.common !== undefined) {
    const common = p.types.find((x) => x.id === t.common)
    if (!common || common.id === t.id || common.kind !== t.kind || common.common !== undefined || p.members.some((m) => m.typeId === common.id)) problems.push(`${t.id}: invalid common type`)
  }
  for (const m of p.members) {
    if (!types.has(m.typeId)) problems.push(`${m.id}: unknown type ${m.typeId}`)
    checkEvidence(m.id, m.evidence)
  }
  for (const g of p.groups) {
    if (!types.has(g.owner) && !members.has(g.owner)) problems.push(`${g.id}: unknown owner ${g.owner}`)
    checkEvidence(g.id, g.evidence)
    if (g.rule !== undefined && !isBarRule(g.rule)) problems.push(`${g.id}: invalid calculation rule`)
    if (g.replaces !== undefined && !(members.has(g.owner) && groups.get(g.replaces)?.owner === typeOf.get(g.owner))) problems.push(`${g.id}: replaces an unrelated group`)
    if (g.countedIn !== undefined && (g.countedIn === g.id || !groups.has(g.countedIn))) problems.push(`${g.id}: counted in an unknown group`)
  }
  const named = new Set<string>()
  for (const f of p.fields) {
    if (!owners.has(f.owner)) problems.push(`${f.id}: unknown owner ${f.owner}`)
    checkEvidence(f.id, f.evidence)
    const key = JSON.stringify([f.owner, f.name, f.overrides ?? null])
    if (named.has(key)) problems.push(`${f.id}: ${f.owner} already has a field named ${f.name}`)
    named.add(key)
    if (!STATUSES.includes(f.status)) problems.push(`${f.id}: unknown status`)
    if (f.issue !== undefined && !Object.hasOwn(ISSUE_FILTER, f.issue)) problems.push(`${f.id}: unknown issue`)
    if (!Array.isArray(f.readings) || !Array.isArray(f.failedChecks)) problems.push(`${f.id}: readings and failedChecks must be lists`)
    if (typeof f.value === 'number' && !(Number.isFinite(f.value) && f.value >= 0)) problems.push(`${f.id}: invalid number`)
    if (f.value === 0 && !f.readings?.some?.((r) => r.value === 0 && r.method !== 'derived' && r.raw.trim() !== '')) {
      problems.push(`${f.id}: zero needs an explicit reading; use null for unknown`)
    }
    const hasBox = Array.isArray(f.evidence) && f.evidence.some((b) => b.role === 'value')
    if (!hasBox && !f.evidenceGap) problems.push(`${f.id}: no evidence box and no reason given`)
    if (f.value === null) {
      if (!f.issue) problems.push(`${f.id}: unknown value needs an issue`)
      if (f.status === 'extracted' || f.status === 'cross-checked' || f.status === 'verified' || f.status === 'corrected') {
        problems.push(`${f.id}: unknown value cannot be ${f.status}`)
      }
    } else if (f.status === 'extracted' && !hasBox) {
      problems.push(`${f.id}: extracted value has no evidence box`)
    }
    if ((f.status === 'verified') !== isCheck(f.check)) problems.push(`${f.id}: verified needs a named check, and only verified has one`)
    if ((f.status === 'extracted' || f.status === 'cross-checked') && f.failedChecks?.length) problems.push(`${f.id}: failed checks need review`)
    if (f.gapSupport !== undefined && !(f.gapFill !== undefined && SUPPORT.includes(f.gapSupport))) problems.push(`${f.id}: how well an assumption is supported needs a stated assumption`)
    if (f.gapFill !== undefined && !(isText(f.gapFill) && f.value !== null && !hasBox)) problems.push(`${f.id}: a filled gap needs a value, a stated assumption and no drawing box`)
    if (f.overrides !== undefined) {
      const shared = fields.get(f.overrides)
      const typeId = typeOf.get(f.owner)
      // A member may replace a value of its type; a type may replace a value of its common type.
      const sharedOwners = typeId ? [...typeChain(p, typeId), ...p.groups.filter((g) => g.owner === typeId).map((g) => g.id)] : typeChain(p, f.owner).slice(1)
      if (!shared || shared.name !== f.name || !sharedOwners.includes(shared.owner)) problems.push(`${f.id}: invalid override`)
    }
  }
  for (const l of p.links) {
    if (!members.has(l.from)) problems.push(`${l.id}: unknown member ${l.from}`)
    if (l.to !== null && l.kind !== 'on-grid' && !members.has(l.to)) problems.push(`${l.id}: unknown member ${l.to}`)
    if (l.to === null && ['extracted', 'cross-checked', 'corrected', 'verified'].includes(l.status)) {
      problems.push(`${l.id}: unknown link cannot be ${l.status}`)
    }
    if (!STATUSES.includes(l.status)) problems.push(`${l.id}: unknown status`)
    if ((l.status === 'verified') !== isCheck(l.check)) problems.push(`${l.id}: verified needs a named check, and only verified has one`)
    checkEvidence(l.id, l.evidence)
  }
  for (const q of p.questions ?? []) {
    const bad = (why: string) => problems.push(`${q.id}: ${why}`)
    if (!QUESTION_STATUSES.includes(q.status) || !NATURES.includes(q.nature)) bad('unknown status or nature')
    if (![q.title, q.category, q.question, q.interpretation, q.confidence?.why].every(isText) || !['low', 'medium', 'high'].includes(q.confidence.level)) { bad('a question needs a title, category, question, interpretation and a reason for its confidence'); continue }
    checkEvidence(q.id, q.evidence)
    if (!Array.isArray(q.pages) || !q.pages.every((r) => isText(r.note) && sources.get(r.source)?.sheets.some((s) => s.page === r.page))) bad('a page reference needs a known page and a note')
    else if (!q.evidence.length && !q.pages.length) bad('a question needs evidence or a page to open')
    if (!Array.isArray(q.memberIds) || !q.memberIds.every((id) => members.has(id))) bad('unknown member')
    if (!Array.isArray(q.fieldIds) || !q.fieldIds.every((id) => fields.has(id))) bad('unknown field')
    // A chosen alternative may have replaced a group, so a group ID may also come from an option.
    const known = new Set((Array.isArray(q.options) ? q.options : []).flatMap((o) => [...(o.effect?.groups ?? []).map((g) => g.id), ...(o.effect?.without ?? [])]))
    if (!Array.isArray(q.groupIds) || !q.groupIds.every((id) => groups.has(id) || known.has(id))) bad('unknown bar group')
    if (!Array.isArray(q.options) || !q.options.every((o) => isText(o.id) && isText(o.label) && (o.effect === null || o.effect.fields.every((f) => fields.has(f.id) && Number.isFinite(f.value) && f.value >= 0))) || new Set(q.options.map((o) => o.id)).size !== q.options.length) bad('invalid alternative')
    const r = q.resolution
    if (isClosed(q) !== (r !== undefined) || (r && !(isText(r.by) && isText(r.at) && ['estimator', 'engineer'].includes(r.role)))) bad('a closed question names who answered it, and only a closed one')
  }
  if (p.supportSteel !== undefined) {
    const s = p.supportSteel
    if (!isObject(s) || !['measured', 'excluded', 'none-required', 'unresolved'].includes(s.status)) problems.push('invalid chairs and separators record')
    else if (s.status !== 'unresolved' && !(isText(s.by) && isText(s.note))) problems.push('chairs and separators: a decision needs a name and a reason')
    else if (s.status === 'measured' && !p.groups.some((g) => isText(g.role) && isSupportSteel(g.role))) problems.push('chairs and separators are said to be measured, but no bar group records them')
  }
  if (p.massTable !== undefined) {
    const t = p.massTable
    if (p.synthetic) problems.push('a synthetic project uses the approximate mass, not a mass table')
    if (!isObject(t) || !t.source || !isObject(t.kgPerM) || !Object.entries(t.kgPerM).every(([d, m]) => Number(d) > 0 && Number.isFinite(m) && m > 0)) {
      problems.push('invalid mass table')
    } else {
      if (t.checkedBy !== null && !isText(t.checkedBy)) problems.push('the mass table must name who checked it, or say null')
      for (const [d, m] of Object.entries(t.kgPerM)) if (!plausibleMass(Number(d), m)) problems.push(`mass table: ${m} kg/m is not possible for a ${d} mm steel bar`)
    }
  }
  return problems
}

/** Only a person's check settles a value (DEC-011). */
export const isVerified = (x: { status: Status }) => x.status === 'verified'
