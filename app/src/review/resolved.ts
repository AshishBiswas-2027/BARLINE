// What was decided, by whom and when, and whether it still stands. Read from the history and the present records; nothing is stored here.
import { judgedUnusual } from './judgement.ts'
import { unusualSpans } from './unusual.ts'
import { isClosed, isVerified, type Field, type Link, type Project, type Question } from '../model/project.ts'
import { approvalBlockers, type Revision, type ReviewState } from './state.ts'
import { isRoutine, reviewGroups, SECTION_NAME, type Section } from './groups.ts'
import { label, ownerLabel } from './labels.ts'
import { linkTitle, type Item } from './queue.ts'

/**
 * settled: it still stands. waiting: answered, but a value it entered still needs its check. reopened: it was settled and is open again.
 * changed: the answer is still recorded, but something it was given for changed later.
 */
export type Standing = 'settled' | 'waiting' | 'reopened' | 'changed'
export type Decision = {
  id: string
  title: string
  outcome: string
  by: string
  at: string
  note: string
  /** null: it was already in the project file. */
  revision: number | null
  standing: Standing
  /** Why it does not simply stand. */
  why?: string
  /** What the evidence screen opens. */
  target?: string
}

type Rec = Field | Link | Question
type ListName = 'fields' | 'links' | 'questions'
const done = (list: ListName, r: Rec) => (list === 'questions' ? isClosed(r as Question) : isVerified(r as Field))
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const DID: Record<Revision['action'], string> = { correct: 'a correction', verify: 'a check', 'cross-check': 'an automatic comparison', 'set-aside': 'setting it aside', link: 'a new connection', approve: 'an approval', 'member-list': 'the member list', recheck: 'a recalculation', question: 'an answer', undo: 'an undo', judge: 'a judgement' }
const reopenedBy = (r: Revision | undefined) => (r ? `Open again since change ${r.id}, ${DID[r.action]}` : 'Open again')
const nameOf = (project: Project, list: ListName, r: Rec) =>
  list === 'questions' ? (r as Question).title : list === 'links' ? linkTitle(r as Link) : `${label((r as Field).name)}, ${ownerLabel(project, (r as Field).owner)}`

type Track = { list: ListName; id: string; settled: { revision: Revision | null; record: Rec } | null; /** The first change after it that opened it again. */ broken?: Revision; corrected?: Revision }

