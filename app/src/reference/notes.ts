// The reference notes as data, in our own words. Source: docs/ENGINEERING_REFERENCE_REGISTER.md, nothing else.
// Standard, clause, copy and checker stay in engine/rules.ts. No text of a standard and no project value belongs here:
// this file is also what the server may pass to a model.
import { REFERENCES, RULES, type Reference, type Rule } from '../engine/rules.ts'

export const CATALOGUE_VERSION = '1.0.0'
export type MemberKind = 'footing' | 'column' | 'beam'
export type NoteKind = 'nominal property' | 'measurement standard' | 'fabrication practice' | 'detailing requirement' | 'handbook' | 'scope'
export const KIND_MEANS: Record<NoteKind, string> = {
  'nominal property': 'Nominal property from a standard',
  'measurement standard': 'Measurement method',
  'fabrication practice': 'Practice for cutting and ordering, not for measuring',
  'detailing requirement': 'Requirement on how steel is detailed. It binds the design, it does not measure steel',
  handbook: 'Handbook, guidance only',
  scope: 'Scope: says where a standard applies',
}
export type Note = {
  id: string
  title: string
  kind: NoteKind
  /** One statement for each entry, so an explanation can be held against a single statement. */
  says: string[]
  when: string
  limits: string[]
  /** Page of the PDF that was read. Null: no page is recorded. */
  page: string | null
  readFrom: string
  /** What is known about later amendments. */
  later: string
  /** Members the clause is about. Null: the note names none. */
  members: MemberKind[] | null
  /** A person opened the page with AI guidance and found it to match. Not an independent check. */
  inspected?: true
  /** Other words people use for it. For search only. */
  terms: string
}

const LATER: Record<string, string> = {
  'IS 1786:2008': 'Amendments 3 and 4 exist. Their contents were not seen. Not confirmed with BIS.',
  'IS 456:2000': 'A retailer lists Amendment 6 (2024). Its contents were not seen. Not confirmed with BIS.',
  'IS 2502:1963': 'Listed as reaffirmed, but sources disagree on details. Not confirmed with BIS.',
  'IS 1200 (Part 8):1993': 'Listed as reaffirmed in 2022. Amendment 1 does not change clause 11. No later amendment is known.',
  'IS 13920:2016': 'Later amendments were not checked.',
}
const standardOf = new Map(REFERENCES.map((r) => [r.id, r.standard]))
const note = (id: string, title: string, kind: NoteKind, page: string | null, readFrom: string, terms: string, says: string[], when: string, limits: string[], more: Partial<Note> = {}): Note =>
  ({ id, title, kind, page, readFrom, terms, says, when, limits, members: null, later: LATER[standardOf.get(id) ?? ''] ?? 'Not recorded.', ...more })

