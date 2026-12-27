// Turns machine-read schedule rows into bar groups with number fields. It holds conventions and names, never project values.
// Nothing here verifies anything: every value keeps its reading, evidence and doubts, and a missing detail stays missing.
import { closedTies, countedBars, crossLinks, footingBars, part, roundTies, type CoverTo, type Zone } from '../engine/recipes.ts'
import { mapNotation, mapRoundSize, mapSize, parseNotation } from './notation.ts'
import type { BarRule, Box, Field, Group, IssueKind, Part, Project, Value } from './project.ts'

export const EVERY_FOOTING = 'type:every footing'
export const EVERY_COLUMN = 'type:every column'

/** A length written or assumed as a multiple of the bar diameter. The first is used; the others are shown as alternatives. */
export type Multiple = { choices: { times: number; atLeastMm?: number; source: string }[]; issue: IssueKind; evidence: Box[]; note: string }
export type Conventions = {
  footingEnds: 'straight' | 'right-angle'
  columnCoverTo: CoverTo
  /** What the number in 5@100 counts at each end of a column: ties, or spaces between ties. */
  endZoneCounts: 'ties' | 'spaces'
  bendRadius: Multiple
  hookTail: Multiple
  columnLap: Multiple
}

/**
 * How the main bars and inner ties sit in a drawn column section. `long` and `short` are the bars on each face, corners
 * included; the longer side of the column carries `long`.
 * rings: one ring round the inner bars of the long face, one round the middle bars of the short face, one link.
 * end-rings: one ring round the two bars at each end of the long face, one link through the middle.
 * links: one link each way through the middle bars.
 */
export type Section = { long: number; short: number; inner: 'rings' | 'end-rings' | 'links'; evidence: Box[] }
/**
 * A round column whose drawn section shows straight links between opposite main bars, each through the centre.
 * `estimate` is set when the schedule note asks for something else, so that the quantity is never shown as settled.
 */
export type RoundSection = { inner: 'opposite-links'; links: number; estimate?: string; evidence: Box[] }

/**
 * Outside length of a ring round part of a face: `gaps` of the equal spaces between bars, plus one main bar and two ties.
 * The bars are equally spaced between the corners, so the length is a sum of named inputs and follows every correction.
 */
export function ringSide(side: string, gaps: number, spaces: number): Part[] {
  const f = gaps / spaces
  return [part(side, f), part('cover', -2 * f), part('diameter', 2 - 2 * f), part('mainDiameter', 1 - f)].filter((p) => p.times !== 0)
}
const times = (n: number, parts: Part[]) => parts.map((p) => ({ ...p, times: p.times * n }))

/** The ties inside the outer one. Bars per position is a shared input, so the reading of the section is confirmed once. */
export function innerTies(section: Section, sides: { long: string; short: string }, zones: Zone[]): { role: string; rule: BarRule }[] {
  const { long, short, inner } = section
  const note = ['The shape is read from the drawn section, not from a dimension', 'Main bars are equally spaced on each face', 'Each inner tie is placed at every outer tie']
  const across = (side: string) => [part(side), part('cover', -2)]
  const ring = (a: Part[], b: Part[]): BarRule => {
    const base = closedTies(zones, { hooks: 'along-bar', perPosition: 'innerTies' })
    const bends = base.cut.filter((p) => p.input === 'hookTail' || p.input === 'bendRadius' || p.input === 'diameter')
    return { ...base, ruleIds: [...(base.ruleIds ?? []), 'RUL-19'], cut: [...times(2, a), ...times(2, b), ...bends], sides: [a, b], assumptions: [...base.assumptions.slice(1), ...note] }
  }
  const link = (side: string): BarRule => { const base = crossLinks(side as 'width' | 'depth', zones, 'innerTies', [135, 135]); return { ...base, assumptions: [...base.assumptions, ...note.slice(0, 1), note[2]] } }
  if (inner === 'links') return [{ role: 'Link across the short side', rule: link(sides.short) }, { role: 'Link across the long side', rule: link(sides.long) }]
  if (inner === 'end-rings') return [
    ...['left', 'right'].map((end) => ({ role: `Inner tie at the ${end} end of the long face`, rule: ring(ringSide(sides.long, 1, long - 1), across(sides.short)) })),
    { role: 'Link across the short side', rule: link(sides.short) },
  ]
  return [
    { role: 'Inner tie round the long-face bars', rule: ring(ringSide(sides.long, long - 3, long - 1), across(sides.short)) },
    { role: 'Inner tie round the short-face bars', rule: ring(ringSide(sides.short, short - 3, short - 1), across(sides.long)) },
    { role: 'Link across the short side', rule: link(sides.short) },
  ]
}