const cache = new WeakMap<ReviewState, Decision[]>()
/** One row for each decision, open ones first, then the newest. A value checked twice stands with its latest check only. */
export function decisions(state: ReviewState): Decision[] {
  let list = cache.get(state)
  if (!list) cache.set(state, (list = collect(state)))
  return list
}
function collect(state: ReviewState): Decision[] {
  const { project, revisions } = state
  const tracks = new Map<string, Track>()
  const track = (list: ListName, id: string) => { const key = `${list}|${id}`; let t = tracks.get(key); if (!t) tracks.set(key, (t = { list, id, settled: null })); return t }
  for (const list of ['fields', 'links', 'questions'] as const) for (const r of (project[list] ?? []) as Rec[]) if (done(list, r)) track(list, r.id).settled = { revision: null, record: r }
  const seen = new Set<string>()
  for (const r of revisions) for (const c of r.changes) if (c.list === 'fields' || c.list === 'links' || c.list === 'questions') {
    const t = track(c.list, (c.after ?? c.before)!.id)
    // The first change of a record tells how it stood in the file.
    if (!seen.has(`${c.list}|${t.id}`)) { seen.add(`${c.list}|${t.id}`); t.settled = c.before && done(c.list, c.before) ? { revision: null, record: c.before } : null }
    if (c.after && done(c.list, c.after)) { t.settled = { revision: r, record: c.after }; t.broken = undefined }
    else if (t.settled) t.broken ??= r
    if (c.list === 'fields') t.corrected = c.after?.status === 'corrected' ? (r.action === 'undo' ? t.corrected ?? r : r) : undefined
  }

  const now = { fields: new Map<string, Rec>(project.fields.map((f) => [f.id, f])), links: new Map<string, Rec>(project.links.map((l) => [l.id, l])), questions: new Map<string, Rec>((project.questions ?? []).map((q) => [q.id, q])) }
  const rows: Decision[] = []
  const folded = new Set<string>()
  for (const t of tracks.values()) if (t.list === 'questions' && t.settled && now.questions.has(t.id)) {
    const q = t.settled.record as Question, a = q.resolution!, at = t.settled.revision
    const own = new Set(q.fieldIds), bars = new Set(q.groupIds)
    const closed = isClosed(now.questions.get(t.id) as Question)
    for (const x of tracks.values()) if (x.list === 'fields' && own.has(x.id) && at && (x.settled?.revision === at ? x.broken === t.broken : !x.settled && x.corrected === at)) folded.add(`fields|${x.id}`)
    const openValues = q.fieldIds.map((id) => now.fields.get(id) as Field | undefined).filter((f): f is Field => !!f && !isVerified(f))
    const later = closed ? revisions.slice(at?.id ?? 0).find((r) => r.changes.some((c) => (c.list === 'fields' && own.has((c.after ?? c.before)!.id) && openValues.some((f) => f.id === (c.after ?? c.before)!.id)) || (c.list === 'groups' && bars.has((c.after ?? c.before)!.id) && JSON.stringify(c.before) !== JSON.stringify(c.after)))) : undefined
    const standing: Standing = !closed ? 'reopened' : later ? 'changed' : openValues.length ? 'waiting' : 'settled'
    rows.push({
      id: `question:${t.id}`, title: q.title, by: a.by, at: a.at, note: a.note, revision: at?.id ?? null, target: t.id, standing,
      outcome: `${q.status === 'CONFIRMED' ? 'Present reading accepted' : a.option ? `Changed to: ${q.options.find((o) => o.id === a.option)?.label ?? 'another reading'}` : 'Answered'}${a.basis === 'assumption' ? ', as an assumption' : ''}`,
      ...(standing === 'reopened' ? { why: reopenedBy(t.broken) } : standing === 'changed' ? { why: `Change ${later!.id} altered what it was given for. The answer is still recorded: see whether it still holds` } : standing === 'waiting' ? { why: `${plural(openValues.length, 'value')} still ${openValues.length === 1 ? 'needs' : 'need'} a check` } : {}),
    })
  }
  // Values and connections checked in one step are one decision.
  const steps = new Map<string, { tracks: Track[]; standing: Standing }>()
  for (const [key, t] of tracks) {
    const record = t.list === 'questions' ? undefined : now[t.list].get(t.id)
    if (!record || folded.has(key)) continue
    const standing = done(t.list, record) ? 'settled' : t.settled ? 'reopened' : t.corrected ? 'waiting' : null
    if (!standing) continue
    const check = t.settled && (t.settled.record as Field).check
    const from = standing === 'waiting' ? `r${t.corrected!.id}` : t.settled!.revision ? `r${t.settled!.revision.id}` : `file|${check?.by}|${check?.at}`
    const step = `${from}|${standing}|${standing === 'reopened' ? t.broken?.id : ''}`
    const s = steps.get(step)
    if (s) s.tracks.push(t); else steps.set(step, { tracks: [t], standing })
  }
  for (const [id, { tracks: list, standing }] of steps) {
    const t = list[0]
    const names = list.map((x) => nameOf(project, x.list, now[x.list].get(x.id)!))
    const check = standing === 'waiting' ? null : (t.settled!.record as Field).check!
    const r = standing === 'waiting' ? t.corrected! : t.settled!.revision
    rows.push({
      id, title: names.length > 2 ? `${names[0]}, and ${names.length - 1} more` : names.join('; '), by: check?.by ?? r!.by, at: check?.at ?? r!.at, note: check ? check.note : r!.reason, revision: r?.id ?? null, target: t.id, standing,
      outcome: standing === 'waiting' ? 'Corrected' : check!.basis === 'assumption' ? 'Assumption accepted' : 'Compared with the drawing',
      ...(standing === 'reopened' ? { why: reopenedBy(t.broken) } : standing === 'waiting' ? { why: 'The new value still needs its check' } : {}),
    })
  }

  const listed = revisions.filter((r) => r.action === 'member-list').at(-1)
  if (listed) rows.push({ id: 'members', title: 'Member list', outcome: 'Confirmed as complete', by: listed.by, at: listed.at, note: listed.reason, revision: listed.id, target: 'members', standing: state.memberList ? 'settled' : 'reopened', ...(state.memberList ? {} : { why: reopenedBy(revisions.slice(listed.id).find((r) => r.changes.some((c) => c.list === 'members'))) }) })

  const odd = new Map((unusualSpans(state.project) ?? []).map((u) => [u.memberId, u]))
  for (const j of state.judged ?? []) {
    const u = odd.get(j.memberId), holds = !u || judgedUnusual(state, u)!.holds
    rows.push({ id: `judge:${j.memberId}`, title: `Unusual steel of ${j.memberId}`, outcome: 'Accepted as right', by: j.by, at: j.at, note: j.reason, revision: j.revision, ...(holds ? {} : { target: `unusual:${j.memberId}`, why: 'Something it rests on has changed since' }), standing: holds ? 'settled' : 'reopened' })
  }

  const lastApproval = new Map<string, Revision>()
  for (const r of revisions) for (const id of r.approved) lastApproval.set(id, r)
  const given = new Map(state.approvals.map((a) => [a.memberId, a]))
  const approvals = new Map<string, { revision: Revision; members: string[]; withdrawn?: Revision }>()
  for (const [member, r] of lastApproval) {
    const withdrawn = given.has(member) ? undefined : revisions.slice(r.id).find((x) => x.withdrawn.some((a) => a.memberId === member))
    const key = `approve:${r.id}:${given.has(member) ? '' : `withdrawn:${withdrawn?.id}`}`
    const a = approvals.get(key)
    if (a) a.members.push(member); else approvals.set(key, { revision: r, members: [member], ...(given.has(member) ? {} : { withdrawn: withdrawn ?? r }) })
  }
  for (const [id, { revision: r, members, withdrawn }] of approvals) {
    const unchecked = new Set(members.flatMap((m) => given.get(m)?.unchecked?.fieldIds ?? [])).size
    rows.push({ id, title: members.length > 4 ? `Quantities of ${members.slice(0, 3).join(', ')} and ${members.length - 3} more` : `${members.length === 1 ? 'Quantity' : 'Quantities'} of ${members.join(', ')}`, outcome: unchecked ? `Approved. ${plural(unchecked, 'value')} accepted without a check` : 'Approved', by: r.by, at: r.at, note: r.reason, revision: r.id, standing: withdrawn ? 'reopened' : 'settled', ...(withdrawn ? { why: `Approval withdrawn by change ${withdrawn.id}, ${DID[withdrawn.action]}` } : {}) })
  }
  const order: Record<Standing, number> = { reopened: 0, changed: 1, waiting: 2, settled: 3 }
  return rows.sort((a, b) => order[a.standing] - order[b.standing] || (b.revision ?? 0) - (a.revision ?? 0) || (a.id < b.id ? -1 : 1))
}

