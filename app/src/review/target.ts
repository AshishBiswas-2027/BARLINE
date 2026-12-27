// Keeps the answer, the drawing and the record on one and the same detail. Adapted from the file supplied with P011H2.
// Three targets are built separately: what is selected, what the open form edits, and what the drawing really shows after it was
// rendered. An answer that rests on the drawing is only accepted while all three agree. Agreement does not prove that the place was
// recorded correctly; it only rules out that a value is saved while another one is on screen.
import { typeChain, type Box, type Field, type Project } from '../model/project.ts'

export type Target = Readonly<{
  project: string; revision: number; decision: string; question: string
  /** The members that use the values. */
  member: string
  /** The bar group, type or member that owns the values. */
  group: string
  /** The values the answer sets. */
  input: string
  source: string; sheet: string; mark: string
  /** Goes up each time another detail is chosen, so a drawing or form that is still catching up cannot pass. */
  generation: number
}>
/** What the viewer reports once a picture is complete. It carries the request it was drawn for, not the present one. */
export type Look = { state: 'loading' | 'drawn' | 'missing' | 'different' | 'failed'; source: string; page: number; /** The highlighted place inside the window. */ mark: string | null; about: About | null }
export type About = Pick<Target, 'project' | 'revision' | 'decision' | 'question' | 'generation'>
export type ViewState = Readonly<{ selection: Target; form: Target; rendered: Target | null; pdfMatches: boolean; mode: 'target' | 'context' | 'comparison' | 'loading' | 'unavailable' }>

const WORK = ['project', 'decision', 'question', 'member', 'group', 'input'] as const
const PLACE = ['source', 'sheet', 'mark'] as const
const same = (a: Target | null, b: Target | null, keys: readonly (keyof Target)[]) =>
  !!a && !!b && [a, b].every((t) => Number.isSafeInteger(t.generation) && t.generation >= 0 && Number.isSafeInteger(t.revision) && t.revision >= 0) &&
  a.generation === b.generation && a.revision === b.revision && keys.every((k) => typeof a[k] === 'string' && (a[k] as string).trim() !== '' && a[k] === b[k])
export const sameTarget = (a: Target | null, b: Target | null) => same(a, b, [...WORK, ...PLACE])
/** The same values of the same members, whatever the drawing shows. Enough for a stated assumption, never for a drawing reading. */
export const sameWork = (a: Target | null, b: Target | null) => same(a, b, WORK)

export const GATE = {
  file: 'Attach the matching drawing to check this value.', loading: 'Opening this detail…', away: 'Return to the highlighted detail for this value.',
  mixed: 'The answer and the drawing refer to different details. Open the question again.', stale: 'This preview is out of date. Preview the change again.',
}
/** Why a drawing-backed answer cannot be taken now. null: everything shows the same detail. */
export function answerGate(s: ViewState, preview?: Target | null): string | null {
  if (!s.pdfMatches) return GATE.file
  if (s.mode === 'loading') return GATE.loading
  if (s.mode !== 'target' || !sameTarget(s.selection, s.rendered)) return GATE.away
  if (!sameTarget(s.selection, s.form)) return GATE.mixed
  if (preview !== undefined && !sameTarget(s.selection, preview)) return GATE.stale
  return null
}
/** For saving: a missing preview is never enough. */
export const commitGate = (s: ViewState, preview: Target | null | undefined) => answerGate(s, preview ?? null)
/** For an answer that is stated as an assumption: no drawing is needed, but it must still be the selected values and a current preview. */
export const assumptionGate = (selection: Target, form: Target, preview: Target | null | undefined): string | null =>
  !sameWork(selection, form) ? GATE.mixed : !sameWork(selection, preview ?? null) ? GATE.stale : null

export const markKey = (b: Pick<Box, 'source' | 'page' | 'rect'>) => JSON.stringify([b.source, b.page, b.rect])
export const exactPlaces = (f: Pick<Field, 'evidence'>) => f.evidence.filter((b) => b.role === 'value')

/** Members that use the values of an owner: a type, a bar group, or one member. */
export function membersOf(project: Project, owner: string): string[] {
  const holder = project.groups.find((g) => g.id === owner)?.owner ?? owner
  return project.members.filter((m) => m.inScope && (m.id === holder || typeChain(project, m.typeId).includes(holder))).map((m) => m.id)
}

