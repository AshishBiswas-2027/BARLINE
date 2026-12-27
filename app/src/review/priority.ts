// The recommended order of the queue, and the words for it. The same keys sort the list and explain it, so text and order cannot disagree.
import { roundKg } from '../engine/units.ts'
import { SECTIONS, SECTION_NAME, type Group } from './groups.ts'
import { PRIORITIES, type Effort, type Item } from './queue.ts'

const two = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Its effect in kg cannot be worked out. That is never the same as no effect. */
export const effectUnknown = (i: Item) => i.hasDoubt && i.differenceKg === null
/** Something has no quantity at all until this is settled. */
export const stopsQuantity = (i: Item) => !!i.stopsQuantity || i.tasks.some((t) => t.current === null)
const EFFORT: Record<Effort, number> = { quick: 0, moderate: 1, detailed: 2 }

/** The smaller value stands first. Equal values pass on to the next key. */
type Key<T> = { name: string; value: (x: T) => number; text: (x: T) => string }
export const ITEM_KEYS: Key<Item>[] = [
  { name: 'priority', value: (i) => PRIORITIES.indexOf(i.priority), text: (i) => (i.priority === 'unassessed' ? 'marked for review without a recorded cause' : `${i.priority} priority`) },
  { name: 'missing quantity', value: (i) => (stopsQuantity(i) ? 0 : 1), text: (i) => (stopsQuantity(i) ? 'steel is missing from the total until this is settled' : 'no steel is missing because of it') },
  { name: 'possible difference', value: (i) => (effectUnknown(i) ? -Infinity : i.differenceKg !== null ? -i.differenceKg : 1), text: (i) => (effectUnknown(i) ? 'its effect in kg is unknown, which is never treated as none' : i.differenceKg !== null ? `the answers differ by up to ${two.format(roundKg(i.differenceKg))} kg` : 'no other value was read') },
  { name: 'steel covered', value: (i) => (i.steelCoveredKg ? -i.steelCoveredKg : -Infinity), text: (i) => (i.steelCoveredKg ? `its members hold ${two.format(roundKg(i.steelCoveredKg))} kg` : 'the steel of its members is unknown') },
  { name: 'evidence', value: (i) => (i.evidence.length ? 0 : 1), text: (i) => (i.evidence.length ? 'the place on the drawing is recorded' : 'no place on the drawing is recorded') },
  { name: 'effort', value: (i) => EFFORT[i.effort], text: (i) => `${i.effort} to check` },
]
const frees = (g: Group) => g.items.reduce((n, i) => n + (i.stops ?? 0), 0)
/** These keys only order what stops a calculation. In other sections they are equal for all. */
const inBlockers = (g: Group, value: number) => (g.section === 'blockers' ? value : 0)
export const GROUP_KEYS: Key<Group>[] = [
  { name: 'section', value: (g) => (g.section === 'aside' ? SECTIONS.length : SECTIONS.indexOf(g.section)), text: (g) => `it is under “${SECTION_NAME[g.section]}”` },
  { name: 'severity', value: (g) => inBlockers(g, g.items.some((i) => i.priority === 'critical') ? 0 : 1), text: (g) => (g.items.some((i) => i.priority === 'critical') ? 'critical, whatever its weight' : 'not critical') },
  { name: 'who can settle it', value: (g) => inBlockers(g, g.items.every((i) => i.about?.needsEngineer) ? 1 : 0), text: (g) => (g.items.every((i) => i.about?.needsEngineer) ? 'it needs the structural engineer' : 'you can look for the answer on the drawings') },
  { name: 'bar groups waiting', value: (g) => inBlockers(g, -frees(g)), text: (g) => `${plural(frees(g), 'bar group')} ${frees(g) === 1 ? 'waits' : 'wait'} for it` },
  ...ITEM_KEYS.map((k): Key<Group> => ({ name: k.name, value: (g) => k.value(g.items[0]), text: (g) => k.text(g.items[0]) })),
]

function firstDifference<T>(keys: Key<T>[], a: T, b: T): Key<T> | undefined {
  return keys.find((k) => k.value(a) !== k.value(b))
}
const compare = <T>(keys: Key<T>[], a: T, b: T, idA: string, idB: string) => {
  const k = firstDifference(keys, a, b)
  return k ? (k.value(a) < k.value(b) ? -1 : 1) : idA < idB ? -1 : idA > idB ? 1 : 0
}
export const compareItems = (a: Item, b: Item) => compare(ITEM_KEYS, a, b, a.id, b.id)
export const compareGroups = (a: Group, b: Group) => compare(GROUP_KEYS, a, b, a.items[0].id, b.items[0].id)

export type WhyHere = { reasons: string[]; /** Why it stands before the next one. */ before: { title: string; key: string; text: string } | null; action: string }
/** `all` is the whole list in the recommended order, not the filtered one. */
export function whyHere(all: Group[], id: string): WhyHere {
  const at = all.findIndex((g) => g.id === id)
  const g = all[at], next = all[at + 1]
  const shown = GROUP_KEYS.filter((k) => g.section === 'blockers' ? k.name !== 'missing quantity' && !(k.name === 'severity' && k.value(g)) && !(k.name === 'bar groups waiting' && !k.value(g)) : !['severity', 'who can settle it', 'bar groups waiting', 'missing quantity'].includes(k.name))
  const key = next && firstDifference(GROUP_KEYS, g, next)
  return {
    reasons: shown.map((k) => k.text(g)),
    before: next ? { title: next.title, key: key?.name ?? 'ID', text: key ? `${key.text(g)}. There: ${key.text(next)}` : 'everything is equal, so the ID decides' } : null,
    action: nextAction(g.items[0]),
  }
}

/** One thing to do next, by the kind of doubt. It never names a value. */
export function nextAction(i: Item): string {
  switch (i.kind) {
    case 'task': return i.about?.needsEngineer ? 'Compare the places on the drawings. If they do not settle it, ask the structural engineer or work with a stated assumption.' : i.about?.options.length ? 'Compare the alternatives with the drawing and preview the one you read.' : 'Look for the missing information on the drawing. If it is not there, set it aside or record what you looked at.'
    case 'question': return i.tasks[0]?.current === null ? 'Find the value on the drawing and enter it, or ask for the missing detail.' : 'Read the value on the drawing yourself, then confirm or correct it.'
    case 'recheck': return 'Compare the corrected value with the drawing once more.'
    case 'check': return 'Compare each value with its place on the drawing.'
    case 'link': return 'Find on the plan what this end rests on.'
    case 'link-check': return 'Compare the connections with the plan.'
    case 'members': return 'Count the members on the plan.'
    case 'finding': return i.stopsQuantity ? 'Open the member and complete what is missing.' : 'Compare the members with the plan and correct the wrong record.'
    case 'anomaly': return 'Check the span, the bar count and the bar size of this member.'
  }
}