export type Parked = { by: string; at: string; reason: string } | null
/** Who set an item aside, and which members it keeps from being approved. */
export function parked(state: ReviewState, i: Item): { since: Parked; blocks: string[] } {
  const ids = new Set([i.id, ...i.tasks.map((t) => t.fieldId), ...i.links.map((l) => l.id)])
  const r = state.revisions.filter((x) => x.changes.some((c) => c.after && ids.has(c.after.id))).at(-1)
  const steel = new Set(i.links.filter((l) => l.kind !== 'supports' && l.kind !== 'on-grid').map((l) => l.from))
  const blocks = i.memberIds.filter((m) => steel.has(m) || approvalBlockers(state.project, m).some((b) => (b.fieldId ? ids.has(b.fieldId) : i.about !== undefined && b.reason === `open question: ${i.about.title}`)))
  return { since: r ? { by: r.by, at: r.at, reason: r.reason } : null, blocks }
}

/** What a shared decision stands on, the members it changes, and the ones that keep their own value. */
export function dependency(project: Project, items: Item[]): { on: string; memberIds: string[]; own: string[] } {
  const fieldIds = new Set(items.flatMap((i) => [...i.tasks.map((t) => t.fieldId), ...(i.about?.fieldIds ?? [])]))
  const memberIds = [...new Set(items.flatMap((i) => i.memberIds))]
  const typeOf = new Map(project.members.map((m) => [m.id, m.typeId]))
  const groupOwner = new Map(project.groups.map((g) => [g.id, g.owner]))
  const own = [...new Set(project.fields.filter((f) => f.overrides && fieldIds.has(f.overrides) && !fieldIds.has(f.id)).map((f) => groupOwner.get(f.owner) ?? f.owner))]
    .map((o) => (typeOf.has(o) ? o : ownerLabel(project, o)))
  const [first] = items
  const root = first.about?.root
  const failed = items.length > 1 && first.kind === 'question' ? project.fields.find((f) => f.id === first.id)?.failedChecks.join('. ') : ''
  const names = [...fieldIds].flatMap((id) => { const f = project.fields.find((x) => x.id === id); return f ? [`${label(f.name)}, ${ownerLabel(project, f.owner)}`] : [] })
  const on = root && items.length > 1 ? `One unknown: ${root}` : failed ? `One comparison: ${failed}`
    : first.kind === 'check' || first.kind === 'link-check' ? 'No shared input. Each value or connection is checked by itself'
    : names.length === 1 ? `One shared value: ${names[0]}` : names.length ? `${names.length} values: ${names.slice(0, 3).join('; ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}` : first.title
  return { on, memberIds, own }
}

