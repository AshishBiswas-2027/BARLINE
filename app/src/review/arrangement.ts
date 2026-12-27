// How the ties inside a column run. The schedule note gives how many there are; only the drawn cross-section shows where they run.
// The answer is a shape the calculator can measure plus the bars on each face. A number alone never settles it.
import type { Field, Group, Project, Question } from '../model/project.ts'
import { innerTieGroups, type Section } from '../model/schedules.ts'
import { setsOf } from './forms.ts'

export type Shape = Section['inner']
export const SHAPES: Record<Shape, { name: string; text: string; sets: number; links: number }> = {
  'end-rings': { name: 'Two rings at the ends, one link', text: 'A closed ring round the two bars at each end of the long face, and one straight link across the middle', sets: 3, links: 1 },
  rings: { name: 'Two crossing rings, one link', text: 'One closed ring round the inner bars of the long face, one round the middle bars of the short face, and one straight link', sets: 3, links: 1 },
  links: { name: 'Two crossing links', text: 'No inner ring. One straight link each way through the middle bars', sets: 1, links: 2 },
}
export type Choice = { inner: Shape; long: number; short: number }
export type Offer = { inner: Shape; /** Bars on the long and the short face, corners included, that add up to the bars of the schedule. */ faces: { long: number; short: number }[]; /** Why this shape cannot be used here. */ blocked: string | null }
export type Arrangement = { typeId: string; ok: true; bars: number; note: { sets: number; links: number } | null; offers: Offer[]; missing: string[] } | { typeId: string; ok: false; reason: string; missing: string[] }

const bare = (typeId: string) => typeId.replace(/^type:/, '')
/** The arrangement this question asks for: a column type whose inner ties have no measuring rule. null: the question is about something else. */
export function arrangementOf(project: Project, q: Pick<Question, 'groupIds' | 'unsupported'>): Arrangement | null {
  const columns = new Set(project.types.filter((t) => t.kind === 'column').map((t) => t.id))
  const open = project.groups.filter((g) => q.groupIds.includes(g.id) && !g.rule && !g.countedIn && columns.has(g.owner))
  if (!open.length) return null
  const typeId = open[0].owner, name = bare(typeId), missing = open.map((g) => g.id)
  const no = (reason: string): Arrangement => ({ typeId, ok: false, reason, missing })
  if (q.unsupported) return no(q.unsupported)
  if (new Set(open.map((g) => g.owner)).size > 1) return no('Several column types wait here. Each needs its own answer')
  const own = (n: string) => project.fields.find((f) => f.owner === typeId && f.name === n)
  if (own('sectionDiameter')) return no(`${name} is a round column. The calculator measures its round outer tie and straight links across it, but this form sets out ties inside rectangular columns only`)
  if (typeof own('width')?.value !== 'number' || typeof own('depth')?.value !== 'number') return no(`The section size of ${name} is not known, so no tie inside it can be measured`)
  const outer = project.groups.find((g) => g.owner === typeId && g.rule?.diameter === 'tieDiameter')
  if (!outer || typeof own('tieDiameter')?.value !== 'number') return no(`The outer tie of ${name} is not measured yet. Settle its size and spacing first`)
  const counts = project.groups.filter((g) => g.owner === typeId && g.rule?.count.by === 'number').map((g) => project.fields.find((f) => f.owner === g.id && f.name === 'count')?.value)
  if (!counts.length || counts.some((n) => typeof n !== 'number')) return no(`The number of main bars of ${name} is not known`)
  const bars = (counts as number[]).reduce((a, b) => a + b, 0)
  const note = setsOf(own('ringSets')?.value ?? null)
  const offers = (Object.keys(SHAPES) as Shape[]).map((inner): Offer => {
    const s = SHAPES[inner]
    // Every bar stands on a face, and the four corners belong to two faces each.
    const faces = Array.from({ length: 12 }, (_, i) => i + 2).map((short) => ({ short, long: (bars + 4) / 2 - short })).filter((f) => Number.isInteger(f.long) && f.short >= 3 && f.long >= (inner === 'links' ? 3 : 5) && f.long <= 20)
    const blocked = note && (note.sets !== s.sets || note.links !== s.links) ? `The schedule asks for ${note.sets} closed ${note.sets === 1 ? 'set' : 'sets'} and ${note.links} ${note.links === 1 ? 'link' : 'links'}; this shape has ${s.sets} and ${s.links}` : !faces.length ? `The ${bars} main bars of the schedule cannot stand on four faces in this shape` : null
    return { inner, faces, blocked }
  })
  return { typeId, ok: true, bars, note, offers, missing }
}

/** The bar groups and the value that take the place of the unmeasured ones. Refused when shape, bars and schedule do not fit together. */
export function arrangedGroups(project: Project, a: Arrangement, c: Choice, assumed: string | null): { groups: Group[]; fields: Field[]; gone: string[] } {
  if (!a.ok) throw new Error(a.reason)
  const offer = a.offers.find((o) => o.inner === c.inner)
  if (!offer || offer.blocked) throw new Error(offer?.blocked ?? 'Choose one of the shapes')
  if (!offer.faces.some((f) => f.long === c.long && f.short === c.short)) throw new Error(`These bars on the faces do not add up to the ${a.bars} main bars of the schedule`)
  const own = (n: string) => project.fields.find((f) => f.owner === a.typeId && f.name === n)!
  const outer = project.groups.find((g) => g.owner === a.typeId && g.rule?.diameter === 'tieDiameter')!
  const zones = (outer.rule!.count as { by: 'spacing'; zones: Parameters<typeof innerTieGroups>[3] }).zones
  const old = project.groups.find((g) => g.id === a.missing[0])!
  const groups = innerTieGroups(a.typeId, { ...c, evidence: [] }, [own('width').value as number, own('depth').value as number], zones, own('tieDiameter').value as number, old.evidence)
    .map((g) => (assumed ? { ...g, rule: { ...g.rule!, estimate: assumed, estimateSupport: 'untestable' as const } } : g))
  const main = project.groups.filter((g) => g.owner === a.typeId && g.rule?.count.by === 'number').map((g) => project.fields.find((f) => f.owner === g.id && f.name === 'diameter')!).sort((x, y) => (y.value as number) - (x.value as number))[0]
  return { groups, fields: own('mainDiameter') ? [] : [{ ...main, id: `${a.typeId}.mainDiameter`, owner: a.typeId, name: 'mainDiameter' }], gone: a.missing }
}
