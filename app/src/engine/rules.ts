// The measuring rules and where each comes from. Results name rules by ID, so the screens, Excel and the reference
// search can all point to the same record. IDs are never reused; a changed rule gets a new version.

export const RULESET_VERSION = '1.6.0'

export type Reference = {
  id: string
  standard: string
  clause: string
  /** Amendments bound into the copy that was read. Later ones are listed in docs/ENGINEERING_REFERENCE_REGISTER.md. */
  copy: string
  /** Null until a named person confirms they compared our note with the page. Says who, when and which part. */
  checkedBy: string | null
}
const ref = (id: string, standard: string, clause: string, copy: string, checkedBy: string | null = null): Reference => ({ id, standard, clause, copy, checkedBy })
/** Personal checks of 26 December 2026, with AI-assisted guidance to the page (docs/ENGINEERING_REFERENCE_REGISTER.md). */
const byAshish = (part: string) => `Ashish Biswas, 26 December 2026: ${part}`
export const REFERENCES: Reference[] = [
  ref('REF-01', 'IS 1786:2008', 'Table 1, clauses 6.2 and 7.2.1', 'with Amendment 1', byAshish('the 13 masses per metre')),
  ref('REF-02', 'IS 1200 (Part 8):1993', 'Clause 11.1', 'with Amendment 1'),
  ref('REF-03', 'IS 1200 (Part 8):1993', 'Clause 11.3', 'with Amendment 1'),
  ref('REF-04', 'IS 1200 (Part 8):1993', 'Clauses 3.5.1 and 3.7.1', 'with Amendment 1'),
  ref('REF-05', 'IS 2502:1963', 'Table II and Fig. 1', 'no amendment seen'),
  ref('REF-06', 'IS 2502:1963', 'Table VIII and clause 3.3', 'no amendment seen', byAshish('Table VIII, rows A and B: inside sizes, 24 and 20 diameters')),
  ref('REF-07', 'IS 2502:1963', 'Clause 5.1.1', 'no amendment seen'),
  ref('REF-08', 'IS 456:2000', 'Clause 26.4.1', 'with Amendments 1 and 2'),
  ref('REF-09', 'IS 456:2000', 'Clause 26.2.2.4(b)', 'with Amendments 1 and 2', byAshish('the least tail for each bend angle')),
  ref('REF-10', 'IS 456:2000', 'Clause 26.2.5.1', 'with Amendments 1 and 2'),
  ref('REF-11', 'IS 13920:2016', 'Clause 6.3.1 and Fig. 4', 'with Amendments 1 and 2'),
  ref('REF-12', 'SP 34 (S&T):1987', 'Table C-2', 'handbook'),
  ref('REF-13', 'IS 13920:2016', 'Clause 1.1.1 (scope)', 'wording seen only in unofficial public copies'),
]

export type RuleCategory =
  | 'drawing requirement'
  | 'measurement convention'
  | 'nominal property'
  | 'derived geometry'
  | 'product safeguard'
export type Rule = {
  id: string
  version: number
  title: string
  category: RuleCategory
  /** Standards that support the rule. Empty = arithmetic, geometry or a product decision, with no clause claimed. */
  references: string[]
  /** What a person still has to confirm on the drawing. Null = nothing. */
  confirm: string | null
  /** Which dimensions the inputs are and what the result measures. Null = not about bar geometry. */
  lengths: string | null
}
const STATED_HOOK = 'Outside sizes. hook is the whole hook allowance; bendDeduction must not repeat what it includes. A stated convention, not a traced centre line'
const ALONG_BAR = 'Outside sizes, inside bend radius, straight tail after the bend. Result is the centre-line length'
const LENGTHS: Record<string, string> = {
  'RUL-02': 'Result runs between end bar centres', 'RUL-06': STATED_HOOK, 'RUL-07': STATED_HOOK, 'RUL-13': ALONG_BAR, 'RUL-14': ALONG_BAR, 'RUL-24': ALONG_BAR,
  'RUL-15': 'Leg to the outside of the bar. Result is the centre-line length',
}
const rule = (id: string, title: string, category: RuleCategory, references: string[] = [], confirm: string | null = null): Rule =>
  ({ id, version: 1, title, category, references, confirm, lengths: LENGTHS[id] ?? null })
