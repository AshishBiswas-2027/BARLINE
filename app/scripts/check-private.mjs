// Runs a private project file through the review modules the screens use (F001 to F005). Everything stays in memory.
// Usage: node --experimental-strip-types scripts/check-private.mjs <project.json>. Prints counts and yes/no, never values.
import { count } from './quiet.mjs'
import { readFileSync } from 'node:fs'
import { validateProject } from '../src/model/project.ts'
import { unexplained } from '../src/model/questions.ts'
import { calculate } from '../src/engine/calculate.ts'
import { approvalBlockers, approve, commitCorrection, confirmMemberList, evaluate, finalBlockers, previewCorrection, previewUndo, restoreReview, startReview, undo, verify } from '../src/review/state.ts'
import { chooseOption, confirmBlocker, confirmQuestion, optionEffects, previewOption } from '../src/review/questions.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { plausibility, verdict } from '../src/review/plausibility.ts'

const file = readFileSync(process.argv[2], 'utf8')
const project = JSON.parse(file)
let failed = 0
const say = (name, ok) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name) }
const near = (a, b) => Math.abs(a - b) < 1e-6
const who = { by: 'TEST ONLY', at: '2026-01-01T00:00:00Z' }
const pass = { ...who, basis: 'assumption', note: 'In-memory test, never saved' }

/** Accepts every question that can be accepted: in memory, so that approval can be tested. Nobody has answered them. */
const answerAll = (s) => (s.project.questions ?? []).reduce((x, q) => (confirmBlocker(x.project, q) ? x : confirmQuestion(x, q.id, { ...pass, role: 'engineer' })), s)

/** All records by ID, so that only their content is compared. */
const records = (p) => JSON.stringify(['types', 'members', 'groups', 'fields', 'links', 'questions'].map((k) => [...(p[k] ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1))))

let t = performance.now()
const state = startReview(project)
const { estimate } = evaluate(state.project)
say('F001 the file opens and gives the same total by member and by diameter', validateProject(project).length === 0 && near(estimate.members.reduce((n, m) => n + m.knownKg, 0), Object.values(estimate.total.byDiameter).reduce((a, b) => a + b, 0)))
say('F001 every calculated group has steps, inputs and rules', estimate.members.every((m) => m.groups.every((g) => g.kg === null || (g.steps.length && g.inputs.length && g.ruleIds.length))))
say('F002 the overview refuses to approve and lists its checks', !['approve', 'clear'].includes(verdict(state, reviewQueue(state)).level) && plausibility(state).length > 5)
const queue = reviewQueue(state)
console.log('     calculation and queue under a second:', performance.now() - t < 1000, '| review items', count(queue), '| questions', count(queue.filter((i) => i.kind === 'question')))
console.log('     first questions:', queue.slice(0, 8).map((i) => i.title).join(' | '))
say('F003 a shared value is one question for all its members', queue.some((i) => i.id === 'type:every footing.cover' && i.memberIds.length === project.members.filter((m) => m.kind === 'footing').length))
say('F004 every value used has a drawing box or says why not', project.fields.every((f) => f.evidence.length || f.evidenceGap))
const boxes = project.fields.flatMap((f) => f.evidence)
say('F004 every box points to a listed page', boxes.every((b) => project.sources.find((s) => s.id === b.source)?.sheets.some((s) => s.page === b.page)))
say('F005 nothing can be approved yet', project.members.every((m) => approvalBlockers(project, m.id).length > 0))

