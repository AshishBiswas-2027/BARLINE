// Tries to answer every review question on a copy, and reports what an answer really does. Nothing is saved in the project.
// Usage: node --experimental-strip-types scripts/audit-questions.mjs [project.json] [private-matrix.md]. Without a file: the invented examples.
// "Answers" are made up to test the path, so this never shows what the right answer is.
import { count } from './quiet.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { arrangementOf } from '../src/review/arrangement.ts'
import { answerKind, briefOf, unsupportedReason } from '../src/review/brief.ts'
import { purposeOf, relevanceOf } from '../src/review/evidence.ts'
import { formOf } from '../src/review/forms.ts'
import { reviewGroups } from '../src/review/groups.ts'
import { chooseArrangement, chooseOption, confirmBlocker, previewArrangement, previewOption, questionSteel, recordFinding } from '../src/review/questions.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { commitCorrection, evaluate, previewCorrection, setLink, startReview, verify } from '../src/review/state.ts'
import { isClosed } from '../src/model/project.ts'
import { DEMOS } from '../src/synthetic/demos.ts'

const who = { by: 'Audit', at: '2026-01-01T00:00:00Z' }
const why = { ...who, reason: 'audit', assumption: 'audit' }
const answer = { ...who, role: 'estimator', basis: 'assumption', note: 'audit' }
/** A value of the right kind, only to test the path. */
const sample = (project, f) => ({ diameter: '12', count: '2', sets: '1+0', spacing: '150', length: /Width$/.test(f.name) ? '300' : /Zone$/.test(f.name) ? '500' : '1200', note: 'x' })[formOf(project, f).kind]
const wrong = { diameter: '13', count: '2.5', sets: '3', spacing: 'abc', length: 'abc', note: ' ' }
const quiet = (work) => { try { return work() } catch (e) { return e } }

let bad = 0
function audit(project) {
  const state = startReview(project)
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const items = reviewQueue(state)
  const sectionOf = new Map(reviewGroups(project, items).flatMap((g) => g.items.map((i) => [i.id, g.section])))
  // Every prepared question with a finding at once: all of them must still be asked.
  let parked = state
  for (const i of items) if (i.about) parked = recordFinding(parked, i.id, { ...who, reason: 'not shown' })
  const still = new Set(reviewQueue(parked).map((i) => i.id))
  const gone = items.filter((i) => !still.has(i.id))
  if (gone.length) { bad++; console.log('   DEFECT a finding hides', count(gone)) }
  return items.map((i) => {
    const b = briefOf(project, i), defects = []
    const texts = [i.question, ...Object.values(b)]
    if (texts.some((t) => !t || /undefined|null|NaN|\btype:|[a-z][A-Z][a-z]+(Diameter|Spacing|Zone)/.test(t))) defects.push('wording shows internal terms or is empty')
    if (!/\?$/.test(i.question) && i.kind !== 'finding') defects.push('not a question')
    // Which members exist, belong to the scope or support a beam is seen on the plan itself. Every other question is about a value or a detail.
    const aboutPlan = ['members', 'link', 'link-check', 'finding'].includes(i.kind) || (i.about && !i.about.fieldIds.length && !i.about.groupIds.length)
    if (!aboutPlan && i.evidence.length && i.evidence.every((e) => relevanceOf(project, e) === 4) && !i.about?.pages.length) defects.push('evidence shows only where the member stands')
    if (!aboutPlan && i.evidence.length && relevanceOf(project, i.evidence[0]) === 4 && i.evidence.some((e) => relevanceOf(project, e) < 4)) defects.push('first place is not the relevant one')
    let result = ''
    const own = [...(i.about?.fieldIds ?? []), ...i.tasks.map((t) => t.fieldId)].map((id) => fields.get(id))
    for (const f of own) if (!i.about?.unsupported && !(quiet(() => previewCorrection(state, { fieldId: f.id, value: wrong[formOf(project, f).kind] })) instanceof Error)) defects.push(`a wrong ${formOf(project, f).kind} is accepted`)
    if (i.about) {
      const q = i.about, kind = answerKind(project, q), before = questionSteel(project, q).missing.length
      if (kind === 'arrangement') {
        const a = arrangementOf(project, q), offer = a.offers.find((o) => !o.blocked)
        const s = quiet(() => chooseArrangement(state, previewArrangement(state, q.id, { inner: offer.inner, ...offer.faces[0] }, 'audit'), answer))
        result = s instanceof Error ? `failed: ${s.message}` : questionSteel(s.project, s.project.questions.find((x) => x.id === q.id)).missing.length ? 'failed: still missing' : 'gives a quantity'
      } else if (kind === 'values') {
        let s = state
        const owners = new Map()
        for (const f of own) if (f.value === null) owners.set(f.owner, [...(owners.get(f.owner) ?? []), f])
        for (const list of owners.values()) if (!(s instanceof Error)) s = quiet(() => commitCorrection(s, previewCorrection(s, { fieldId: list[0].id, value: sample(project, list[0]), ...(list.length > 1 ? { together: list.slice(1).map((f) => ({ fieldId: f.id, value: sample(project, f) })) } : {}) }), why))
        const left = s instanceof Error ? null : questionSteel(s.project, s.project.questions.find((x) => x.id === q.id)).missing
        result = left === null ? `failed: ${s.message}` : left.length ? `partly: ${left.length} of ${before} groups still missing` : 'gives a quantity'
      } else if (kind === 'unsupported') {
        // Every value of it must be refused or leave the steel missing.
        for (const f of own) { const s = quiet(() => commitCorrection(state, previewCorrection(state, { fieldId: f.id, value: formOf(project, f).kind === 'sets' ? '2+1' : sample(project, f) }), why)); if (!(s instanceof Error) && questionSteel(s.project, q).missing.length < before) defects.push('a value hides the missing detail') }
        result = 'stays open: no supported calculation'
      } else if (kind === 'choice') {
        const outcomes = q.options.map((o) => (o.effect ? quiet(() => chooseOption(state, previewOption(state, q.id, o.id), answer)) : null))
        const bad = outcomes.filter((o) => o instanceof Error)
        result = bad.length ? `failed: ${bad[0].message}` : `${outcomes.filter(Boolean).length} readings calculable, ${outcomes.filter((o) => o === null).length} only recorded`
      } else result = kind === 'compare' ? 'can be compared and corrected' : 'recorded in words'
      if (!confirmBlocker(project, q) && before) defects.push('missing steel could be accepted')
      const parked = quiet(() => recordFinding(state, q.id, who.by ? { ...who, reason: 'not shown' } : why))
      if (parked instanceof Error || isClosed(parked.project.questions.find((x) => x.id === q.id))) defects.push('cannot be left open with a finding')
      if (/^failed/.test(result)) defects.push(result)
      return { i, b, kind, result, defects, section: sectionOf.get(i.id), reason: unsupportedReason(project, q) }
    }
    if (i.kind === 'link') { const m = project.members.find((x) => x.kind === (i.links[0].kind === 'continues-into' ? 'beam' : 'column')); result = quiet(() => setLink(state, i.links[0].id, m.id, why)) instanceof Error ? 'failed' : 'connection can be set' }
    else if (i.kind === 'check' || i.kind === 'link-check' || i.kind === 'recheck') result = quiet(() => verify(state, { fieldIds: i.tasks.map((t) => t.fieldId), linkIds: i.links.map((l) => l.id) }, { ...who, basis: 'drawing', note: 'audit' })) instanceof Error ? 'failed' : 'can be checked and corrected'
    else if (i.kind === 'question') { const f = own[0]; const s = quiet(() => commitCorrection(state, previewCorrection(state, { fieldId: f.id, value: String(f.value === null ? sample(project, f) : formOf(project, f).kind === 'diameter' ? (f.value === 16 ? 20 : 16) : formOf(project, f).kind === 'sets' ? '2+3' : Number(f.value) + 10) }), why)); result = s instanceof Error ? `failed: ${s.message}` : 'can be read and corrected' }
    else result = i.kind === 'members' ? 'can be confirmed' : 'closes when its values are checked'
    if (/^failed/.test(result)) defects.push(result)
    return { i, b, kind: b.kind, result, defects, section: sectionOf.get(i.id), reason: null }
  })
}