/** One thing to answer: the values that one note gives for one group of bars. */
export type Step = { id: string; owner: string; fieldIds: string[]; memberIds: string[]; /** Its exact place. null: not recorded. */ mark: Box | null; /** Places that belong to the same bars or members, but do not show the value itself. */ near: Box[]; /** Some value is still unknown. */ open: boolean }
/** Splits the values of a question by owner and by place, unanswered ones first. Values of two notes never share a step. */
export function stepsOf(project: Project, fieldIds: string[]): Step[] {
  const byId = new Map(project.fields.map((f) => [f.id, f]))
  const steps = new Map<string, Step>()
  for (const id of fieldIds) {
    const f = byId.get(id)
    if (!f) continue
    const mark = exactPlaces(f)[0] ?? null
    const key = `${f.owner}|${mark ? markKey(mark) : ''}`
    const step = steps.get(key) ?? { id: key, owner: f.owner, fieldIds: [], memberIds: membersOf(project, f.owner), mark, near: [], open: false }
    step.fieldIds.push(id)
    step.open ||= f.value === null
    const group = project.groups.find((g) => g.id === f.owner)
    const siblings = project.fields.filter((x) => x.owner === f.owner).flatMap((x) => x.evidence)
    for (const b of [...f.evidence, ...(group?.evidence ?? []), ...siblings]) if (!step.near.some((n) => markKey(n) === markKey(b)) && !(mark && markKey(mark) === markKey(b))) step.near.push(b)
    steps.set(key, step)
  }
  return [...steps.values()].sort((a, b) => Number(b.open) - Number(a.open))
}

/** The target of some values, from their own records. `wanted` picks one of several recorded places; a place that is not theirs is not taken. */
export function targetOf(project: Project, about: About, fieldIds: string[], wanted?: string | null): Target {
  const fields = fieldIds.map((id) => project.fields.find((f) => f.id === id)!)
  // Only a place that carries every one of these values can answer them together.
  const [first, ...rest] = fields
  const places = first ? exactPlaces(first).filter((b) => rest.every((f) => exactPlaces(f).some((x) => markKey(x) === markKey(b)))) : []
  const place = places.find((b) => markKey(b) === wanted) ?? places[0]
  const owners = [...new Set(fields.map((f) => f.owner))]
  return { ...about, member: owners.flatMap((o) => membersOf(project, o)).join('\n') || 'none', group: owners.join('\n'), input: fieldIds.join('\n'), source: place?.source ?? '', sheet: place ? String(place.page) : '', mark: place ? markKey(place) : '' }
}
/** What the drawing shows, looked up from the place itself: which values are recorded there, and whose they are. */
export function shownTarget(project: Project, look: Look | null, wanted: Target): Target | null {
  if (look?.state !== 'drawn' || !look.mark || !look.about) return null
  const here = project.fields.filter((f) => exactPlaces(f).some((b) => markKey(b) === look.mark))
  const asked = here.filter((f) => wanted.input.split('\n').includes(f.id))
  const found = asked.length ? asked : here
  if (!found.length) return null
  const owners = [...new Set(found.map((f) => f.owner))]
  const order = wanted.input.split('\n')
  return { ...look.about, member: owners.flatMap((o) => membersOf(project, o)).join('\n') || 'none', group: owners.join('\n'), input: found.map((f) => f.id).sort((a, b) => order.indexOf(a) - order.indexOf(b)).join('\n'), source: look.source, sheet: String(look.page), mark: look.mark }
}
/** For a decision about several places at once: one of its own places, or one of its sheets, has to be on screen. */
export function viewGate(look: Look | null, about: About, places: string[]): string | null {
  if (!look || look.state === 'loading') return GATE.loading
  if (look.state !== 'drawn') return GATE.file
  if (look.about?.generation !== about.generation || look.about.revision !== about.revision || look.about.decision !== about.decision) return GATE.loading
  return !places.length || (look.mark !== null && places.includes(look.mark)) ? null : 'Return to one of the marked places of this question.'
}