export type Seen = { id: string; title: string; section: Section }
export const seenNow = (project: Project, items: Item[]): Seen[] => reviewGroups(project, items).filter((g) => !isRoutine(g.section)).flatMap((g) => g.items.map((i) => ({ id: i.id, title: i.title, section: g.section })))
/** What became of the decisions that were listed at the last visit and do not stand there any more. */
export type Moved = { title: string; to: Section | 'settled' | 'gone'; text: string }
export function moved(state: ReviewState, items: Item[], before: Seen[]): Moved[] {
  const at = new Map(reviewGroups(state.project, items).flatMap((g) => g.items.map((i) => [i.id, { section: g.section, item: i }] as const)))
  const fields = new Map(state.project.fields.map((f) => [f.id, f]))
  return before.flatMap((b): Moved[] => {
    const now = at.get(b.id)
    if (now) return now.section === b.section ? [] : [{ title: b.title, to: now.section, text: now.section === 'aside' ? 'Set aside. It still blocks approval' : now.item.kind === 'recheck' ? `Corrected. Its check is now under “${SECTION_NAME[now.section]}”` : `Now under “${SECTION_NAME[now.section]}”` }]
    const f = fields.get(b.id), q = state.project.questions?.find((x) => x.id === b.id)
    const owner = b.id.startsWith('check:') ? b.id.slice(6) : null
    const settled = (f && isVerified(f)) || (q && isClosed(q)) || (b.id === 'members' && state.memberList) || (b.id.startsWith('unusual:') && state.judged?.some((j) => `unusual:${j.memberId}` === b.id)) || (b.id.startsWith('link:') && state.project.links.some((l) => `link:${l.id}` === b.id && isVerified(l)))
      || (owner !== null && !at.has(b.id) && state.project.fields.some((x) => x.owner === owner && isVerified(x)))
    if (settled) return [{ title: b.title, to: 'settled', text: 'Settled and moved to “Settled”' }]
    if (b.id.startsWith('link:')) return [{ title: b.title, to: 'gone', text: 'The connection was entered. It now waits for its check with the other connections' }]
    return [{ title: b.title, to: 'gone', text: f ? 'Now asked together with other values' : 'No longer found in the present estimate' }]
  })
}