// Shared correction, override, approval and withdrawal, with every other check marked done in memory only.
const footings = project.members.filter((m) => m.kind === 'footing').map((m) => m.id)
if (footings.length) {
  let s = startReview({ ...project, massTable: { ...project.massTable, checkedBy: 'TEST ONLY' } })
  s = verify(s, { fieldIds: s.project.fields.filter((f) => f.value !== null && f.status !== 'verified').map((f) => f.id) }, pass)
  say('F005 an open question blocks the approval of its members', (s.project.questions ?? []).every((q) => q.memberIds.every((id) => approvalBlockers(s.project, id).length)))
  s = answerAll(s)
  s = approve(s, footings, who)
  const columns = s.project.members.filter((m) => m.kind === 'column' && !approvalBlockers(s.project, m.id).length).map((m) => m.id)
  if (columns.length) s = approve(s, columns, who)
  const given = s.approvals.length
  const cover = s.project.fields.find((f) => f.id === 'type:every footing.cover')
  const before = JSON.stringify(s)
  const p = previewCorrection(s, { fieldId: cover.id, value: String(cover.value + 25) })
  say('F005 a preview changes nothing', JSON.stringify(s) === before)
  say('F005 a shared cover correction reaches every footing and no column', p.members.length === footings.length && p.withdraws.length === footings.length)
  const after = commitCorrection(s, p, { ...who, reason: 'test', assumption: 'test' })
  say('F005 it withdraws the footing approvals only', after.approvals.length === given - footings.length)
  const one = previewCorrection(s, { fieldId: cover.id, value: String(cover.value + 25), memberId: footings[0] })
  const single = commitCorrection(s, one, { ...who, reason: 'test', assumption: 'test' })
  say('F005 an override changes one footing only', one.members.length === 1 && single.approvals.length === given - 1)
  say('F005 history keeps the original reading', after.revisions.at(-1).changes[0].before.value === cover.value && after.project.fields.find((f) => f.id === cover.id).readings.length === cover.readings.length + 1)
  say('F005 a saved review reopens with the same total', near(calculate(restoreReview(JSON.parse(JSON.stringify(after)), who).project).total.knownKg, calculate(after.project).total.knownKg))
  say('F005 the whole estimate stays blocked', finalBlockers(confirmMemberList(s, who, 'test')).length > 0)
}
// Beams: the same workflow on the member kind that shares bars, supports and marks.
const beams = project.members.filter((m) => m.kind === 'beam')
if (beams.length) {
  const kind = (id) => project.members.find((m) => m.id === id).kind
  const checks = Object.fromEntries(plausibility(state).map((c) => [c.id, c]))
  const rows = estimate.members.filter((m) => m.kind === 'beam')
  console.log('     beams', count(beams), '| complete', count(rows.filter((m) => m.complete)), '| groups', count(rows.flatMap((m) => m.groups)), '| calculated', count(rows.flatMap((m) => m.groups.filter((g) => g.kg !== null))))
  say('F001 an incomplete beam is named with its missing input, and never shown as zero', rows.every((m) => m.complete || (m.unresolved.length > 0 && m.groups.some((g) => g.kg === null))))
  say('F002 unusual beams and sources that disagree are pointed out', ['attention', 'pass'].includes(checks.spans?.result) && checks.conflicts?.result === 'attention')
  say('F002 checks that could not run say so', Object.values(checks).filter((c) => c.result === 'not-evaluated').every((c) => /Not evaluated/.test(c.detail)))
  say('F002 no finding claims that a shared bar is counted twice', evaluate(project).findings.every((f) => f.kind !== 'duplicate-steel'))
  const asked = queue.filter((i) => (i.kind === 'question' || i.kind === 'task') && i.memberIds.some((id) => kind(id) === 'beam'))
  say('F003 beam questions are in the one queue, and an unknown effect is not shown as zero', asked.length > 0 && asked.some((i) => i.differenceKg === null) && asked.every((i) => i.differenceKg === null || i.differenceKg > 0))
  const pagesOf = (m) => new Set(m.evidence.map((b) => b.page))
  say('F004 every beam opens on the layout and on its elevation', beams.every((m) => pagesOf(m).size === 2))
  let s = startReview({ ...project, massTable: { ...project.massTable, checkedBy: 'TEST ONLY' } })
  s = verify(s, { fieldIds: s.project.fields.filter((f) => f.value !== null && f.status !== 'verified').map((f) => f.id), linkIds: s.project.links.filter((l) => l.to !== null).map((l) => l.id) }, pass)
  s = answerAll(s)
  const ready = beams.map((m) => m.id).filter((id) => !approvalBlockers(s.project, id).length)
  s = approve(s, ready, who)
  // The first beam of a run whose clear span is known, and whose neighbour is approved too.
  const pair = project.links.find((l) => l.kind === 'continues-into' && ready.includes(l.from) && ready.includes(l.to))
  const span = s.project.fields.find((f) => f.id === `${pair.from}.clearSpan`)
  const p = previewCorrection(s, { fieldId: span.id, value: String(span.value + 100) })
  const after = commitCorrection(s, p, { ...who, reason: 'test', assumption: 'test' })
  say('F005 a corrected span reaches that span only and gives the change by diameter', p.members.length === 1 && p.members[0].memberId === pair.from && Object.keys(p.byDiameter).length > 0)
  say('F005 the approvals of all other beams survive', after.approvals.length === ready.length - 1)
  const support = project.links.find((l) => l.from === pair.from && l.kind === 'right-support').to
  const owner = kind(support) === 'column' ? project.members.find((m) => m.id === support).typeId : support
  const wide = s.project.fields.find((f) => (f.owner === owner || f.owner === project.members.find((m) => m.id === support).typeId) && ['width', 'depth'].includes(f.name) && typeof f.value === 'number' && previewCorrection(s, { fieldId: f.id, value: String(f.value + 50) }).members.some((m) => m.memberId === pair.from))
  const both = wide && previewCorrection(s, { fieldId: wide.id, value: String(wide.value + 50) }).members.map((m) => m.memberId)
  say('F005 a corrected support size reaches the beams on both sides of it', !!both && both.includes(pair.from) && both.includes(pair.to))
  let refused = false
  try { commitCorrection(after, p, { ...who, reason: 'test', assumption: 'test' }) } catch (e) { refused = e.code === 'stale' }
  say('F005 an old preview is refused', refused)
  say('F005 unfinished beams block final approval', finalBlockers(confirmMemberList(s, who, 'test')).some((b) => beams.some((m) => m.id === b.memberId)))
  console.log('     beams that could be approved once a person has checked their inputs', count(ready))
}
// Review questions: every gap and every estimate has one, and each alternative can be taken and taken back.
const questions = project.questions ?? []
if (questions.length) {
  say('questions: every missing or estimated quantity is explained by one', unexplained(project).length === 0)
  const tasks = queue.filter((i) => i.kind === 'task')
  say('questions: each is in the queue once', tasks.length === questions.length && new Set(tasks.map((i) => i.id)).size === questions.length)
  const single = queue.filter((i) => i.kind === 'question').flatMap((i) => i.tasks.map((x) => x.fieldId))
  say('questions: none of their values is asked a second time', !questions.some((q) => q.fieldIds.some((id) => single.includes(id))))
  let same = true, back = true, exact = true, tried = []
  for (const q of questions) for (const { option, differenceKg } of optionEffects(project, q)) {
    if (differenceKg === null) continue
    tried.push(option.id)
    const p = previewOption(state, q.id, option.id)
    exact &&= near(p.totalAfter.knownKg - p.totalBefore.knownKg, differenceKg)
    const taken = chooseOption(state, p, { ...pass, role: 'engineer' })
    same &&= near(evaluate(taken.project).estimate.total.knownKg, p.totalAfter.knownKg) && validateProject(taken.project).length === 0
    back &&= near(previewUndo(taken, 1).totalAfter.knownKg, p.totalBefore.knownKg) && records(undo(taken, 1, { ...who, reason: 'test' }).project) === records(state.project)
  }
  console.log('     questions', count(questions), '| waiting for a missing quantity', count(tasks.filter((i) => i.stopsQuantity)), '| alternatives tried', count(tried))
  say('questions: the effect shown equals a full recalculation', exact)
  say('questions: a chosen alternative gives the previewed total and a valid project', same)
  say('questions: undo restores every record exactly (the order of groups inside the file may differ)', back)
}
say('the project file was not changed', readFileSync(process.argv[2], 'utf8') === file)
process.exitCode = failed ? 1 : 0
