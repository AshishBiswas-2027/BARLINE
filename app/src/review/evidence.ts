// Says what each marked place shows, and puts the places that can answer the question first.
import type { Box, Project } from '../model/project.ts'
import { label, ownerLabel } from './labels.ts'

const key = (b: Box) => `${b.source}|${b.page}|${b.rect.join()}`
type Purpose = { text: string; rank: number }
const cache = new WeakMap<Project, Map<string, Purpose>>()
function purposes(project: Project): Map<string, Purpose> {
  let all = cache.get(project)
  if (all) return all
  cache.set(project, (all = new Map()))
  const roleOf = new Map(project.groups.map((g) => [g.id, g]))
  const names = new Map<string, { names: Set<string>; owner: string; value: boolean }>()
  for (const f of project.fields) for (const b of f.evidence) {
    const at = names.get(key(b))
    if (at) { at.names.add(f.name); at.value ||= b.role === 'value' } else names.set(key(b), { names: new Set([f.name]), owner: f.owner, value: b.role === 'value' })
  }
  for (const m of project.members) for (const b of m.evidence) all.set(key(b), { text: `${m.id} on the plan`, rank: 4 })
  for (const g of project.groups) for (const b of g.evidence) all.set(key(b), { text: `Note for ${g.role.toLowerCase()}`, rank: 2 })
  for (const [k, n] of names) {
    const g = roleOf.get(n.owner)
    // One note often gives several values, such as a bar size and a spacing.
    const what = n.names.size === 1 ? label([...n.names][0]) : g ? `Bar note: ${g.role.toLowerCase()}` : `Note with ${n.names.size} values`
    all.set(k, { text: n.value ? `${what}, ${g ? ownerLabel(project, g.owner) : ownerLabel(project, n.owner)}` : `Related to ${what.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`, rank: n.value ? 1 : 3 })
  }
  return all
}
export const purposeOf = (project: Project, b: Box): string => b.purpose ?? purposes(project).get(key(b))?.text ?? (b.role === 'value' ? 'Marked value' : 'Related note')
/** 0 shows the thing asked about, 4 only shows where the member stands. */
export const relevanceOf = (project: Project, b: Box): number => (b.purpose ? 0 : purposes(project).get(key(b))?.rank ?? 3)
/** The place that answers the question first; a place on the plan, which only says where the member stands, last. */
export const byRelevance = (project: Project, boxes: Box[]): Box[] => boxes.map((b, i) => ({ b, i, r: relevanceOf(project, b) })).sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.b)
