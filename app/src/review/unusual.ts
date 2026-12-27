// Beams that carry much more or less steel than others of their size, with what this project shows about the reason.
// The facts are for the reviewer. They never remove the flag: a plausible reason does not prove that a value was read correctly.
import { fieldLookup, type MemberResult } from '../engine/calculate.ts'
import { isVerified, type Member, type Project } from '../model/project.ts'
import { evaluate } from './state.ts'

/** How far apart two like members may be before a person should look. A reading aid, not a design limit. */
export const UNUSUAL = 1.6
export const FEWEST_PEERS = 5
export type Unusual = { memberId: string; times: number; peers: number; /** kg for each metre of clear span: this beam, and the middle value of its group. */ kgPerM: number; middleKgPerM: number; /** Facts of this project that can cause such a difference. */ facts: string[]; /** False: nothing found here makes the difference smaller. */ explained: boolean }

const middleOf = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
const x = (n: number) => `${n.toFixed(1)} times`
/** Beams with one section size. compared false: too few of them, so there is no middle value to hold a beam against. */
export type PeerGroup = { widthMm: number; depthMm: number; memberIds: string[]; compared: boolean; middleKgPerM: number | null }
/** left: beams whose steel or size is not complete, so they stand in no group. */
type Compared = { unusual: Unusual[] | null; groups: PeerGroup[]; left: string[] }
const cache = new WeakMap<Project, Compared>()
function compared(project: Project): Compared {
  let c = cache.get(project)
  if (!c) cache.set(project, (c = find(project)))
  return c
}
export const beamPeers = (project: Project): Omit<Compared, 'unusual'> => compared(project)

/** Beams with one section size, compared by kg per metre of clear span. Only finished beams count. null: too few to compare. */
export const unusualSpans = (project: Project): Unusual[] | null => compared(project).unusual
function find(project: Project): Compared {
  const lookup = fieldLookup(project)
  const number = (m: Member, name: string) => { const f = lookup(name, m); return typeof f === 'object' && typeof f.value === 'number' ? f.value : null }
  const results = new Map(evaluate(project).estimate.members.filter((m) => m.complete).map((m) => [m.memberId, m]))
  const rules = new Map(project.groups.map((g) => [g.id, g.rule]))
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  /** Long bars outside the clear span: in the supports, and in the next span where a bar runs on. */
  const beyond = (m: MemberResult, span: number) => m.groups.reduce((kg, g) => (g.kg === null || g.countedIn || rules.get(g.groupId)?.count.by !== 'number' ? kg : kg + (Math.max(0, g.cutLengthMm! - span) / g.cutLengthMm!) * g.kg), 0)
  const sizes = new Map<string, { m: MemberResult; span: number; rate: number; inside: number }[]>()
  for (const m of project.members) if (m.kind === 'beam' && results.has(m.id)) {
    const [w, d, span] = ['width', 'depth', 'clearSpan'].map((n) => number(m, n))
    if (!w || !d || !span) continue
    const r = results.get(m.id)!
    sizes.set(`${w}x${d}`, [...(sizes.get(`${w}x${d}`) ?? []), { m: r, span, rate: r.knownKg / span, inside: (r.knownKg - beyond(r, span)) / span }])
  }
  const inGroup = new Set([...sizes.values()].flatMap((g) => g.map((b) => b.m.memberId)))
  const left = project.members.filter((m) => m.kind === 'beam' && m.inScope && !inGroup.has(m.id)).map((m) => m.id)
  const groups = [...sizes].map(([size, g]): PeerGroup => {
    const [widthMm, depthMm] = size.split('x').map(Number)
    const enough = g.length >= FEWEST_PEERS
    return { widthMm, depthMm, memberIds: g.map((b) => b.m.memberId), compared: enough, middleKgPerM: enough ? middleOf(g.map((b) => b.rate)) * 1000 : null }
  })
  const enough = [...sizes.values()].filter((g) => g.length >= FEWEST_PEERS)
  if (!enough.length) return { unusual: null, groups, left }
  const unusual = enough.flatMap((g) => {
    const [rate, inside, span] = [middleOf(g.map((b) => b.rate)), middleOf(g.map((b) => b.inside)), middleOf(g.map((b) => b.span))]
    return g.flatMap((b): Unusual[] => {
      const times = b.rate / rate
      if (times <= UNUSUAL && times >= 1 / UNUSUAL) return []
      const facts: string[] = []
      const [length, within] = [b.span / span, b.inside / inside]
      const high = times > 1
      const shareOut = beyond(b.m, b.span) / b.m.knownKg
      // Bending grows with the span, so length explains a difference only in the direction it works.
      const long = high ? length > 1.15 : length < 0.85
      if (length < 0.85) facts.push(`Short: its clear span is ${x(length)} the middle one. ${high ? 'The steel inside its supports is spread over less length' : 'Bending is smaller in a short span'}`)
      if (length > 1.15) facts.push(`Long: its clear span is ${x(length)} the middle one. ${high ? 'Bending grows faster than the span, so a long beam needs more steel for each metre' : 'A long beam would normally need more steel, not less'}`)
      if (shareOut > 0.25) facts.push(`${Math.round(shareOut * 100)}% of its steel lies beyond the clear span, in the supports or in the next span`)
      const settles = high && within <= UNUSUAL && shareOut > 0.1
      if (high) facts.push(settles ? `Without that steel it is ${x(within)} the middle value, inside the usual range` : `Even without the steel beyond its clear span it is ${x(within)} the middle value`)
      if (b.m.estimatedKg > 0) facts.push(`${Math.round((b.m.estimatedKg / b.m.knownKg) * 100)}% of its steel is estimated`)
      const doubtful = new Set(b.m.groups.flatMap((r) => r.inputs).filter((i) => { const f = fields.get(i.fieldId); return f && !isVerified(f) && f.issue !== undefined }).map((i) => i.fieldId)).size
      if (doubtful) facts.push(`${doubtful} of the values it uses ${doubtful === 1 ? 'is' : 'are'} marked doubtful`)
      return [{ memberId: b.m.memberId, times, peers: g.length - 1, kgPerM: b.rate * 1000, middleKgPerM: rate * 1000, facts, explained: settles || long }]
    })
  }).sort((a, b) => Number(a.explained) - Number(b.explained) || Math.abs(Math.log(b.times)) - Math.abs(Math.log(a.times)))
  return { unusual, groups, left }
}
