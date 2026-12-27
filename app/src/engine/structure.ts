// Checks how members connect, and looks for steel counted twice. It reports; it never repairs.
import type { Link, Member, Project } from '../model/project.ts'
import { isVerified } from '../model/project.ts'
import { groupIndex, groupsOf } from './calculate.ts'

export type StructureFinding = {
  id: string
  kind: 'duplicate-member' | 'duplicate-steel' | 'wrong-connection' | 'unknown-connection'
  /** Blocking findings stop approval of the members named. */
  blocking: boolean
  memberIds: string[]
  message: string
}

/** The wall or beam a beam rests on may be outside the estimate, so only a known wrong kind is an error. */
const ALLOWED: Record<Exclude<Link['kind'], 'on-grid'>, [from: Member['kind'], to: Member['kind'][]]> = {
  'supports': ['footing', ['column']],
  'left-support': ['beam', ['column', 'beam']],
  'right-support': ['beam', ['column', 'beam']],
  'continues-into': ['beam', ['beam']],
}
/** These change bar lengths or double counting, so approval needs them checked. */
const AFFECTS_STEEL = new Set<Link['kind']>(['left-support', 'right-support', 'continues-into'])

/** The links a member's own steel depends on. A beam resting on a column does not change the column. */
export const steelLinks = (project: Project, memberId: string) =>
  project.links.filter((l) => AFFECTS_STEEL.has(l.kind) && (l.from === memberId || (l.kind === 'continues-into' && l.to === memberId)))

/** Links seen from either end, so a column can find its footing. */
export function connections(project: Project, memberId: string) {
  return project.links.filter((l) => l.from === memberId || (l.kind !== 'on-grid' && l.to === memberId))
    .map((link) => ({ link, other: link.from === memberId ? link.to : link.from, incoming: link.from !== memberId }))
}

export function checkStructure(project: Project): StructureFinding[] {
  const findings: StructureFinding[] = []
  const add = (kind: StructureFinding['kind'], key: string, blocking: boolean, memberIds: string[], message: string) =>
    findings.push({ id: `${kind}:${key}`, kind, blocking, memberIds, message })
  const inScope = project.members.filter((m) => m.inScope)
  const kindOf = new Map(project.members.map((m) => [m.id, m.kind]))

  const places = new Map<string, Member[]>()
  for (const m of inScope) if (m.place.trim()) {
    const key = `${m.kind} at ${m.place.trim()}`
    places.set(key, [...(places.get(key) ?? []), m])
  }
  for (const [key, list] of places) if (list.length > 1) add('duplicate-member', key, true, list.map((m) => m.id), `${list.length} members recorded as ${key}`)

  const seen = new Set<string>()
  for (const l of project.links) {
    const ends = [l.from, ...(l.to !== null && kindOf.has(l.to) ? [l.to] : [])]
    const once = l.kind === 'left-support' || l.kind === 'right-support' ? `${l.kind}|${l.from}` : `${l.kind}|${l.from}|${l.to}`
    if (seen.has(once)) add('wrong-connection', l.id, true, ends, `${l.from} has more than one record for ${l.kind}`)
    seen.add(once)
    if (l.kind !== 'on-grid') {
      const [from, to] = ALLOWED[l.kind]
      if (l.from === l.to || kindOf.get(l.from) !== from || (l.to !== null && !to.includes(kindOf.get(l.to)!))) {
        add('wrong-connection', `${l.id}:kind`, true, ends, `${l.kind} cannot join ${l.from} to ${l.to ?? 'an unknown member'}`)
      }
    }
    if (l.kind === 'left-support' && l.to !== null && project.links.some((r) => r.kind === 'right-support' && r.from === l.from && r.to === l.to)) {
      add('wrong-connection', `${l.id}:both-ends`, true, [l.from], `${l.from} has ${l.to} as its support at both ends`)
    }
    if (!isVerified(l)) add('unknown-connection', l.id, AFFECTS_STEEL.has(l.kind), [l.from], l.to === null ? `${l.from}: ${l.kind} is not known` : `${l.from}: ${l.kind} ${l.to} is not checked`)
  }

  const groups = new Map(project.groups.map((g) => [g.id, g]))
  const index = groupIndex(project)
  const byId = new Map(project.members.map((m) => [m.id, m]))
  const follows = (a: string, b: string) => project.links.some((l) => l.kind === 'continues-into' && ((l.from === a && l.to === b) || (l.from === b && l.to === a)))
  /** Spans joined through any number of continues-into links. */
  const joined = (a: string, b: string) => {
    const reached = new Set([a])
    for (const id of reached) for (const m of project.members) if (follows(id, m.id)) reached.add(m.id)
    return reached.has(b)
  }
  for (const m of inScope) {
    const mine = groupsOf(project, m, index)
    const roles = new Set<string>()
    for (const g of mine) {
      if (roles.has(g.role)) add('duplicate-steel', `${m.id}:${g.id}`, true, [m.id], `${m.id} has two groups called ${g.role}`)
      roles.add(g.role)
      if (g.countedIn) {
        const target = groups.get(g.countedIn)
        if (!target || target.countedIn || !target.rule || !inScope.some((x) => x.id === target.owner) || !joined(m.id, target.owner)) {
          add('duplicate-steel', `${m.id}:${g.id}:target`, true, [m.id], `${m.id} ${g.role} is said to be measured in ${g.countedIn}, but that group is not on a connected member`)
        }
      }
      // A bar that runs through another member's span must be marked there as already measured.
      // Using a support's own width or depth is not running through it.
      const through = new Set((g.rule?.cut ?? []).filter((p) => p.input !== 'width' && p.input !== 'depth').map((p) => p.of).filter((x): x is string => x !== undefined && x !== m.id))
      for (const id of through) {
        const other = byId.get(id)
        if (other && groupsOf(project, other, index).some((x) => x.role === g.role && x.countedIn !== g.id)) {
          add('duplicate-steel', `${m.id}:${g.id}:${id}`, true, [m.id, id], `${m.id} ${g.role} runs through ${id}, which also measures ${g.role}`)
        }
      }
    }
  }
  return findings
}