/** Uses one name for a value that depends on the bar size, such as lap16, so that it is asked once for every member. */
export function bySize(rule: BarRule, diameterMm: number): BarRule {
  const rename = <T extends { input: string }>(p: T): T => (['bendRadius', 'hookTail', 'lap', 'anchorage'].includes(p.input) ? { ...p, input: `${p.input}${diameterMm}` } : p)
  return { ...rule, cut: rule.cut.map(rename) }
}

/** Reads the bar size from the type's tie diameter, so that one correction reaches every tie of the column. */
const tied = (rule: BarRule): BarRule => {
  const own = <T extends { input: string }>(p: T): T => (p.input === 'diameter' ? { ...p, input: 'tieDiameter' } : p)
  return { ...rule, diameter: 'tieDiameter', cut: rule.cut.map(own), ...(rule.sides ? { sides: rule.sides.map((side) => side.map(own)) } : {}) }
}

/** The ties inside the outer one as bar groups of a column type. Used when the schedule is read and when a reviewer settles a section. */
export function innerTieGroups(typeId: string, section: Section, size: [number, number], zones: Zone[], tieMm: number, evidence: Box[]): Group[] {
  const sides = size[0] >= size[1] ? { long: 'width', short: 'depth' } : { long: 'depth', short: 'width' }
  return innerTies(section, sides, zones).map(({ role, rule }) => ({ id: `${typeId}/${role.toLowerCase()}`, owner: typeId, role, evidence: [...evidence, ...section.evidence], rule: bySize(tied(rule), tieMm) }))
}

/** The links inside a round column as bar groups. Each link is its own group, so that one can be left out alone. */
export function roundLinkGroups(typeId: string, section: RoundSection, zones: Zone[], tieMm: number, evidence: Box[]): Group[] {
  return Array.from({ length: section.links }, (_, i) => {
    // One of each at every tie. Its place is its own question, so the shared answer about inner ties of other columns does not reach it.
    const { perPosition: _shared, ...base } = crossLinks('sectionDiameter', zones, 'innerTies', [135, 135])
    const rule: BarRule = { ...base, ruleIds: [...(base.ruleIds ?? []), 'RUL-25'], assumptions: [...base.assumptions, 'The link joins two opposite main bars through the centre, as in the drawn section', 'Each link is placed at every outer tie'], ...(section.estimate ? { estimate: section.estimate } : {}) }
    return { id: `${typeId}/straight link ${i + 1} across the circle`, owner: typeId, role: `Straight link ${i + 1} across the circle`, evidence: [...evidence, ...section.evidence], rule: bySize(tied(rule), tieMm) }
  })
}

const unknown = (owner: string, name: string, source: Field | undefined, reason: string): Field => ({
  id: `${owner}.${name}`, owner, name, unit: 'mm', value: null, evidence: source?.evidence ?? [], evidenceGap: reason,
  readings: source?.readings.map((r) => ({ ...r, value: null })) ?? [], failedChecks: [], issue: 'missing', blocking: true, status: 'needs-review',
})

export function multiple(owner: string, name: string, diameterMm: number, m: Multiple): Field {
  const values = m.choices.map((c) => Math.max(c.times * diameterMm, c.atLeastMm ?? 0))
  return {
    id: `${owner}.${name}${diameterMm}`, owner, name: `${name}${diameterMm}`, unit: 'mm', value: values[0], evidence: m.evidence, evidenceGap: m.note,
    readings: m.choices.map((c, i) => ({ method: 'derived', version: '1', raw: `${c.times} × ${diameterMm} mm. ${c.source}`, value: values[i] })),
    failedChecks: [m.note], issue: m.issue, blocking: true, status: 'needs-review',
  }
}

/** For example 8@150: one spacing over the whole height. */
const EVEN = /^(\d+)@(\d+)(?:C\/C)?$/
/** For example 8 5@100+@150+5@100: bar size, ties at each end with their spacing, and the spacing between. */
const ZONED = /^(\d+)\s+(\d+)@(\d+)\+@(\d+)\+(\d+)@(\d+)(?:C\/C)?$/

/** Schedule marks with no place on the plan, and plan labels with no schedule row. Both must be explained, never dropped. */
export function reconcileMembers({ types, members }: Pick<Project, 'types' | 'members'>): { withoutPlace: string[]; withoutSchedule: string[] } {
  const marks = new Set(types.map((t) => t.id))
  const placed = new Set(members.map((m) => m.typeId))
  return { withoutPlace: [...marks].filter((id) => !placed.has(id)), withoutSchedule: members.filter((m) => !marks.has(m.typeId)).map((m) => m.id) }
}