const [file, out] = process.argv.slice(2)
const projects = file ? [['private project', JSON.parse(readFileSync(file, 'utf8'))]] : Object.entries(DEMOS).map(([id, d]) => [id, d.make().project])
for (const [name, project] of projects) {
  const rows = audit(project)
  const by = (key) => { const m = new Map(); for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]); return [...m] }
  console.log(name, '| questions audited', count(rows), '| families', count(by((r) => `${r.i.kind}/${r.kind}`)))
  for (const [k, list] of by((r) => `${r.i.kind} / ${r.kind}`)) console.log('  ', k, count(list), '| defects', count(list.filter((r) => r.defects.length)))
  for (const [k, list] of by((r) => (r.i.about ? r.result.replace(/\d+/g, 'n') : ''))) if (k) console.log('   prepared questions:', k, count(list), list.length < 12 ? list.map((r) => r.i.about.origin ?? r.i.id.slice(9)).join(' ') : '')
  for (const r of rows) if (r.defects.length) { bad++; if (bad < 25) console.log('   DEFECT', r.i.id.slice(0, 60), '|', r.defects.join('; ')) }
  if (out) {
    const cell = (t) => String(t ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ')
    writeFileSync(out, ['# Review question audit', '', 'PRIVATE. Every question was answered on a copy with an invented value, only to test the path.', '', '| ID | Section | Question | What is missing | Answer type | First places | Steel that waits | Path tested | Defects |', '|---|---|---|---|---|---|---|---|---|',
      ...rows.map((r) => `| ${[r.i.id, r.section, r.i.question, r.b.unsure, r.kind, r.i.evidence.slice(0, 3).map((e) => purposeOf(project, e)).join('; ') || (r.i.about?.pages ?? []).map((p) => p.note).join('; ') || 'none recorded', r.b.matters, r.reason ? `${r.result}. ${r.reason}` : r.result, r.defects.join('; ') || 'none'].map(cell).join(' | ')} |`)].join('\n'))
    if (evaluate(project).estimate.total.knownKg <= 0) bad++
  }
}
console.log(bad ? 'FAIL: questions with a defect' : 'PASS: no defect found')
process.exitCode = bad ? 1 : 0