export const NOTES: Note[] = [
  note('REF-01', 'Nominal mass per metre of bars', 'nominal property', 'PDF page 14', 'Page image, all rows', 'mass per metre table area diameter bar',
    ['Gives the nominal area and mass per metre for 13 bar sizes, from 4 to 40 mm.', 'The masses are based on 0.00785 kg per mm² per metre.'],
    'High-strength deformed bars', ['Nominal, not weighed. Real bars may differ by a few percent.']),
  note('REF-02', 'What is measured in a reinforcement bill', 'measurement standard', 'PDF page 9', 'Text of the PDF, read again from a public archive copy', 'measured bill lap hook bend crank chair mass',
    ['Bars are measured by length and converted to mass.', 'Hooked ends, cranks and bends are part of the item.', 'Authorised overlaps and chairs or separators are measured.'],
    'A bill of quantities measured to IS 1200', ['The contract may say otherwise.', '"Authorised" qualifies overlaps and may also cover chairs.'], { inspected: true }),
  note('REF-03', 'Binding wire', 'measurement standard', 'PDF page 9', 'Text of the PDF', 'wire measured bill',
    ['Binding wire is not measured. It is included in the description of the item.'],
    'A bill of quantities measured to IS 1200', ['The contract may say otherwise.'], { inspected: true }),
  note('REF-04', 'Net measurement and rounding', 'measurement standard', 'PDF page 7', 'Text of the PDF, public archive copy, identical to the local one', 'rounding nearest net final mass category length bill measured',
    ['Work is measured net, as fixed.', 'Reinforcement lengths are taken to the nearest 5 mm.', 'Mass per metre comes from the Indian Standard.', 'The final mass of each category or section is taken to the nearest 1 kg.'],
    'Unless otherwise stated', ['Does not say what a category is, which length is rounded, or which way an exact half goes.'], { inspected: true }),
  note('REF-05', 'Length to add for a hook or a right-angle bend', 'measurement standard', 'PDF pages 10 and 11', 'Page image', 'hook bend allowance added length radius',
    ['A half-round hook adds 9, 11, 13 or 17 bar diameters for an inside radius of 2, 3, 4 or 6 diameters.', 'A right-angle bend adds 5, 5.5, 6 or 7 bar diameters for an inside radius of 2, 3, 4 or 6 diameters.', 'The added length is at least 75 mm.'],
    'A hook or bend with a straight tail of 4 diameters', ['Written for older steels. For other steels it allows modifications as necessary.'], { inspected: true }),
  note('REF-06', 'Length of a closed tie', 'measurement standard', 'PDF pages 10 and 17', 'Page image', 'closed tie cutting length hook inside size',
    ['The length is twice the sum of the two inside sizes, plus an allowance for the hooks.', 'With 135° hooks the allowance is 24 bar diameters.', 'With 90° hooks the allowance is 20 bar diameters.', 'The tail is at least 8 diameters.'],
    'The two sizes are inside dimensions of the tie', ['Approximate.']),
  note('REF-07', 'Rounding of cut lengths for ordering', 'fabrication practice', 'PDF page 10', 'Text of the PDF', 'cutting ordering rounding fabrication step',
    ['Cut lengths are rounded up to the next 25 mm.'],
    'Ordering and cutting', ['Not a measured quantity. This app does not use it.']),
  note('REF-08', 'What nominal cover means', 'detailing requirement', 'PDF page 59', 'Text of the PDF', 'cover meaning tie outermost steel',
    ['Nominal cover is to all steel, links included.', 'Nominal cover is the value shown on drawings.'],
    "Members designed to IS 456. The drawing's own definition comes first", ['Our note does not hold any amount of cover.'], { inspected: true }),
  note('REF-09', 'Least straight tail of a tie', 'detailing requirement', 'PDF page 56', 'Text of the PDF', 'hook tail tie anchorage bend minimum',
    ['A tie bent through 90° has a tail of at least 8 diameters.', 'A tie bent through 135° has a tail of at least 6 diameters.', 'A tie bent through 180° has a tail of at least 4 diameters.'],
    'Stirrups and ties of members designed to IS 456', ["A minimum, not the drawing's value."]),
  note('REF-10', 'How minimum lap length is found', 'detailing requirement', 'PDF page 58', 'Text of the PDF, partly garbled', 'lap length minimum development',
    ['Minimum lap length follows from development length, bar size and position.'],
    'Only when the drawing gives no lap', ['It needs the concrete grade and the stress in the bar.', 'This app does not calculate it.', 'Part of the page text was garbled when it was read.']),
  note('REF-11', 'Seismic hook of a beam tie', 'detailing requirement', 'PDF page 8', 'Page image', 'hook tail tie seismic length',
    ['A 135° hook has a tail of 6 diameters, at least 65 mm.'],
    'Only where IS 13920 applies, see REF-13, whether or not the drawings name it', ['This is the clause for beams. The clause for columns was not read.', 'It is a requirement on the design, never a value to assume when measuring.'], { members: ['beam'] }),
  note('REF-12', 'Second table of nominal mass', 'handbook', 'PDF page 237', 'Text of the PDF, partly garbled', 'mass per metre table cross-check',
    ['Holds a second table of nominal mass per metre.'],
    'Cross-check only', ['Guidance.', 'Part of the page text was garbled when it was read.'], { later: 'No amendment information is recorded for this handbook.' }),
  note('REF-13', 'Where IS 13920 applies', 'scope', null, 'Public search results only, not the standard itself', 'seismic scope zone lateral system',
    ['Applies to lateral load resisting concrete systems in seismic zones III, IV and V.', 'It is optional in zone II.'],
    "Set by the site's zone and the structural system", ['The wording was seen only in unofficial copies. Check it against BIS.', 'Neither the zone nor the system of this project is determined here.']),
]