export function buildFromSchedules(read: Pick<Project, 'name' | 'sources' | 'types' | 'members' | 'fields'>, shared: Field[], use: Conventions, sections: Record<string, Section | RoundSection> = {}): Project {
  const { withoutSchedule } = reconcileMembers(read)
  if (withoutSchedule.length) throw new Error(`No schedule row for ${withoutSchedule.join(', ')}`)
  const groups: Group[] = []
  const fields: Field[] = shared.map((f) => ({ ...f }))
  const sizes = { footing: new Set<number>(), tie: new Set<number>(), main: new Set<number>() }
  const usedTypes = new Set(read.members.map((m) => m.typeId))
  const types = read.types.filter((t) => usedTypes.has(t.id) && (t.kind === 'footing' || t.kind === 'column'))
  const of = (owner: string, name: string) => read.fields.find((f) => f.owner === owner && f.name === name)

  const addSize = (owner: string, names: [string, string]) => {
    const source = of(owner, 'size')
    const mapped = source && mapSize(source, owner, names)
    if (mapped?.ok) fields.push(...mapped.fields)
    else fields.push(...names.map((n) => unknown(owner, n, source, mapped?.reason ?? 'no size in the schedule')))
  }

  for (const t of types.filter((x) => x.kind === 'footing')) {
    addSize(t.id, ['width', 'length'])
    const depth = of(t.id, 'depth')
    if (depth) fields.push({ ...depth, blocking: false })
    for (const [name, along] of [['steelParallelB', 'width'], ['steelParallelL', 'length']] as const) {
      const source = of(t.id, name)
      const id = `${t.id}/along ${along}`
      const mapped = source && mapNotation(source, [{ owner: id, diameter: 'diameter', spacing: ['spacing'] }])
      const group: Group = { id, owner: t.id, role: `Bars along the ${along}`, evidence: source?.evidence ?? [] }
      if (mapped?.ok) {
        const d = mapped.fields.find((f) => f.name === 'diameter')!.value as number
        sizes.footing.add(d)
        fields.push(...mapped.fields)
        group.rule = bySize(footingBars(along, use.footingEnds), d)
      } else if (source) fields.push(source)
      groups.push(group)
    }
  }

  for (const t of types.filter((x) => x.kind === 'column')) {
    const sized = of(t.id, 'size')
    const round = sized ? mapRoundSize(sized, t.id) : null
    if (round) fields.push(round)
    else addSize(t.id, ['width', 'depth'])
    const bars = of(t.id, 'bars')
    const parsed = typeof bars?.value === 'string' ? parseNotation(bars.value) : null
    if (bars && parsed?.ok) {
      const ids = parsed.bars.map((b) => `${t.id}/main ${b.diameterMm}`)
      const mapped = mapNotation(bars, ids.map((owner) => ({ owner, diameter: 'diameter', count: 'count' })))
      if (mapped.ok && new Set(ids).size === ids.length) {
        fields.push(...mapped.fields)
        parsed.bars.forEach((b, i) => {
          sizes.main.add(b.diameterMm)
          groups.push({ id: ids[i], owner: t.id, role: `Main bars, ${b.diameterMm} mm`, evidence: bars.evidence, rule: bySize(countedBars([part('height'), part('lap')], ['One lap for each bar in the storey', 'Starter bars below the plinth are not included']), b.diameterMm) })
        })
      } else groups.push({ id: `${t.id}/main`, owner: t.id, role: 'Main bars', evidence: bars.evidence })
    } else groups.push({ id: `${t.id}/main`, owner: t.id, role: 'Main bars', evidence: bars?.evidence ?? [] })

    const rings = of(t.id, 'rings')
    const m = typeof rings?.value === 'string' ? ZONED.exec(rings.value.trim()) : null
    const even = typeof rings?.value === 'string' ? EVEN.exec(rings.value.trim()) : null
    const tie: Group = { id: `${t.id}/outer tie`, owner: t.id, role: 'Outer tie', evidence: rings?.evidence ?? [] }
    // Tie size and spacing sit on the column type, because the outer and the inner ties share them.
    const from = (name: string, value: Value): Field => ({ ...rings!, id: `${t.id}.${name}`, owner: t.id, name, unit: 'mm', value, readings: rings!.readings.map((r) => ({ ...r, value })) })
    let zones: Zone[] | null = null
    let tieMm = 0
    if (rings && m && m[2] === m[5] && m[3] === m[6]) {
      tieMm = Number(m[1])
      fields.push(from('endZone', (Number(m[2]) - (use.endZoneCounts === 'ties' ? 1 : 0)) * Number(m[3])), from('endSpacing', Number(m[3])), from('midSpacing', Number(m[4])))
      const end = { length: [part('endZone')], spacing: 'endSpacing' }
      zones = [end, { length: [part('height'), part('endZone', -2)], spacing: 'midSpacing' }, end]
    } else if (rings && even) {
      tieMm = Number(even[1])
      fields.push(from('midSpacing', Number(even[2])))
      zones = [{ length: [part('height')], spacing: 'midSpacing' }]
    } else if (rings) fields.push(rings)
    if (zones) {
      sizes.tie.add(tieMm)
      fields.push(from('tieDiameter', tieMm))
      const rule = round ? roundTies(zones, { coverTo: use.columnCoverTo }) : closedTies(zones, { hooks: 'along-bar', coverTo: use.columnCoverTo })
      const over = ['Ties run over the full storey height, through the beam depth', ...(zones.length > 1 ? [use.endZoneCounts === 'ties' ? 'The number at each end counts ties, so end zone = (number − 1) × spacing' : 'The number at each end counts spaces, so end zone = number × spacing'] : [])]
      if (round && !of(t.id, 'ringSets')?.value) over.push('The schedule writes no inner sets or links for this round column')
      tie.rule = bySize(tied({ ...rule, assumptions: [...rule.assumptions, ...over] }), tieMm)
    }
    groups.push(tie)

    const sets = of(t.id, 'ringSets')
    const section = sections[t.id]
    // Without a settled section the ties inside the outer one have no rule. Ask, so that the gap is a question and not only a blocker.
    // A round column with one ring note and no "sets + links" note has only its round ties.
    const single = round !== null && !sets?.value
    const against = section?.inner === 'opposite-links' ? section.estimate : undefined
    if (sets && !single) fields.push(against ? { ...sets, status: 'needs-review', issue: 'conflicting-readings', failedChecks: [...sets.failedChecks, against] } : section ? sets : { ...sets, status: 'needs-review', issue: 'ambiguous-association', failedChecks: [...sets.failedChecks, 'The drawn section has not been matched to this note, so the inner ties and links are not calculated'] })
    const size = ['width', 'depth'].map((n) => fields.find((f) => f.owner === t.id && f.name === n)?.value)
    if (section?.inner === 'opposite-links') {
      if (!round) throw new Error(`${t.id} is not round, so its links cannot run across a circle`)
      if (zones) groups.push(...roundLinkGroups(t.id, section, zones, tieMm, sets?.evidence ?? []))
    } else if (section && zones && parsed?.ok && typeof size[0] === 'number' && typeof size[1] === 'number') {
      const largest = Math.max(...parsed.bars.map((b) => b.diameterMm))
      const read = fields.find((f) => f.owner === `${t.id}/main ${largest}` && f.name === 'diameter')
      if (read) fields.push({ ...read, id: `${t.id}.mainDiameter`, owner: t.id, name: 'mainDiameter' })
      groups.push(...innerTieGroups(t.id, section, [size[0], size[1]], zones, tieMm, sets?.evidence ?? []))
    } else if (!single) {
      const s = typeof sets?.value === 'string' ? /^(\d+)\+(\d+)$/.exec(sets.value) : null
      if (!s || Number(s[1]) > 1) groups.push({ id: `${t.id}/inner ties`, owner: t.id, role: 'Inner ties', evidence: sets?.evidence ?? [] })
      if (!s || Number(s[2]) > 0) groups.push({ id: `${t.id}/links`, owner: t.id, role: 'Cross links', evidence: sets?.evidence ?? [] })
    }
  }

  if (use.footingEnds === 'right-angle') for (const d of sizes.footing) fields.push(multiple(EVERY_FOOTING, 'bendRadius', d, use.bendRadius))
  for (const d of sizes.tie) fields.push(multiple(EVERY_COLUMN, 'bendRadius', d, use.bendRadius), multiple(EVERY_COLUMN, 'hookTail', d, use.hookTail))
  for (const d of sizes.main) fields.push(multiple(EVERY_COLUMN, 'lap', d, use.columnLap))
  const common = { footing: EVERY_FOOTING, column: EVERY_COLUMN }
  const kinds = [...new Set(types.map((t) => t.kind))] as ('footing' | 'column')[]
  return {
    version: 1, name: read.name, synthetic: false, sources: read.sources,
    types: [...types.map((t) => ({ ...t, common: common[t.kind as 'footing' | 'column'] })), ...kinds.map((kind) => ({ id: common[kind], kind }))],
    members: read.members.filter((m) => types.some((t) => t.id === m.typeId)), groups,
    fields: fields.filter((f) => kinds.some((k) => common[k] === f.owner) || types.some((t) => t.id === f.owner) || groups.some((g) => g.id === f.owner)), links: [],
  }
}
