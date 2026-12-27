// The conventions a reviewer may want to question, as scenarios. Generic: it changes rules and inputs, and knows no project values.
import type { Field, Group, Part, Project } from '../model/project.ts'
import { calculate } from '../engine/calculate.ts'
import { COVER_NOTE, type CoverTo } from '../engine/recipes.ts'
import { bySize, ringSide } from '../model/schedules.ts'
import { changeFields, changeGroups, type Scenario } from './scenarios.ts'

const withCut = (test: (g: Group) => boolean, change: (cut: Part[]) => Part[]) => changeGroups((g) => !!g.rule && test(g), (g) => ({ ...g, rule: { ...g.rule!, cut: change(g.rule!.cut) } }))
const isBend = (p: Part) => p.input === 'diameter' || p.input.startsWith('bendRadius')
const isLeg = (p: Part) => p.input === 'endLeg'
const turnedUp = (g: Group) => !!g.rule?.cut.some(isLeg)
const isTie = (g: Group) => /\b(tie|link)/i.test(g.role) && !!g.rule?.cut.some((p) => p.input === 'tieDiameter')
const isInner = (g: Group) => /^(inner tie|link)/i.test(g.role)
const LONG_RING = 'Inner tie round the long-face bars'
const SHORT_RING = 'Inner tie round the short-face bars'
/** Another reading of the same drawn legs: one ring round the two bars at each end of the long face, besides the outer tie and the link. */
const sideRings = (p: Project): Project => ({
  ...p,
  groups: p.groups.flatMap((g): Group[] => {
    if (!g.rule) return [g]
    if (g.role === LONG_RING) return ['left', 'right'].map((side) => {
      // Two rings each cover one space of the long face. One ring covers all but two spaces.
      const face = g.rule!.sides![0]
      const long = face.find((x) => x.input === 'width' || x.input === 'depth')!
      const spaces = 2 / (1 - long.times)
      const swapped = ringSide(long.input, 1, spaces).map((x) => (x.input === 'diameter' ? { ...x, input: 'tieDiameter' } : x))
      const cut = [...g.rule!.cut.slice(face.length), ...swapped.map((x) => ({ ...x, times: x.times * 2 }))]
      return { ...g, id: `${g.id} ${side}`, rule: { ...g.rule!, cut, sides: [swapped, g.rule!.sides![1]] } }
    })
    if (g.role === SHORT_RING) return []
    return [g]
  }),
})
const coversTo = (g: Group, to: CoverTo) => g.role === 'Stirrups' && !!g.rule?.cut.some((p) => p.input === 'cover') && g.rule.assumptions.includes(COVER_NOTE[to])
const END_ZONE = /^endZone$|EndZone$/
const CUT = /cutoff$/i
const isCutOff = (g: Group) => !!g.rule?.cut.some((p) => CUT.test(p.input))
/**
 * Extra beam bars, with the printed distances taken from the support face instead of its centre. A bar over a support then
 * gets longer by half a support for each printed end, and a bar inside the span shorter.
 */
const fromFace = (p: Project): Project => {
  const link = (member: string, end: 'left' | 'right') => p.links.find((l) => l.from === member && l.kind === `${end}-support`)?.to
  return { ...p, groups: p.groups.map((g) => {
    if (!isCutOff(g)) return g
    const over = /over the (left|right) support/.exec(g.role)?.[1] as 'left' | 'right' | undefined
    if (!over) return /in the span/.test(g.role) ? { ...g, rule: { ...g.rule!, cut: g.rule!.cut.filter((x) => !(x.of && (x.input === 'width' || x.input === 'depth'))) } } : g
    const support = link(g.owner, over)
    if (!support) return g
    const column = p.members.find((m) => m.id === support)?.kind === 'column'
    // A bar anchored in an end support already names the side of the support along the beam.
    const own = g.rule!.cut.find((x) => x.of === support)
    if (own) return { ...g, rule: { ...g.rule!, cut: g.rule!.cut.filter((x) => x !== own) } }
    const used = p.groups.flatMap((x) => x.rule?.cut ?? []).find((x) => x.of === support)
    const input = used?.input ?? (column ? null : 'width')
    return input ? { ...g, rule: { ...g.rule!, cut: [...g.rule!.cut, { input, times: 1, of: support }] } } : g
  }) }
}
const STOCK_MM = 12_000
/**
 * Beam sheets do not draw laps in long bars. This adds one anchorage length for every stock bar needed after the first.
 * An illustration of the size of the gap, not a lapping schedule.
 */