const reference = new Map(REFERENCES.map((r) => [r.id, r]))
export const noteById = new Map(NOTES.map((n) => [n.id, n]))
export const referenceOf = (id: string): Reference => reference.get(id)!
export const rulesCiting = (id: string): Rule[] => RULES.filter((r) => r.references.includes(id))
export const NO_STANDARD = 'No standard is claimed for this rule. It is arithmetic, geometry or a product decision.'

/** Members a rule is written for. A rule not listed here is general. */
export const RULE_MEMBERS: Record<string, MemberKind[]> = {
  'RUL-02': ['footing'], 'RUL-19': ['column'], 'RUL-20': ['beam'], 'RUL-21': ['beam'], 'RUL-22': ['beam'], 'RUL-23': ['column'], 'RUL-24': ['beam'], 'RUL-25': ['column'],
}

/** Other words people use for a rule. For search only. */
export const RULE_TERMS: Record<string, string> = { 'RUL-01': 'number count tie', 'RUL-03': 'count tie', 'RUL-08': 'calculate' }

/** Records that say different things about the same subject. Shown together, never settled by software. */
export const DIFFERENCES: { ids: [string, string]; text: string }[] = [
  { ids: ['REF-04', 'REF-07'], text: 'REF-04 rounds a measured length to the nearest 5 mm. REF-07 rounds a cut length up to the next 25 mm. The first is for a bill, the second for ordering.' },
  { ids: ['REF-06', 'REF-09'], text: 'REF-06 gives a tail of at least 8 diameters. REF-09 gives 8, 6 or 4 diameters for 90°, 135° or 180°. The drawing decides which tail is measured.' },
  { ids: ['REF-09', 'REF-11'], text: 'For a 135° hook both give a tail of 6 diameters, but REF-11 adds a least length of 65 mm where IS 13920 applies. Whether it applies to this project is not determined.' },
  { ids: ['RUL-06', 'RUL-13'], text: 'RUL-06 and RUL-13 are alternatives. Use the one that matches how the drawing gives the hook, never both.' },
  { ids: ['RUL-07', 'RUL-14'], text: 'RUL-07 and RUL-14 are alternatives. Use the one that matches how the drawing gives the hook, never both.' },
]

/** The only text about a note that may leave the browser's machine, and the only text an explanation may rest on. */
export const statements = (n: Note): string[] => [...n.says, n.when, ...n.limits].flatMap((s) => s.split(/(?<=\.)\s+(?=[A-Z])/))
export const noteText = (id: string): string | null => {
  const n = noteById.get(id)
  if (!n) return null
  const r = referenceOf(id)
  return `${r.standard}, ${r.clause}. Says: ${n.says.join(' ')} Applies when: ${n.when}. Limits: ${n.limits.join(' ')}`
}

export type Standing = { checked: boolean; text: string; detail: string }
export function standingOf(id: string): Standing {
  const by = referenceOf(id).checkedBy
  if (by) return { checked: true, text: 'Checked by a person', detail: `${by}. Only this part was checked.` }
  return { checked: false, text: 'Not checked by a person', detail: noteById.get(id)?.inspected ? 'The page was opened with AI guidance and matched this note. That is not counted as an independent check.' : 'Read by AI only.' }
}
