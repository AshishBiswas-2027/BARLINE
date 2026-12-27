// Turns read beam spans and drawn bars into bar groups with number fields. It holds conventions and names, never project values.
// A bar is described by where it starts and ends along its run of spans. Its length is then built from printed numbers only.
import { closedTies, crossLinks, part, type CoverTo, type Zone } from '../engine/recipes.ts'
import type { BarRule, Box, Field, Group, IssueKind, Link, Member, MemberType, Part, Project } from './project.ts'
import { bySize, multiple, type Multiple } from './schedules.ts'

export const EVERY_BEAM = 'type:every beam'

/** `side` is the side of the column's own section that lies along the beam. A round column has one size. */
/** The size of a support along the beam, printed between the beam faces beside it, for a support whose own section gives none. gapFill: assumed instead. */
export type Along = { value: number; raw: string; boxes: Box[]; doubts: string[]; gapFill?: string }
export type Support = { along?: Along } & ({ kind: 'column'; id: string; side: 'width' | 'depth' | 'sectionDiameter'; sideKnown?: boolean } | { kind: 'beam'; id: string; also?: string[] } | { kind: 'free' } | { kind: 'unknown'; note?: string })
type Printed = { value: number; raw: string; box: Box }
export type BeamSpan = {
  id: string
  type: string
  /** The spans of one continuous beam, in elevation order, and this span's place in it. */
  run: string[]
  index: number
  place: string
  plan: Box
  title: Box
  left: Support
  right: Support
  clear: { value: number | null; raw: string; boxes: Box[]; doubts: string[]; others: number[]; gapFill?: string }
  width: (Printed & { doubts: string[] }) | null
  depth: (Printed & { doubts: string[] }) | null
  /** Zones from left to right as [number of stirrups, spacing]; the number of the middle zone is null. */
  stirrup: { diameter: number | null; zones: [number | null, number | null][]; legs: number | string; doubts: string[]; raw: string; box: Box; /** Stated assumptions for a bar size or a whole note that could not be read. */ gapFill?: { diameter?: string; zones?: string } } | null
}
/** end: anchored in the support. free end: stops at the cover. middle: the bar carries on into the next span. Otherwise a printed distance from a support centre. */
export type BarEnd = { support: number; at: 'end' | 'inside' | 'free end' | 'middle' } | { support: number; span: number; mm: number | null; raw?: string | null; box?: Box | null; gapFill?: string }
export type BeamBar = {
  owner: string
  face: 'top' | 'bottom'
  kind: 'through' | 'extra'
  from: BarEnd
  to: BarEnd
  sets: { count: number | null; diameter: number | null; raw: string; box: Box; doubts: string[] }[]
  doubts: string[]
}
export type BeamConventions = { coverTo: CoverTo; endZoneCounts: 'ties' | 'spaces'; bendRadius: Multiple; hookTail: Multiple; anchorage: Multiple }

const merge = (parts: Part[]): Part[] => {
  const out: Part[] = []
  for (const p of parts) {
    const same = out.find((o) => o.input === p.input && o.of === p.of)
    if (same) same.times += p.times
    else out.push({ ...p })
  }
  return out.filter((p) => Math.abs(p.times) > 1e-12)
}
const minus = (parts: Part[]) => parts.map((p) => ({ ...p, times: -p.times }))
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)
/** For a bar whose size is not known yet: lengths given as multiples of the diameter are written that way, so one answer settles them all. */
const byDiameter = (rule: BarRule, times: Record<string, number>): BarRule => ({
  ...rule, cut: merge(rule.cut.map((p) => (p.input in times ? { input: rule.diameter, times: p.times * times[p.input] } : p))),
  assumptions: [...rule.assumptions, ...Object.entries(times).filter(([n]) => rule.cut.some((p) => p.input === n)).map(([n, t]) => `${n} is taken as ${t} bar diameters until the bar size is known`)],
})
const camel = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ''))

/** Half of the support beside a span, taken from the column or beam that is the support. */
function half(span: BeamSpan, end: 'left' | 'right', owner: string): Part[] {
  const s = span[end]
  if (s.kind === 'free') return []
  if (s.kind === 'unknown' || s.along) return [part(`${end}SupportWidth`, 0.5, span.id === owner ? undefined : span.id)]
  return [part(s.kind === 'column' ? s.side : 'width', 0.5, s.id)]
}