const longLaps = (p: Project): Project => {
  const next = new Map(p.links.filter((l) => l.kind === 'continues-into' && l.to).map((l) => [l.from, l.to!]))
  const inner = new Set(next.values())
  const lengths = new Map(calculate(p).members.flatMap((m) => m.groups.map((g) => [g.groupId, g] as const)))
  const laps = new Map<string, number>()
  for (const m of p.members) if (m.kind === 'beam' && !inner.has(m.id)) {
    const bars = new Map<string, { first: string; mm: number }>()
    for (let id: string | undefined = m.id; id; id = next.get(id)) for (const g of p.groups) {
      const line = lengths.get(g.id)
      if (g.owner !== id || !/through bars/.test(g.role) || !line || line.cutLengthMm === null || line.diameterMm === null) continue
      const key = `${g.role}/${line.diameterMm}`
      const known = bars.get(key)
      if (known) known.mm += line.cutLengthMm
      else bars.set(key, { first: g.id, mm: line.cutLengthMm })
    }
    for (const b of bars.values()) if (b.mm > STOCK_MM) laps.set(b.first, Math.ceil(b.mm / STOCK_MM) - 1)
  }
  const sized = (d: number) => p.fields.some((f) => f.name === `anchorage${d}`)
  return changeGroups((g) => laps.has(g.id) && sized(lengths.get(g.id)!.diameterMm!), (g) => {
    const lap = bySize({ ...g.rule!, cut: [{ input: 'anchorage', times: laps.get(g.id)! }] }, lengths.get(g.id)!.diameterMm!)
    return { ...g, rule: { ...g.rule!, cut: [...g.rule!.cut, ...lap.cut] } }
  })(p)
}
/** Uses another recorded reading of a value, where there is one. */
const reading = (name: string, i: number) => changeFields((f) => f.name.startsWith(name) && typeof f.readings[i]?.value === 'number', (f) => f.readings[i].value as number)
const second = (name: string) => reading(name, 1)

export function conventionScenarios(project: Project): Scenario[] {
  const has = (test: (f: Field) => boolean) => project.fields.some(test)
  const kind = (k: string) => project.members.some((m) => m.kind === k)
  const coverOf = (k: string) => (f: Field) => f.name === 'cover' && project.types.some((t) => t.id === f.owner && t.kind === k)
  const list: (Scenario | false)[] = [
    ...(project.groups.some(turnedUp) ? [
      { name: 'Footing bars straight, no turned-up ends', change: withCut(turnedUp, (cut) => cut.filter((p) => !isLeg(p) && !isBend(p))) },
      { name: 'Footing bars turned up at one end only', change: withCut(turnedUp, (cut) => cut.map((p) => (isLeg(p) || isBend(p) ? { ...p, times: p.times / 2 } : p))) },
      { name: 'Footing end leg added in full, no bend deduction', change: withCut(turnedUp, (cut) => cut.filter((p) => !isBend(p))) },
    ] : []),
    ...(kind('footing') ? [25, -10].map((mm) => ({ name: `Footing cover ${mm > 0 ? 'larger' : 'smaller'} by ${Math.abs(mm)} mm (illustration)`, change: changeFields(coverOf('footing'), (f) => (f.value as number) + mm) })) : []),
    has((f) => f.name.startsWith('bendRadius')) && { name: 'Second choice of bend radius', change: second('bendRadius') },
    has((f) => f.name.startsWith('lap')) && { name: 'Second choice of column lap', change: second('lap') },
    has((f) => f.name.startsWith('lap') && f.readings[2]?.method === 'derived') && { name: 'Third choice of column lap', change: reading('lap', 2) },
    has((f) => f.name.startsWith('lap')) && { name: 'Column bars without any lap', change: changeGroups((g) => !!g.rule?.cut.some((p) => p.input.startsWith('lap')), (g) => ({ ...g, rule: { ...g.rule!, cut: g.rule!.cut.filter((p) => !p.input.startsWith('lap')) } })) },
    has((f) => f.name.startsWith('hookTail')) && { name: 'Second choice of tie and stirrup hook length', change: second('hookTail') },
    has((f) => END_ZONE.test(f.name)) && { name: 'The number at each column or beam end counts spaces, not ties', change: (p) => ({ ...p, fields: p.fields.map((f) => { const s = END_ZONE.test(f.name) ? p.fields.find((x) => x.owner === f.owner && x.name === f.name.replace(/Zone$/, 'Spacing'))?.value : null; return typeof s === 'number' && typeof f.value === 'number' ? { ...f, value: f.value + s } : f }) }) },
    kind('column') && { name: 'Column cover measured to the main bars', change: withCut(isTie, (cut) => {
      // The tie then lies one tie diameter nearer the face, so cover becomes cover - tie diameter wherever it is used.
      const cover = cut.filter((p) => p.input === 'cover').reduce((n, p) => n + p.times, 0)
      return cover ? [...cut, { input: 'tieDiameter', times: -cover }] : cut
    }) },
    kind('beam') && { name: 'Beam bars anchored by Ld only, without the extra 10 diameters', change: second('anchorage') },
    // The other reading of the cover note: the stirrup lies one bar further in or out on each side, eight diameters all round.
    ...(['tie', 'main-bar'] as const).map((now) => project.groups.some((g) => coversTo(g, now)) && { name: now === 'tie' ? 'Beam cover measured to the main bars' : 'Beam cover measured to the outside of the stirrup', change: changeGroups((g) => coversTo(g, now), (g) => ({ ...g, rule: { ...g.rule!, cut: [...g.rule!.cut, { input: g.rule!.diameter, times: now === 'tie' ? 8 : -8 }] } })) }),
    project.groups.some(isCutOff) && { name: 'Beam cut-off lengths measured from the support face', change: fromFace },
    kind('beam') && { name: 'Laps added in beam bars longer than 12 m (illustration)', change: longLaps },
    project.groups.some((g) => g.rule && isInner(g)) && { name: 'Inner ties and links left out', change: (p) => ({ ...p, groups: p.groups.filter((g) => !(g.rule && isInner(g))) }) },
    project.groups.some((g) => g.role === LONG_RING) && { name: 'Two side rings instead of one ring round the inner bars', change: sideRings },
  ]
  return list.filter((s) => s !== false)
}
