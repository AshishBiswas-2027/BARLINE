// What is known about each beam connection. "Not checked by a person" and "not known" are different things, and only a few unknown ones stop a calculation.
import { issueOf, isVerified, type Field, type Link, type Project } from '../model/project.ts'
import { fieldLookup } from '../engine/calculate.ts'
import { evaluate } from './state.ts'

export const CONNECTION_CLASSES = ['missing', 'conflicting', 'assumed', 'inferred', 'known', 'checked'] as const
export type ConnectionClass = (typeof CONNECTION_CLASSES)[number]
export const CONNECTION_NAME: Record<ConnectionClass, string> = { missing: 'Support not known', conflicting: 'Drawings disagree', assumed: 'Assumed length', inferred: 'Inferred from the drawing', known: 'Found, waiting for a check', checked: 'Checked by a person' }
export const CONNECTION_TEXT: Record<ConnectionClass, string> = {
  missing: 'The beam ends on something that has no mark, or that was not found',
  conflicting: 'The support is known, but two printed lengths give different spans',
  assumed: 'The support is known, but its width or the span beside it is not printed and was assumed',
  inferred: 'The support is known. Its width or the span was worked out from nearby dimensions, or fits only loosely',
  known: 'Read from the drawings without a doubt. Nobody has compared it with the plan yet',
  checked: 'A named person compared it with the plan',
}
export type Connection = { link: Link; class: ConnectionClass; /** Without it, some steel has no quantity. */ stopsQuantity: boolean }

const STEEL = new Set<Link['kind']>(['left-support', 'right-support', 'continues-into'])
const cache = new WeakMap<Project, Connection[]>()
/** Every connection that can change steel, with one class each: the most serious that applies. */
export function connectionReport(project: Project): Connection[] {
  let list = cache.get(project)
  if (!list) cache.set(project, (list = classify(project)))
  return list
}
function classify(project: Project): Connection[] {
  const lookup = fieldLookup(project)
  const members = new Map(project.members.map((m) => [m.id, m]))
  const results = new Map(evaluate(project).estimate.members.map((m) => [m.memberId, m]))
  return project.links.filter((l) => STEEL.has(l.kind)).map((link) => {
    const member = members.get(link.from)
    const width = `${link.kind === 'left-support' ? 'left' : 'right'}SupportWidth`
    // A bar that runs on into the next span takes no length from this connection itself.
    const values = link.kind === 'continues-into' || !member ? [] : ['clearSpan', width].flatMap((n): Field[] => { const f = lookup(n, member); return typeof f === 'object' && !isVerified(f) ? [f] : [] })
    const widthId = values.find((f) => f.name === width)?.id
    const stopsQuantity = link.to === null && link.kind !== 'continues-into' && (results.get(link.from)?.unresolved.some((u) => u.input === width || (widthId !== undefined && u.fieldId === widthId)) ?? false)
    const kind: ConnectionClass = isVerified(link) ? 'checked' : link.to === null ? 'missing'
      : values.some((f) => issueOf(f) === 'conflicting-readings') ? 'conflicting'
      : values.some((f) => f.gapFill !== undefined) ? 'assumed'
      : values.some((f) => f.issue !== undefined || f.failedChecks.length > 0) ? 'inferred' : 'known'
    return { link, class: kind, stopsQuantity }
  })
}
export type ConnectionRow = { class: ConnectionClass; links: Link[]; beams: string[]; stops: number }
/** Counted from the project, most serious first. Classes without a connection are left out. */
export function connectionRows(project: Project): ConnectionRow[] {
  const all = connectionReport(project)
  return CONNECTION_CLASSES.flatMap((k) => {
    const own = all.filter((c) => c.class === k)
    return own.length ? [{ class: k, links: own.map((c) => c.link), beams: [...new Set(own.map((c) => c.link.from))], stops: own.filter((c) => c.stopsQuantity).length }] : []
  })
}