/** Cutting length of a straight bar between two ends of a run. Positions are measured from support centres. */
export function barLength(run: BeamSpan[], owner: string, from: BarEnd, to: BarEnd, names: { from: string; to: string }): Part[] {
  const own = (id: string) => (id === owner ? undefined : id)
  const between = (a: number, b: number): Part[] => run.slice(a, b).flatMap((s) => [part('clearSpan', 1, own(s.id)), ...half(s, 'left', owner), ...half(s, 'right', owner)])
  const centres = from.support <= to.support ? between(from.support, to.support) : minus(between(to.support, from.support))
  // distance of each bar end beyond its support centre, positive to the right
  const start: Part[] = 'at' in from
    ? from.at === 'middle' ? [] : from.at === 'free end' ? [part('cover')] : [...half(run[from.support], 'left', owner), part('anchorage', -1)]
    : [part(names.from, from.support === from.span ? 1 : -1)]
  const stop: Part[] = 'at' in to
    ? to.at === 'middle' ? [] : to.at === 'free end' ? [part('cover', -1)] : [...minus(half(run[to.support - 1], 'right', owner)), part('anchorage')]
    : [part(names.to, to.support === to.span ? 1 : -1)]
  return merge([...centres, ...stop, ...minus(start)])
}

export type Zones = { zones: Zone[]; values: Record<string, number | null>; doubts: string[] } | null
/** Stirrup zones between the support faces. The first and last stirrup are taken at the faces. */
export function stirrupZones(read: [number | null, number | null][], counts: 'ties' | 'spaces'): Zones {
  if (read.length === 1) return { zones: [{ length: [part('clearSpan')], spacing: 'midSpacing' }], values: { midSpacing: read[0][1] }, doubts: [] }
  const m = (read.length - 1) / 2
  if (!Number.isInteger(m) || read.findIndex((z) => z[0] === null) !== m) return null
  const values: Record<string, number | null> = {}
  const doubts: string[] = []
  const ends: Zone[] = []
  for (let i = 0; i < m; i++) {
    const [a, b] = [read[i], read[read.length - 1 - i]]
    const pick = (k: 0 | 1) => { if (a[k] !== null && b[k] !== null && a[k] !== b[k]) doubts.push('The zones at the two ends differ; the left one is used'); return a[k] ?? b[k] }
    const [n, s] = [pick(0), pick(1)]
    const name = i === 0 ? 'end' : i === 1 ? 'second' : `zone${i + 1}`
    // Only the first zone starts with a stirrup of its own; every later one begins where the last ended.
    values[`${name}Zone`] = n === null || s === null ? null : (n - (i === 0 && counts === 'ties' ? 1 : 0)) * s
    values[`${name}Spacing`] = s
    ends.push({ length: [part(`${name}Zone`)], spacing: `${name}Spacing` })
  }
  values.midSpacing = read[m][1]
  return { zones: [...ends, { length: [part('clearSpan'), ...ends.map((z) => part(z.length[0].input, -2))], spacing: 'midSpacing' }, ...[...ends].reverse()], values, doubts }
}

