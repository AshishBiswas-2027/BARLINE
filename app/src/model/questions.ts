// Builds review questions from a private list and the finished project. The list names patterns and wording; members, bar
// groups, values, evidence and the records an alternative would change are all found here, so they cannot drift apart.
import { calculate } from '../engine/calculate.ts'
import { byRelevance } from '../review/evidence.ts'
import type { Box, Effect, Field, Group, Option, Project, Question } from './project.ts'

/** gap: filled by an assumption. unknown: no value. doubt: read, but something is unsettled. */
export type FieldPattern = { match: string; only?: 'gap' | 'unknown' | 'doubt'
  /** Only values with a recorded doubt that matches. */
  doubt?: string }
export type GroupPattern = { match: string; only?: 'missing' | 'estimated' }
export type OptionSpec = { label: string; note?: string
  /** Name of a scenario that shows this reading. */
  scenario?: string
  /** Another recorded reading of the values that match. */
  reading?: { match: string; index: number }
  without?: string
  outOfScope?: string[] }
export type QuestionSpec = Omit<Question, 'linkIds' | 'options' | 'memberIds' | 'groupIds' | 'fieldIds' | 'evidence' | 'pages'> & {
  fields?: FieldPattern[]; groups?: GroupPattern[]; members?: string[]; pages?: Question['pages']; options?: OptionSpec[]
  /** Members whose place on the drawing shows the question. */
  show?: string[]
  /** Places that show the thing asked about, with what they show. They come first. */
  boxes?: Box[]
  /** Unknown connections that this question settles, by ID. */
  links?: string[] }

/** More places than this do not help anyone; the count of members is shown anyway. */
const MOST_BOXES = 30
const key = (b: Box) => JSON.stringify([b.source, b.page, b.rect])
const uniqueBoxes = (boxes: Box[]) => [...new Map(boxes.map((b) => [key(b), b])).values()]

/** The records that differ between the project and another reading of it. */
export function effectOf(base: Project, other: Project): Effect {
  const [fields, groups] = [new Map(base.fields.map((f) => [f.id, f])), new Map(base.groups.map((g) => [g.id, g]))]
  const kept = new Set(other.groups.map((g) => g.id))
  return {
    fields: other.fields.flatMap((f) => (typeof f.value === 'number' && fields.has(f.id) && fields.get(f.id)!.value !== f.value ? [{ id: f.id, value: f.value }] : [])),
    groups: other.groups.filter((g) => JSON.stringify(groups.get(g.id)) !== JSON.stringify(g)),
    without: base.groups.filter((g) => !kept.has(g.id)).map((g) => g.id),
  }
}

export function buildQuestions(project: Project, specs: QuestionSpec[], readings: { name: string; change: (p: Project) => Project }[]): Question[] {
  const { members } = calculate(project)
  const results = members.flatMap((m) => m.groups)
  const missing = new Set(results.filter((g) => g.kg === null).map((g) => g.groupId))
  const estimated = new Set(results.filter((g) => g.kg !== null && g.estimated.length).map((g) => g.groupId))
  const fieldFits = (f: Field, only: FieldPattern['only']) => !only || (only === 'gap' ? f.gapFill !== undefined : only === 'unknown' ? f.value === null : f.issue !== undefined || f.failedChecks.length > 0)
  const groupFits = (g: Group, only: GroupPattern['only']) => !only || (only === 'missing' ? missing : estimated).has(g.id)
  const pick = <T extends { id: string }, P extends { match: string }>(list: T[], patterns: P[] | undefined, fits: (x: T, p: P) => boolean) =>
    list.filter((x) => patterns?.some((p) => new RegExp(p.match).test(x.id) && fits(x, p)))

  return specs.map(({ fields: fieldPatterns, groups: groupPatterns, members: named, boxes = [], links: ownLinks = [], show = [], options = [], pages = [], ...q }) => {
    const fields = pick(project.fields, fieldPatterns, (f, p) => fieldFits(f, p.only) && (!p.doubt || f.failedChecks.some((c) => new RegExp(p.doubt!).test(c))))
    const groups = pick(project.groups, groupPatterns, (g, p) => groupFits(g, p.only))
    const [fieldIds, groupIds] = [new Set(fields.map((f) => f.id)), new Set(groups.map((g) => g.id))]
    const users = members.filter((m) => m.groups.some((g) => groupIds.has(g.groupId) || g.inputs.some((i) => fieldIds.has(i.fieldId)) || g.unresolved.some((u) => u.fieldId !== null && fieldIds.has(u.fieldId)))).map((m) => m.memberId)
    const shown = project.members.filter((m) => show.includes(m.id)).flatMap((m) => m.evidence)
    const evidence = byRelevance(project, uniqueBoxes([...boxes, ...fields.flatMap((f) => f.evidence), ...groups.flatMap((g) => g.evidence), ...shown])).slice(0, MOST_BOXES)
    const built = options.map((o, i): Option => {
      const id = `option-${i + 1}`
      const base = { id, label: o.label, ...(o.note ? { note: o.note } : {}) }
      if (o.scenario) {
        const reading = readings.find((r) => r.name === o.scenario)
        if (!reading) throw new Error(`${q.id}: no reading is called "${o.scenario}"`)
        return { ...base, effect: effectOf(project, reading.change(project)) }
      }
      if (o.reading) {
        const { match, index } = o.reading
        return { ...base, effect: { fields: project.fields.flatMap((f) => { const value = f.readings[index]?.value; return new RegExp(match).test(f.id) && typeof value === 'number' ? [{ id: f.id, value }] : [] }), groups: [], without: [] } }
      }
      if (o.without) return { ...base, effect: { fields: [], groups: [], without: project.groups.filter((g) => new RegExp(o.without!).test(g.id)).map((g) => g.id) } }
      if (o.outOfScope) return { ...base, effect: { fields: [], groups: [], without: [], outOfScope: o.outOfScope } }
      return { ...base, effect: null }
    })
    const memberIds = [...new Set([...(named ?? []), ...users])]
    // An unknown support is one question, whether it is asked as a width or as a connection.
    const linkIds = project.links.filter((l) => l.to === null && (ownLinks.includes(l.id) || fieldIds.has(`${l.id.replace(':', '.')}SupportWidth`))).map((l) => l.id)
    return { ...q, ...(linkIds.length ? { linkIds } : {}), options: built, memberIds, groupIds: [...groupIds], fieldIds: [...fieldIds], evidence, pages }
  })
}

/** Bar groups without a mass, or with an estimated one, that no question explains. A complete list leaves none. */
export function unexplained(project: Project): string[] {
  const asked = new Set((project.questions ?? []).flatMap((q) => q.groupIds))
  const fields = new Set((project.questions ?? []).flatMap((q) => q.fieldIds))
  return calculate(project).members.flatMap((m) => m.groups).filter((g) => (g.kg === null || g.estimated.length) && !asked.has(g.groupId) && !g.unresolved.some((u) => u.fieldId !== null && fields.has(u.fieldId)) && !g.inputs.some((i) => fields.has(i.fieldId))).map((g) => g.groupId)
}
