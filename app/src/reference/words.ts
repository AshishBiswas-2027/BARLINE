// Turns text into the subjects this trade uses, so "splice" finds "lap" and "stirrup" finds "tie". Used by the search and by the check of AI answers.
import type { MemberKind } from './notes.ts'

/** Phrases first, longest meaning wins. "round column" is a shape, "round up" is rounding. */
const PHRASES: [RegExp, string][] = [
  [/\b(clear|nominal|concrete) cover\b/g, ' cover '],
  [/\bround (columns?|ties?)\b|\bcircular\b/g, ' circular $1 '],
  [/\bhalf[- ]round\b/g, ' halfround '],
  [/\bright[- ]angled?\b/g, ' rightangle '],
  [/\bc\s*\/\s*c\b|\bcentre[- ]to[- ]centre\b|\bcenter[- ]to[- ]center\b/g, ' spacing '],
  [/\bkg\s*(\/|per)\s*m(et(re|er))?\b|\bunit (weight|mass)\b/g, ' mass permetre '],
  [/\bper (running )?met(re|er)\b/g, ' permetre '],
  [/\bcross[- ](links?|ties?)\b/g, ' crosslink '],
  [/\b(binding|tying|tie) wires?\b/g, ' wire '],
  [/\bbar (sizes?|dia)\b/g, ' bar diameter '],
  [/\bhow many\b|\bnumber of\b/g, ' count '],
  [/\bdevelopment length\b/g, ' development length '],
  [/\bsupport(ing)? steel\b/g, ' chair '],
  [/\bcut[- ]?offs?\b/g, ' cutoff '],
]
const GROUPS: Record<string, string> = {
  cover: 'cover covers', lap: 'lap laps lapped lapping overlap overlaps overlapping splice splices spliced splicing', tie: 'tie ties stirrup stirrups link links ring rings hoop hoops',
  hook: 'hook hooks hooked', bend: 'bend bends bent bending', tail: 'tail tails extension', anchorage: 'anchorage anchor anchored anchorages', chair: 'chair chairs spacer spacers separator separators',
  spacing: 'spacing spacings space spaces spaced pitch', mass: 'mass masses weight weights weigh heavy kg kilogram kilograms density', permetre: 'permetre', count: 'count counts counted number numbers nos',
  rounding: 'round rounds rounded rounding nearest', cutting: 'cut cuts cutting', order: 'order ordering ordered fabrication', length: 'length lengths long', diameter: 'diameter diameters dia', radius: 'radius radii', seismic: 'seismic earthquake ductile',
  measured: 'measured measure measures measurement measuring paid', include: 'include included includes including', bill: 'bill boq', centre: 'centre center middle', unknown: 'unknown missing impossible blank', minimum: 'minimum least min', maximum: 'maximum max',
  bar: 'bar bars', leg: 'leg legs', zone: 'zone zones', boundary: 'boundary', face: 'face faces', end: 'end ends', span: 'span spans', support: 'support supports', member: 'member members', value: 'value values input inputs',
  inner: 'inner inside', table: 'table tables', add: 'extra add adds added allowance allowances', wire: 'wire wires', category: 'category categories section sections', deduction: 'deduction deductions deduct', third: 'third three',
}
const SUBJECT = new Map(Object.entries(GROUPS).flatMap(([name, forms]) => forms.split(' ').map((f) => [f, name] as const)))
/** Words that carry no subject. A question made of these alone matches nothing. */
const EMPTY = new Set(('a an the is are was be been being do does did done of for in on at to from by with without and or if it its this that these those there here our my your we i you me us they what which when where why how who whose '
  + 'can could may might should shall must will would have has had get gets go goes going happens happen come comes mean means meaning say says about any all each every one two both not no only so as than then into up out over per much far use used using '
  + 'please tell show give gives find calculate calculated calculation compute work worked standard clause code rule rules reference note notes is applies apply applied applicable next other another same after before also item part parts own whole taken take takes size sizes mm degree degrees metre meter through several new old need needs needed detail between more main run runs running steel reinforcement rebar rebars').split(' '))
const MEMBER = new Map<string, MemberKind>(Object.entries({ footing: 'footing', footings: 'footing', foundation: 'footing', foundations: 'footing', column: 'column', columns: 'column', pillar: 'column', pillars: 'column', beam: 'beam', beams: 'beam', girder: 'beam', girders: 'beam' }))

const stem = (w: string) => (w.length > 4 ? w.replace(/(?<!s)s$|(?<=[a-z]{3})(ing|ed)$/, '') : w)
export type Subject = { key: string; word: string }
export function subjects(text: string): { found: Subject[]; members: MemberKind[] } {
  let t = ` ${text.toLowerCase().normalize('NFKC')} `
  for (const [from, to] of PHRASES) t = t.replace(from, to)
  const found = new Map<string, Subject>()
  const members = new Set<MemberKind>()
  for (const word of t.match(/[a-z]+/g) ?? []) {
    const member = MEMBER.get(word)
    if (member) members.add(member)
    else if (word.length > 1 && !EMPTY.has(word)) { const key = SUBJECT.get(word) ?? stem(word); if (!found.has(key)) found.set(key, { key, word }) }
  }
  return { found: [...found.values()], members: [...members] }
}