export function buildBeams(read: { spans: BeamSpan[]; bars: BeamBar[] }, shared: Field[], use: BeamConventions): Pick<Project, 'types' | 'members' | 'groups' | 'fields' | 'links'> {
  const types: MemberType[] = [{ id: EVERY_BEAM, kind: 'beam' }]
  const members: Member[] = []
  const groups: Group[] = []
  const fields: Field[] = shared.map((f) => ({ ...f }))
  const links: Link[] = []
  const byId = new Map(read.spans.map((s) => [s.id, s]))
  const places = (type: string) => read.spans.filter((s) => s.type === type).length
  const known = new Set<string>()
  const sizes = { main: new Set<number>(), tie: new Set<number>() }

  const add = (owner: string, name: string, unit: 'mm' | 'nos', value: number | null, raw: string, evidence: Box[], doubts: string[], missing = 'not printed or not readable', issue: IssueKind = 'missing', method: 'vector' | 'text' | 'derived' = 'vector', gapFill?: string) => {
    const id = `${owner}.${name}`
    if (known.has(id)) return
    known.add(id)
    if (gapFill && value !== null) {
      // Any place shown is where the assumption was taken from, never where this value is printed.
      const context = evidence.map((b): Box => ({ ...b, role: 'context' }))
      return void fields.push({ id, owner, name, unit, value, evidence: context, evidenceGap: missing, gapFill, readings: [{ method: 'derived', version: '1', raw: raw || gapFill, value }], failedChecks: [gapFill], issue: 'assumption', blocking: true, status: 'needs-review' })
    }
    const boxed = evidence.some((b) => b.role === 'value')
    const doubt = doubts.length > 0 || value === null
    fields.push({
      id, owner, name, unit, value, evidence, ...(boxed && value !== null ? {} : { evidenceGap: missing }), readings: raw ? [{ method, version: '1', raw, value }] : [], failedChecks: [...new Set(doubts)],
      ...(doubt ? { issue: value === null ? issue : 'ambiguous-association' } : {}), blocking: true, status: doubt || !boxed ? 'needs-review' : 'extracted',
    })
  }

  for (const s of read.spans) {
    if (!types.some((t) => t.id === s.type)) types.push({ id: s.type, kind: 'beam', common: EVERY_BEAM })
    members.push({ id: s.id, kind: 'beam', typeId: s.type, place: s.place, inScope: true, evidence: [s.plan, s.title] })
    add(s.id, 'clearSpan', 'mm', s.clear.value, s.clear.raw, s.clear.boxes, [...s.clear.doubts, ...(s.clear.others.length ? [`Other printed chains give ${s.clear.others.join(', ')}`] : [])], 'No printed dimensions run from face to face', s.clear.others.length ? 'conflicting-readings' : 'support-geometry', 'text', s.clear.gapFill)
    if (s.clear.others.length) Object.assign(fields.at(-1)!, { issue: 'conflicting-readings', readings: [...fields.at(-1)!.readings, ...s.clear.others.map((value) => ({ method: 'text', version: '1', raw: 'Another printed chain between the same faces', value }))] })
    for (const name of ['width', 'depth'] as const) { const v = s[name]; add(s.type, name, 'mm', v?.value ?? null, v?.raw ?? '', v ? [v.box] : [s.title], v?.doubts ?? [], 'No section with this size was found') }
    for (const end of ['left', 'right'] as const) {
      const at = s[end]
      if (at.kind === 'free') continue
      if (at.along) add(s.id, `${end}SupportWidth`, 'mm', at.along.value, at.along.raw, at.along.boxes, at.along.doubts, at.kind === 'unknown' ? at.note ?? 'The support is not identified' : 'Not printed for this support', 'support-geometry', 'text', at.along.gapFill)
      else if (at.kind === 'unknown') add(s.id, `${end}SupportWidth`, 'mm', null, '', [{ ...s.plan, role: 'context' }], [], at.note ?? 'The support is not identified', 'support-geometry')
      const to = at.kind === 'unknown' ? null : at.id
      links.push({ id: `${s.id}:${end}`, kind: `${end}-support`, from: s.id, to, evidence: [s.plan], status: to === null ? 'needs-review' : 'extracted' })
    }
    const next = s.run[s.index + 1]
    if (next) links.push({ id: `${s.id}:next`, kind: 'continues-into', from: s.id, to: next, evidence: [s.title], status: 'extracted' })
  }

  /** Two places with one mark share their bar notes, so those fields sit on the type and are asked once. */
  const namer = (s: BeamSpan, id: string, role: string) => {
    const several = places(s.type) > 1
    return { owner: several ? s.type : id, name: (n: string) => (several ? camel(role) + capital(n) : n) }
  }
  const renamed = (rule: BarRule, own: string[], name: (n: string) => string): BarRule => {
    const r = <T extends { input: string }>(p: T): T => (own.includes(p.input) ? { ...p, input: name(p.input) } : p)
    const count = rule.count.by === 'number' ? { ...rule.count, input: name(rule.count.input) } : { ...rule.count, zones: rule.count.zones.map((z) => ({ length: z.length.map(r), spacing: name(z.spacing) })) }
    return { ...rule, diameter: name(rule.diameter), count, cut: rule.cut.map(r), ...(rule.sides ? { sides: rule.sides.map((side) => side.map(r)) } : {}) }
  }

  const roles = new Set<string>()
  const unique = (member: string, role: string) => { let r = role; for (let n = 2; roles.has(`${member}/${r}`); n++) r = `${role}, set ${n}`; roles.add(`${member}/${r}`); return r }

  for (const bar of read.bars) {
    const s = byId.get(bar.owner)!
    const run = s.run.map((id) => byId.get(id)!)
    const over = bar.from.support === bar.to.support ? bar.from.support : null
    const side = bar.kind === 'through' ? 'through bars' : bar.face === 'bottom' ? 'extra bars in the span' : over === s.index ? 'extra bars over the left support' : over === s.index + 1 ? 'extra bars over the right support'
      : `extra bars across ${run.map((r) => r.id).slice(Math.max(0, bar.from.support - 1), bar.to.support + 1).join(', ')}`
    const sets = bar.sets.length ? bar.sets : [{ count: null, diameter: null, raw: '', box: { ...s.title, role: 'context' as const }, doubts: ['A bar is drawn here, but no note was matched to it'] }]
    for (const set of sets) {
      const role = unique(s.id, `${capital(bar.face)} ${side}`)
      const id = `${s.id}/${role.toLowerCase()}`
      const { owner, name } = namer(s, id, role)
      const cuts = { from: name('startCutoff'), to: name('endCutoff') }
      const parts = barLength(run, s.id, bar.from, bar.to, cuts)
      const evidence = [...(set.raw ? [set.box] : []), ...[bar.from, bar.to].flatMap((e) => ('mm' in e && e.box ? [e.box] : []))]
      groups.push({ id, owner: s.id, role, evidence: evidence.length ? evidence : [s.title] })
      const group = groups.at(-1)!
      // A doubt about the number of bars is asked at the number only; the size next to it was read separately.
      const doubts = [...set.doubts, ...bar.doubts]
      add(owner, name('diameter'), 'mm', set.diameter, set.raw, [set.box], set.diameter === null ? doubts : [], 'No bar note was matched to this bar')
      add(owner, name('count'), 'nos', set.count, set.raw, [set.box], doubts, 'The number of bars is not readable', 'unreadable')
      for (const [end, field] of [[bar.from, cuts.from], [bar.to, cuts.to]] as const) if ('mm' in end) add(owner, field, 'mm', end.mm, end.raw ?? '', [end.box ?? { ...s.title, role: 'context' }], [], 'No printed distance was matched to this bar end', 'missing', 'vector', end.gapFill)
      const anchored = parts.some((p) => p.input === 'anchorage')
      if (set.diameter !== null && anchored) sizes.main.add(set.diameter)
      const rule: BarRule = {
        diameter: name('diameter'), count: { by: 'number', input: name('count') },
        cut: parts,
        ruleIds: [...(bar.kind === 'through' ? ['RUL-20'] : ['RUL-21']), ...(anchored ? ['RUL-22'] : [])],
        assumptions: [
          ...(bar.kind === 'through' && run.length > 1 ? ['The bar runs on through the spans; each span carries the length up to the middle of a shared support'] : []),
          ...(bar.kind === 'through' ? ['Laps in long bars are not drawn on the beam sheets and are not included'] : ['Cut-off distances run from the centre of the support']),
          ...(anchored ? ['The length beyond the support face is a full anchorage, bend included, with no deduction for the bend'] : []),
        ],
      }
      group.rule = set.diameter === null ? byDiameter(rule, { anchorage: use.anchorage.choices[0].times }) : bySize(rule, set.diameter)
    }
  }

  for (const s of read.spans) {
    const id = `${s.id}/stirrups`
    const t = s.stirrup
    const group: Group = { id, owner: s.id, role: 'Stirrups', evidence: t ? [t.box] : [s.title] }
    groups.push(group)
    // Inner legs use the same size and zones as the outer stirrup, so these values sit on the member, where both groups find them.
    const legs = t && typeof t.legs === 'number' && t.legs > 2 ? t.legs : null
    const { owner, name } = legs && places(s.type) === 1 ? { owner: s.id, name: (n: string) => `stirrups${capital(n)}` } : namer(s, id, 'Stirrups')
    const z = t && stirrupZones(t.zones, use.endZoneCounts)
    const context: Box = { ...s.title, role: 'context' }
    // Without a readable note the question is still asked, with one spacing over the span as the simplest rule.
    const zones = z?.zones ?? [{ length: [part('clearSpan')], spacing: 'midSpacing' }]
    const doubts = t ? [...t.doubts, ...(z?.doubts ?? [])] : []
    const about = (size: boolean) => doubts.filter((x) => /bar size/.test(x) === size)
    add(owner, name('diameter'), 'mm', t?.diameter ?? null, t?.raw ?? '', [t?.box ?? context], about(true), t && !t.gapFill?.zones ? 'The bar size in the stirrup note is not readable' : 'No stirrup note was found for this span', t && !t.gapFill?.zones ? 'unreadable' : 'missing', 'vector', t?.gapFill?.diameter)
    for (const [n, value] of Object.entries(z?.values ?? { midSpacing: null })) add(owner, name(n), 'mm', value, t?.raw ?? '', [t?.box ?? context], about(false), t && !t.gapFill?.zones ? 'The zones in the stirrup note are not readable' : 'No stirrup note was found for this span', t && !t.gapFill?.zones ? 'unreadable' : 'missing', 'vector', t?.gapFill?.zones)
    const base = closedTies(zones, { hooks: 'along-bar', coverTo: use.coverTo })
    const rule = { ...base, assumptions: [...base.assumptions, 'The first and last stirrup stand at the support faces', ...(zones.length > 1 ? [use.endZoneCounts === 'ties' ? 'The number at each end counts stirrups, so the first zone has one space fewer' : 'The number at each end counts spaces'] : [])] }
    // `diameter` also sets the outside size, so it is renamed together with the zone inputs.
    const d = t?.diameter ?? null
    if (d !== null) sizes.tie.add(d)
    const r = renamed(rule, ['diameter', ...Object.keys(z?.values ?? { midSpacing: null })], name)
    group.rule = d === null ? byDiameter(r, { bendRadius: use.bendRadius.choices[0].times, hookTail: use.hookTail.choices[0].times }) : bySize(r, d)
    if (t && legs === 3 && d !== null) {
      // The note gives three legs. The closed stirrup has two, so one more leg stands over the depth.
      add(owner, name('innerLegs'), 'nos', legs - 2, t.raw, [t.box], ['Worked out from the number of legs in the note: the closed stirrup gives two of them'], 'The number of legs is not readable', 'ambiguous-association', 'derived')
      const link = crossLinks('depth', zones, 'innerLegs', [135, 135], use.coverTo)
      const inner = renamed(link, ['diameter', ...Object.keys(z?.values ?? {})], name)
      groups.push({ id: `${s.id}/inner stirrup legs`, owner: s.id, role: 'Inner stirrup legs (3 legs in all)', evidence: [t.box],
        rule: { ...bySize(inner, d), perPosition: name('innerLegs'), ruleIds: ['RUL-24'], estimate: 'The third leg is taken as one straight link with a hook at each end. The note gives the number of legs, not their shape' } })
    } else if (t && t.legs !== 2) groups.push({ id: `${s.id}/inner stirrup legs`, owner: s.id, role: `Inner stirrup legs (${t.legs === 'not readable' ? 'number not readable' : `${t.legs} legs in all`})`, evidence: [t.box] })
  }

  // The width of an unknown support matters only to bars that are measured from its centre. Otherwise it is not asked.
  const needed = new Set(groups.flatMap((g) => (g.rule?.cut ?? []).filter((p) => /SupportWidth$/.test(p.input)).map((p) => `${p.of ?? g.owner}.${p.input}`)))
  for (let i = fields.length - 1; i >= 0; i--) if (/\.(left|right)SupportWidth$/.test(fields[i].id) && !needed.has(fields[i].id)) fields.splice(i, 1)

  for (const d of sizes.main) fields.push(multiple(EVERY_BEAM, 'anchorage', d, use.anchorage))
  for (const d of sizes.tie) fields.push(multiple(EVERY_BEAM, 'bendRadius', d, use.bendRadius), multiple(EVERY_BEAM, 'hookTail', d, use.hookTail))
  return { types, members, groups, fields, links }
}

/** Adds beams to a project of footings and columns. Nothing already in the project is changed. */
export function withBeams(project: Project, beams: ReturnType<typeof buildBeams>): Project {
  const both = <K extends 'types' | 'members' | 'groups' | 'fields' | 'links'>(k: K) => [...project[k], ...beams[k]] as Project[K]
  return { ...project, types: both('types'), members: both('members'), groups: both('groups'), fields: both('fields'), links: both('links') }
}
