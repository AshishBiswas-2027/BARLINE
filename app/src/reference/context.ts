// The rules and notes behind one calculation, finding or question. Computed from what is passed in, so it can never belong to another task.
import { ruleById, type Rule } from '../engine/rules.ts'
import { label } from '../review/labels.ts'
import { DIFFERENCES, NO_STANDARD, RULE_MEMBERS, noteById, referenceOf, standingOf, type MemberKind, type Note } from './notes.ts'

type Topic = { notes: string[]; rules?: string[]; missing: string }
const FROM_DRAWING = 'No note gives this value. It comes from the drawing, or stays unknown.'
/** What a value name leads to. Sizes at the end of a name, as in lap16, are dropped first. */
const TOPICS: Record<string, Topic> = {
  cover: { notes: ['REF-08'], missing: 'No note gives an amount of cover. The amount comes from the drawing.' },
  lap: { notes: ['REF-02', 'REF-10'], missing: 'No note gives a lap length for this bar. It comes from the drawing. The app never calculates it.' },
  hook: { notes: ['REF-05', 'REF-06', 'REF-09', 'REF-11'], missing: 'No note says what the hook length on this drawing is measured from.' },
  hookTail: { notes: ['REF-09', 'REF-06', 'REF-11'], missing: "The notes give least values only. The tail that is measured is the drawing's." },
  bendRadius: { notes: ['REF-05'], missing: 'No note says which bend radius this project uses.' },
  bend: { notes: ['REF-05'], missing: FROM_DRAWING },
  endLeg: { notes: ['REF-05'], rules: ['RUL-15'], missing: 'No note gives the leg length. It comes from the drawing.' },
  anchorage: { notes: ['REF-10'], rules: ['RUL-22'], missing: 'No note gives an anchorage or development length. REF-10 only says that laps depend on it. The app never calculates it.' },
  diameter: { notes: ['REF-01'], missing: 'The note gives the mass of a bar size, not which size this bar has.' },
  spacing: { notes: [], rules: ['RUL-01'], missing: 'No note is held on bar spacing. It comes from the drawing.' },
  count: { notes: [], rules: ['RUL-04'], missing: 'No note is held on the number of bars. It comes from the drawing.' },
  chairs: { notes: ['REF-02'], rules: ['RUL-18'], missing: 'No note gives the number or shape of chairs.' },
  innerLegs: { notes: ['REF-09'], rules: ['RUL-24'], missing: 'No note gives the shape of the inner legs.' },
  mass: { notes: ['REF-01', 'REF-12'], rules: ['RUL-08', 'RUL-09'], missing: '' },
}
const SAME: Record<string, string> = {
  bendDeduction: 'bend', endBend: 'bend', secondSpacing: 'spacing', endSpacing: 'spacing', midSpacing: 'spacing', stirrupsDiameter: 'diameter', stirrupsInnerLegs: 'innerLegs', links: 'count', rings: 'count', ringSets: 'count',
  splice: 'lap', chair: 'chairs', supportSteel: 'chairs', weight: 'mass',
}
/** Screens may pass the name a person sees, such as "Clear cover", instead of the stored one. */
const SHOWN = new Map([...Object.keys(TOPICS), ...Object.keys(SAME)].map((name) => [label(name).toLowerCase(), name]))
export function topicOf(name: string): Topic {
  const plain = name.trim().replace(/, \d+ mm bars$/, '')
  const bare = (SHOWN.get(plain.toLowerCase()) ?? plain).replace(/\d+$/, '').replace(/^./, (c) => c.toLowerCase())
  const key = Object.hasOwn(SAME, bare) ? SAME[bare] : bare
  return Object.hasOwn(TOPICS, key) ? TOPICS[key] : { notes: [], missing: FROM_DRAWING }
}

export type RuleCard = { rule: Rule; noStandard: string | null; confirm: string | null }
export type NoteCard = {
  note: Note
  because: string
  /** Retrieval never says that a clause applies. It says when it cannot, and what has to be true. */
  applies: 'other-member' | 'to-confirm'
  appliesText: string
}
export type Context = { rules: RuleCard[]; notes: NoteCard[]; missing: string[]; differences: string[]; summary: string[] }

export function contextFor({ ruleIds, topics = [], memberKind }: { ruleIds: string[]; topics?: string[]; memberKind?: MemberKind }): Context {
  const about = topics.map((name) => ({ name, ...topicOf(name) }))
  const why = new Map<string, string[]>()
  const link = (id: string, reason: string) => { const list = why.get(id) ?? []; if (!list.includes(reason)) list.push(reason); why.set(id, list) }
  const fits = (id: string) => !memberKind || !RULE_MEMBERS[id] || RULE_MEMBERS[id].includes(memberKind)
  // The value being looked at comes first, then the rest of the calculation. Without a calculation, the usual rule of that value.
  for (const t of about) for (const id of t.notes) link(id, 'Speaks about this value')
  const ids = [...new Set(ruleIds.length ? ruleIds : about.flatMap((t) => (t.rules ?? []).filter(fits)))].filter((id) => ruleById.has(id))
  const rules = ids.map((id): RuleCard => { const rule = ruleById.get(id)!; return { rule, noStandard: rule.references.length ? null : NO_STANDARD, confirm: rule.confirm } })
  for (const { rule } of rules) for (const id of rule.references) link(id, `Supports ${rule.id}`)
  const notes = [...why].map(([id, reasons]): NoteCard => {
    const note = noteById.get(id)!
    const other = !!memberKind && !!note.members && !note.members.includes(memberKind)
    return { note, because: reasons.join('. '), applies: other ? 'other-member' : 'to-confirm',
      appliesText: other ? `Not for this ${memberKind}: the clause is about ${note.members!.join(' and ')}s.` : `Only if this is true: ${note.when.replace(/^./, (c) => c.toLowerCase())}. A person has to confirm it for this project.` }
  })
  const shown = new Set([...ids, ...why.keys()])
  const missing = [...new Set(about.map((t) => t.missing).filter(Boolean))]
  const standard = (n: NoteCard) => `${n.note.id} (${referenceOf(n.note.id).standard}, ${referenceOf(n.note.id).clause})`
  const summary = [
    ...rules.map((r) => `${r.rule.id}: ${r.rule.title}. ${r.noStandard ?? `Supported by ${r.rule.references.join(', ')}.`}`),
    ...notes.map((n) => `${standard(n)}: ${n.note.says.join(' ')} ${n.appliesText} ${standingOf(n.note.id).text}.`),
    ...missing,
  ]
  return { rules, notes, missing, differences: DIFFERENCES.filter((d) => d.ids.every((id) => shown.has(id))).map((d) => d.text), summary }
}