export const RULES: Rule[] = [
  rule('RUL-01', 'Bars by maximum spacing: round up, plus one', 'derived geometry', [], 'A bar exists at both ends of the distance'),
  rule('RUL-02', 'Footing bars: distance between end bars is width less two covers and one bar', 'derived geometry', ['REF-08'], 'End bars sit at the clear cover'),
  rule('RUL-03', 'Zones share their boundary bar', 'derived geometry', [], 'Zone lengths and the first bar position'),
  rule('RUL-04', 'A stated number of bars is used as stated', 'drawing requirement'),
  rule('RUL-05', 'Cutting length is the sum of named parts', 'derived geometry', ['REF-02'], 'Every lap, hook and bend on the detail is included'),
  rule('RUL-06', 'Closed tie from outside size, stated hook and stated bend deduction', 'measurement convention', [], 'What the stated hook length is measured from'),
  rule('RUL-07', 'Cross link from stated hook and bend deduction', 'measurement convention', [], 'What the stated hook length is measured from'),
  rule('RUL-08', 'Mass is total length times mass per metre', 'measurement convention', ['REF-02']),
  rule('RUL-09', 'Nominal mass table for real projects; approximation for synthetic data only', 'nominal property', ['REF-01', 'REF-12']),
  rule('RUL-10', 'A bar through several members is measured once', 'product safeguard', [], 'Which spans the bar runs through'),
  rule('RUL-11', 'Unknown or impossible input gives no quantity', 'product safeguard'),
  { ...rule('RUL-12', 'The calculator adds unrounded values; only the measurement view rounds', 'product safeguard'), version: 2 },
  rule('RUL-13', 'Closed tie along the bar, from bend radius and straight hook tail', 'derived geometry', ['REF-06', 'REF-08', 'REF-09'], 'Inside bend radius, straight tail and hook angle'),
  rule('RUL-14', 'Cross link along the bar, from bend radius and straight hook tail', 'derived geometry', ['REF-05', 'REF-09'], 'Inside bend radius, straight tail and both hook angles'),
  rule('RUL-15', 'Right-angle end: outside leg less the corner the bend cuts off', 'derived geometry', ['REF-05'], 'Leg is dimensioned to the outside of the bar'),
  rule('RUL-16', 'Measured cutting length is taken to the nearest 5 mm', 'measurement convention', ['REF-04'], 'That the rounding applies to each cutting length'),
  { ...rule('RUL-17', 'Mass of each category (member kind and bar diameter) is taken to the nearest 1 kg', 'measurement convention', ['REF-04'], 'That the bill uses these categories'), version: 2 },
  rule('RUL-18', 'Chairs and separators are measured, or left out by a named decision', 'measurement convention', ['REF-02'], 'Which are authorised, their number and shape'),
  rule('RUL-19', 'An inner tie of a column is sized from equal bar spaces on each face, one main bar and two tie diameters', 'derived geometry', [], 'The drawn shape, and that the bars are equally spaced'),
  rule('RUL-20', 'A bar through several spans is measured span by span, to the middle of each shared support', 'measurement convention', [], 'Which spans the bar runs through'),
  rule('RUL-21', 'Extra beam bars end at printed distances from the support centre', 'derived geometry', [], 'That the distance is measured from the centre, not the face'),
  rule('RUL-22', 'A beam bar goes a full anchorage length past the face of its last support', 'drawing requirement', [], 'The development length, and that the column detail also applies where a beam rests on a beam'),
  rule('RUL-23', 'Tie of a round column = π × (diameter − 2 × cover − tie) + 2 hooks', 'derived geometry', [], 'That each tie is a separate closed circle, not a spiral, and whether its ends overlap'),
  rule('RUL-24', 'The third leg of a three-legged stirrup is one straight link over the depth, with a hook at each end', 'derived geometry', ['REF-05', 'REF-09'], 'What stands inside the outer stirrup. The notes give the number of legs, not their shape'),
  rule('RUL-25', 'A straight link inside a round column joins two opposite main bars: diameter − 2 × cover, plus its two bent ends', 'derived geometry', [], 'That the straight lines of the drawn section are links, and which governs where the schedule note differs'),
]
export const ruleById = new Map(RULES.map((r) => [r.id, r]))
/** Tests show the arithmetic is right. A rule that cites a standard stays provisional until a person has checked every page it cites. */
export const isProvisional = (r: Rule) => r.references.some((id) => REFERENCES.find((x) => x.id === id)?.checkedBy == null)
