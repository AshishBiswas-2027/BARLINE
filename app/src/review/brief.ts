// The same six facts for every review question: what is known, what is not, why it matters, where to look, what to answer, and what the
// answer changes. They come from the records, so a new question gets them without new wording.
import type { Project, Question } from '../model/project.ts'
import { issueOf } from '../model/project.ts'
import { arrangementOf } from './arrangement.ts'
import { purposeOf } from './evidence.ts'
import { formOf } from './forms.ts'
import { label } from './labels.ts'
import { confirmBlocker, optionEffects, questionSteel } from './questions.ts'
import type { Item } from './queue.ts'

/** arrangement: a tie shape. values: values nobody has read. choice: readings to compare. compare: values to check. decision: a judgement in words. unsupported: no answer can give a quantity here. */
export type AnswerKind = 'arrangement' | 'values' | 'choice' | 'compare' | 'decision' | 'unsupported' | 'reading' | 'connection' | 'count' | 'look'
export type Brief = { kind: AnswerKind; known: string; unsure: string; matters: string; look: string; answer: string; after: string }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`)
const kg = (n: number) => `${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`

export function answerKind(project: Project, q: Question): AnswerKind {
  if (q.unsupported) return 'unsupported'
  const a = arrangementOf(project, q)
  if (a) return a.ok && a.offers.some((o) => !o.blocked) ? 'arrangement' : 'unsupported'
  if (q.fieldIds.some((id) => project.fields.find((f) => f.id === id)?.value === null)) return 'values'
  return q.options.length ? 'choice' : q.fieldIds.length ? 'compare' : 'decision'
}
/** Why no answer here can give the missing quantity. */
export function unsupportedReason(project: Project, q: Question): string | null {
  if (answerKind(project, q) !== 'unsupported') return null
  const a = arrangementOf(project, q)
  return q.unsupported ?? (a && !a.ok ? a.reason : 'None of the tie shapes the calculator can measure fits the schedule note and the number of main bars')
}

const ANSWER: Partial<Record<AnswerKind, string>> = {
  arrangement: 'Choose the shape you see in the cross-section and the number of bars on the long face. If none fits, say so; do not guess',
  choice: 'Accept the reading in use, or choose another one and preview it',
  compare: 'Compare the values below with the drawing. Correct the ones that differ, then accept the rest',
  decision: 'Accept the reading in use with your reason, or say what is missing',
}
const AFTER: Partial<Record<AnswerKind, string>> = {
  arrangement: 'The missing ties get a quantity. You see it before anything is saved',
  values: 'You see the new quantity before anything is saved. The question stays open until all its values are known',
  choice: 'You see the change in kg before anything is saved. Approvals that depend on it are withdrawn',
  compare: 'Correct values change the quantity after a preview. Accepting marks the values as checked and approves nothing',
  decision: 'Your answer is recorded with your name. It changes no quantity by itself',
  unsupported: 'The steel stays out of the total and is listed as missing. Your note is kept for the engineer',
}

function taskBrief(project: Project, item: Item): Omit<Brief, 'look'> {
  const q = item.about!
  const kind = answerKind(project, q)
  const { missing, estimated, estimatedKg } = questionSteel(project, q)
  const sizes = optionEffects(project, q).flatMap((e) => (e.differenceKg === null ? [] : [Math.abs(e.differenceKg)]))
  const unknown = q.fieldIds.map((id) => project.fields.find((f) => f.id === id)!).filter((f) => f.value === null)
  const matters = [
    missing.length ? `${plural(missing.length, 'bar group')} ${missing.length === 1 ? 'has' : 'have'} no quantity until this is known` : '',
    estimated.length ? `${kg(estimatedKg)} in the total is only estimated` : '',
    sizes.length ? `Another reading changes the total by up to ${kg(Math.max(...sizes))}` : '',
    !missing.length && !estimated.length && !sizes.length ? (item.steelCoveredKg > 0 ? `The members concerned hold ${kg(item.steelCoveredKg)}. The size of a possible mistake is not known` : 'It changes no quantity directly') : '',
    q.needsEngineer ? 'The structural engineer decides it in the end' : '',
  ].filter(Boolean).join('. ')
  const names = [...new Set(unknown.map((f) => label(f.name).toLowerCase()))]
  return {
    kind, known: end(q.interpretation), unsure: end(q.confidence.why), matters: end(matters),
    answer: end(kind === 'values' ? `Enter what the drawing gives for: ${names.join(', ')}. Leave out what it does not show` : kind === 'unsupported' ? 'Nothing can be entered here that would give a correct quantity. Record what you see, or ask the engineer' : ANSWER[kind]!),
    after: end(AFTER[kind]!),
  }
}

export function briefOf(project: Project, item: Item): Brief {
  const kinds = [...new Set(item.evidence.map((b) => purposeOf(project, b)))]
  const pages = item.about?.pages ?? []
  const look = kinds.length ? end(`${kinds.slice(0, 2).join('; ')}${kinds.length > 2 ? `; and ${kinds.length - 2} more marked below` : ''}`) : pages.length ? end(pages.map((p) => p.note.replace(/\.$/, '')).join('; ')) : 'No place is recorded. Use the sheet list above the drawing.'
  const field = item.tasks[0] && project.fields.find((f) => f.id === item.tasks[0].fieldId)
  const covers = item.steelCoveredKg > 0 ? `${plural(item.memberIds.length, 'member')} with ${kg(item.steelCoveredKg)} ${item.memberIds.length === 1 ? 'uses' : 'use'} it` : 'The steel that needs it has no quantity yet'
  const base = { look }
  switch (item.kind) {
    case 'task': return { ...base, ...taskBrief(project, item) }
    case 'question': {
      const issue = issueOf(field!)
      return { ...base, kind: 'reading',
        known: field!.value === null ? 'No value could be read.' : 'The software read a value. It is hidden below, so that your reading stays independent.', unsure: end(item.reason),
        matters: end(item.stops ? `${plural(item.stops, 'bar group')} ${item.stops === 1 ? 'has' : 'have'} no quantity until it is known` : item.differenceKg ? `The readings differ by ${kg(item.differenceKg)}. ${covers}` : covers),
        answer: `The ${label(field!.name).toLowerCase()} on the drawing. ${formOf(project, field!).hint}`, after: issue === 'missing' ? 'You see the new quantity before anything is saved.' : 'If your reading agrees, it is saved as checked. If not, you see the change in kg first.' }
    }
    case 'recheck': return { ...base, kind: 'compare', known: 'A person changed this value.', unsure: 'Nobody has compared the new value with the drawing yet.', matters: end(covers), answer: 'Say whether the new value matches the drawing, or change it again.', after: 'The value is marked as checked. Its members can then be approved again.' }
    case 'check': return { ...base, kind: 'compare', known: `The software read ${plural(item.tasks.length, 'value')} without a problem.`, unsure: end(item.hasDoubt ? item.reason : 'Each was read once. No person has compared them with the drawing'), matters: end(covers), answer: `Compare ${item.tasks.length === 1 ? 'it' : 'each one'} with the marked place. Correct what differs.`, after: 'They are marked as checked under your name. No quantity changes unless you correct a value.' }
    case 'link': return { ...base, kind: 'connection', known: 'The beam ends here, but the member under it is not known.', unsure: end(item.reason), matters: end(item.stopsQuantity || item.stops ? 'Some steel has no quantity without it' : `It decides bar lengths. ${covers}`), answer: 'Choose the column or beam that the plan shows at this end. If it has no mark, leave the question open.', after: 'The connection is recorded and then waits for a check.' }
    case 'link-check': return { ...base, kind: 'compare', known: `${plural(item.links.length, 'connection')} found on the drawings.`, unsure: 'No person has compared them with the plan.', matters: end(item.reason), answer: 'Compare them with the plan.', after: 'They are marked as checked under your name. No quantity changes.' }
    case 'members': return { ...base, kind: 'count', known: `The software found ${plural(item.memberIds.length, 'member')} on the plans.`, unsure: 'Whether any member was missed or listed twice.', matters: end(item.reason), answer: 'Count the members on the plan and compare them with the list.', after: 'The list is recorded as complete. The estimate cannot be approved without this.' }
    case 'finding': return { ...base, kind: 'look', known: end(item.title), unsure: end(item.reason), matters: end(covers), answer: 'Compare the members named here with the plan, and correct the value or connection that is wrong.', after: 'The warning goes away by itself once the records agree.' }
    case 'anomaly': return { ...base, kind: 'look', known: end(item.reason), unsure: 'Whether the values were read correctly, or the beam really differs.', matters: end(covers), answer: 'Compare the values listed below with the drawing.', after: 'The flag goes away when every value of the member is checked.' }
  }
}
export { confirmBlocker }

/** One plain question for the values of one note, naming the member and the bars. */
export function askFor(project: Project, fieldIds: string[], memberIds: string[]): string {
  const fields = fieldIds.map((id) => project.fields.find((f) => f.id === id)!)
  const group = project.groups.find((g) => g.id === fields[0].owner)
  const kind = project.members.find((m) => m.id === memberIds[0])?.kind ?? 'member'
  const who = !memberIds.length ? 'this value' : memberIds.length === 1 ? `${kind} ${memberIds[0]}` : memberIds.length > 4 ? `${memberIds.length} ${kind}s, ${memberIds.slice(0, 2).join(', ')} and others` : `${kind}s ${memberIds.slice(0, -1).join(', ')} and ${memberIds.at(-1)}`
  const bars = group?.role.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())
  const [field] = fields, form = formOf(project, field).kind
  if (fields.length > 1) return `For ${who}, what does this note give${bars ? ` for the ${bars}` : ''}?`
  if (form === 'count' && field.name === 'count' && bars) return `For ${who}, how many ${/bars?$|ties$|stirrups$|links$/.test(bars) ? bars : `bars (${bars})`} does this note specify?`
  if (form === 'diameter') return `For ${who}, which bar size do${bars && /s$/.test(bars) ? '' : 'es'} the ${bars ?? label(field.name).toLowerCase()} have?`
  return `For ${who}, what is the ${label(field.name).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}${bars ? ` of the ${bars}` : ''}?`
}
