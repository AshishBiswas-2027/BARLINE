// A review question that is bigger than one value: one thing to answer at a time, beside its own place on the drawing.
import { useMemo, useState, type FormEvent } from 'react'
import type { Field, Question } from '../model/project.ts'
import type { ReviewState } from '../review/state.ts'
import { chooseOption, confirmBlocker, confirmQuestion, optionEffects, parkQuestion, previewOption, questionHistory, questionSteel, recordFinding, type Answer, type OptionPreview, type Role } from '../review/questions.ts'
import { evaluate } from '../review/state.ts'
import { label, ownerLabel } from '../review/labels.ts'
import { stepsOf, type Step } from '../review/target.ts'
import { Calculation, kg, NameField, plural, Problem, signedKg, StateMark, markOf, when, withUnit } from './bits.tsx'
import { arrangementOf } from '../review/arrangement.ts'
import { answerKind, unsupportedReason } from '../review/brief.ts'
import type { Item } from '../review/queue.ts'
import { inWords } from './Answer.tsx'
import { ArrangementForm } from './Arrangement.tsx'
import { useDesk, useViewing } from './desk.tsx'
import { EditValue } from './Entry.tsx'
import { ImpactTable, UndoChange } from './Impact.tsx'
import { go, href, useDraft, useSession } from './session.tsx'

export const STATUS_TEXT: Record<Question['status'], string> = { PROVISIONAL: 'Provisional', NEEDS_REVIEW: 'Needs review', CONFLICT: 'Conflict', MISSING_INFORMATION: 'Information missing', ENGINEER_CLARIFICATION: 'With the engineer', CONFIRMED: 'Confirmed', CORRECTED: 'Corrected', DEFERRED: 'Set aside' }
export type Advance = (change: Parameters<ReturnType<typeof useSession>['act']>[0], done: string) => Promise<string | null>

/** Who answers, on what basis, and why. A role is a statement by the person, not a login. */
export function AnswerForm({ q, action, blocked, note, submit, cancel }: { q: Question; action: string; blocked?: string | null; note: string; submit: (a: Omit<Answer, 'by' | 'at'>) => Promise<string | null>; cancel: () => void }) {
  const { saving } = useSession()
  const [role, setRole] = useState<Role>('estimator')
  const [basis, setBasis] = useState<Answer['basis']>('assumption')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const viewing = useViewing()
  if (blocked) return <div className="answer"><p>{blocked}.</p><div className="actions"><button type="button" onClick={cancel}>Back</button></div></div>
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return setError('Say what you compared, or why this is accepted.')
    if (basis === 'drawing' && viewing.reason) return setError(viewing.reason)
    setError(await submit({ role, basis, note: text.trim() }))
  }
  return (
    <form className="answer" onSubmit={save}>
      <p>{note}</p>
      <div className="field"><label htmlFor="task-basis">Based on</label><select id="task-basis" value={basis} onChange={(e) => setBasis(e.target.value as Answer['basis'])}><option value="assumption">An accepted assumption</option><option value="drawing" disabled={!viewing.file}>The drawing: I compared it myself{viewing.file ? '' : ' (attach the drawing first)'}</option></select></div>
      <div className="field"><label htmlFor="task-role">I answer as</label><select id="task-role" value={role} onChange={(e) => setRole(e.target.value as Role)}><option value="estimator">Estimator</option><option value="engineer">Structural engineer</option></select>
        {q.needsEngineer && role === 'estimator' && <p className="hint">This decision belongs to the structural engineer. Your answer is used for the estimate, and the engineer's confirmation stays on the open list.</p>}</div>
      <div className="field"><label htmlFor="task-note">What you compared, or why</label><textarea id="task-note" rows={2} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions main"><button className="primary" disabled={saving}>{action}</button><button type="button" onClick={cancel}>Back</button></div>
    </form>
  )
}

export type Outcome = { value: string; text: string; label: string; error: string }
/** When the drawing does not give the answer. Three different outcomes, and none of them counts as a check. */
export function CannotTell({ outcomes, first, note, setNote, submit, close }: { outcomes: Outcome[]; first?: string; note: string; setNote: (t: string) => void; submit: (outcome: string, note: string) => Promise<string | null>; close: () => void }) {
  const { saving } = useSession()
  const [outcome, setOutcome] = useState(first ?? outcomes[0].value)
  const [error, setError] = useState<string | null>(null)
  const now = outcomes.find((o) => o.value === outcome)!
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!note.trim()) return setError(now.error)
    setError(await submit(outcome, note.trim()))
  }
  return (
    <form className="answer later" onSubmit={save}>
      <fieldset className="plain-set">
        <legend>What should happen with it?</legend>
        {outcomes.map((o) => <label key={o.value}><input type="radio" name="outcome" value={o.value} checked={outcome === o.value} onChange={() => { setOutcome(o.value); setError(null) }} /> {o.text}</label>)}
      </fieldset>
      <label htmlFor="park-note">{now.label}</label>
      <textarea id="park-note" autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="hint">No quantity changes and nothing is sent to anyone. The steel stays out of approval until it is settled.</p>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions main"><button className="primary" disabled={saving}>Record this</button><button type="button" onClick={close}>Back to the answer</button></div>
    </form>
  )
}
const OUTCOMES: Outcome[] = [
  { value: 'finding', text: 'Keep it open, and note what I looked at', label: 'What did you look at, and what is missing or different?', error: 'Say what you looked at and what is missing.' },
  { value: 'ENGINEER_CLARIFICATION', text: 'Ask the structural engineer', label: 'Question for the structural engineer', error: 'Write the question for the engineer.' },
  { value: 'DEFERRED', text: 'Set it aside for later', label: 'Why is it set aside?', error: 'Say why it is set aside, so it can be picked up later.' },
]

const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
/** Which part of a question is being answered, and the way to the others. */
function StepBar({ steps, at, choose }: { steps: Step[]; at: number; choose: (s: Step) => void }) {
  const { state: { project } } = useSession()
  const done = steps.filter((s) => !s.open).length
  const name = (s: Step) => `${s.memberIds.length ? (s.memberIds.length > 3 ? `${s.memberIds.slice(0, 2).join(', ')} and ${s.memberIds.length - 2} more` : s.memberIds.join(', ')) : capital(ownerLabel(project, s.owner))}: ${s.fieldIds.map((id) => label(project.fields.find((f) => f.id === id)!.name).toLowerCase()).join(', ')}${project.groups.some((g) => g.id === s.owner) ? `, ${project.groups.find((g) => g.id === s.owner)!.role.toLowerCase()}` : ''}`
  return (
    <div className="step-bar" role="group" aria-label="Parts of this question">
      <button type="button" className="icon" aria-label="Previous part" disabled={at <= 0} onClick={() => choose(steps[at - 1])}>‹</button>
      <label><span className="visually-hidden">Part of this question</span><select value={at} onChange={(e) => choose(steps[Number(e.target.value)])}>{at < 0 && <option value={-1}>Choose a value…</option>}{steps.map((s, i) => <option key={s.id} value={i}>{i + 1}. {name(s)}{s.open ? '' : ' (has a value)'}</option>)}</select></label>
      <button type="button" className="icon" aria-label="Next part" disabled={at >= steps.length - 1} onClick={() => choose(steps[at + 1])}>›</button>
      <span className="quiet">{at >= 0 ? `${at + 1} of ${steps.length}` : `${steps.length} parts`}{done ? `, ${done} with a value` : ''}</span>
    </div>
  )
}

export function TaskPanel({ q, item, advance }: { q: Question; item: Item; advance: Advance }) {
  const { state } = useSession()
  const desk = useDesk()
  const { project } = state
  const effects = useMemo(() => optionEffects(project, q), [project, q])
  const steel = useMemo(() => questionSteel(project, q), [project, q])
  const fields = useMemo(() => { const own = new Set(q.fieldIds); return project.fields.filter((f) => own.has(f.id)) }, [project, q])
  const steps = useMemo(() => stepsOf(project, q.fieldIds), [project, q])
  const [mode, setMode] = useState<'read' | 'confirm' | 'option' | 'cannot'>('read')
  const [editing, setEditing] = useState<{ fields: Field[]; similar: Field[] } | null>(null)
  const [option, setOption] = useDraft(`${q.id}:option`)
  const [preview, setPreview] = useState<OptionPreview | null>(null)
  const [why, setWhy] = useDraft(`${q.id}:note`)
  const [error, setError] = useState<string | null>(null)
  const history = questionHistory(state, q.id)
  const kind = answerKind(project, q)
  const unsupported = unsupportedReason(project, q)
  const arrangement = arrangementOf(project, q)
  const blocked = confirmBlocker(project, q)
  /** A reading that is real but has no calculable steel can be recorded, not used. */
  const chosen = effects.find((e) => e.option.id === option)?.option
  const at = steps.findIndex((s) => desk.work.some((id) => s.fieldIds.includes(id)))
  const step = steps[at]
  const unknown = step?.fieldIds.map((id) => project.fields.find((f) => f.id === id)!).filter((f) => f.value === null) ?? []
  const choose = (s: Step) => { setEditing(null); setMode('read'); setError(null); desk.open(workOf(project, s)) }

  const back = () => { setMode('read'); setPreview(null); setError(null) }
  const look = () => {
    if (!chosen) return setError('Choose an alternative first.')
    if (!chosen.effect) { setWhy(why || `Seen on the drawing: ${chosen.label}. `); setMode('cannot'); return setError(null) }
    try { setPreview(previewOption(state, q.id, option)); setMode('option'); setError(null) } catch (e) { setError((e as Error).message) }
  }
  const park = (outcome: string, reason: string) => outcome === 'finding'
    ? advance((s, who) => recordFinding(s, q.id, { ...who, reason }), 'Recorded. The question stays open and still blocks approval.')
    : advance((s, who) => parkQuestion(s, q.id, outcome as 'DEFERRED' | 'ENGINEER_CLARIFICATION', { ...who, reason }), outcome === 'DEFERRED' ? 'Set aside. It still blocks approval.' : 'Recorded for the engineer. Nothing is sent, and it still blocks approval.')
  /** Fields that would sensibly take the same corrected value: same name, unit and present value, inside this question. */
  const similar = (f: Field) => fields.filter((x) => x.id !== f.id && x.name === f.name && x.unit === f.unit && x.value === f.value)
  const correct = (f: Field) => { desk.open([f.id]); setEditing({ fields: [f], similar: similar(f) }) }
  /** On to the next part that is still unknown; when none is left, to the question with its new values. */
  const saved = (after: ReviewState, fieldId: string) => {
    const now = after.project.questions?.find((x) => x.id === q.id)
    const next = now && stepsOf(after.project, now.fieldIds).find((s) => s.open)
    setEditing(null)
    if (next) desk.open(workOf(after.project, next))
    else go('evidence', fieldId)
  }

  if (mode === 'cannot') return <CannotTell outcomes={OUTCOMES.filter((o) => o.value !== q.status)} note={why} setNote={setWhy} submit={park} close={back} />
  if (editing) return <EditValue key={desk.about.generation} fields={editing.fields} similar={editing.similar} saved={saved} close={() => { setEditing(null); desk.open(kind === 'compare' && step ? workOf(project, step) : []) }} />
  if (mode === 'confirm') return <AnswerForm q={q} action="Accept this reading" blocked={blocked} cancel={back}
    note={`This accepts the present reading${fields.length ? ` and marks its ${plural(fields.length, 'value')} as checked` : ''}. It approves no quantity.`}
    submit={(a) => advance((s, who) => confirmQuestion(s, q.id, { ...who, ...a }), 'Reading accepted.')} />
  if (mode === 'option' && preview) return (
    <>
      <h2>Preview: {q.options.find((o) => o.id === preview.optionId)!.label}</h2>
      <ImpactTable impact={preview} />
      <AnswerForm q={q} action="Use this alternative" cancel={back} note="The values it changes are marked as corrected and still need a check. You can undo this from the history."
        submit={(a) => advance((s, who) => chooseOption(s, preview, { ...who, ...a }), `Alternative used. New total ${kg(preview.totalAfter.knownKg)} kg.`)} />
    </>
  )

  const cannot = <button type="button" onClick={() => { setMode('cannot'); setError(null) }}>Cannot tell from drawing</button>
  const facts = (
    <>
      {steel.missing.length > 0 && <p className="fact"><strong>{plural(steel.missing.length, 'bar group')} not calculated, and not in the total.</strong></p>}
      {q.assumption && <p className="fact"><span className="tag estimate">Assumed</span> {q.assumption}</p>}
      {q.finding && <p className="fact">Last finding, not settled: {q.finding.note} <small>{q.finding.by}, {when(q.finding.at)}</small></p>}
    </>
  )
  return (
    <>
      {kind === 'values' ? (
        <>
          {steps.length > 1 && <StepBar steps={steps} at={at} choose={choose} />}
          {unknown.length > 0 ? <EditValue key={desk.about.generation} ask fields={unknown} saved={saved} cannot={cannot} />
            : <div className="answer"><p>{step ? 'This part has a value already.' : 'Choose the part you want to answer.'}</p><div className="actions main">{steps.some((s) => s.open) && <button type="button" className="primary" onClick={() => choose(steps.find((s) => s.open)!)}>Go to the next missing value</button>}{cannot}</div></div>}
          {step && step.fieldIds.length > unknown.length && <Values fields={step.fieldIds.map((id) => project.fields.find((f) => f.id === id)!).filter((f) => f.value !== null)} title="Already read from this note" correct={correct} locked={!!q.unsupported} />}
          {facts}
        </>
      ) : kind === 'arrangement' && arrangement?.ok ? (
        <><ArrangementForm q={q} a={arrangement} advance={advance} none={() => { setWhy(why || 'None of the three tie shapes fits the cross-section. What I see: '); setMode('cannot'); setError(null) }} cannot={cannot} />{facts}</>
      ) : unsupported ? (
        <>
          <div className="notice"><strong>This cannot be calculated here.</strong><p>{unsupported}.</p></div>
          {facts}
          <div className="actions main">{cannot}</div>
        </>
      ) : (
        <div className="answer">
          <p><strong>Used now:</strong> {q.interpretation}</p>
          {kind === 'compare' && steps.length > 1 && <StepBar steps={steps} at={at} choose={choose} />}
          {kind === 'compare' && step && <Values fields={step.fieldIds.map((id) => project.fields.find((f) => f.id === id)!)} correct={correct} locked={!!q.unsupported} />}
          {effects.length > 0 && (
            <fieldset className="options">
              <legend>Or another reading, with its effect on the total</legend>
              {effects.map(({ option: o, differenceKg, members }) => (
                <label key={o.id}><input type="radio" name="option" value={o.id} checked={option === o.id} onChange={() => { setOption(o.id); setError(null) }} />
                  <span>{o.label}<small>{differenceKg === null ? `${o.note ?? 'Its steel cannot be calculated from what is known'}.` : `${plural(members, 'member')} change${members === 1 ? 's' : ''}`}</small></span>
                  <span className="num">{differenceKg === null ? 'Unknown' : Math.abs(differenceKg) < 0.005 ? 'No change' : `${signedKg(differenceKg)} kg`}</span></label>
              ))}
            </fieldset>
          )}
          {facts}
          <Problem>{error}</Problem>
          <div className="actions main">
            {effects.length > 0 && <button type="button" className={chosen ? 'primary' : undefined} onClick={look}>{chosen && !chosen.effect ? 'Record this reading' : 'Preview the alternative'}</button>}
            {!blocked && <button type="button" className={chosen ? undefined : 'primary'} onClick={() => { setMode('confirm'); setError(null) }}>Accept what is used now</button>}
            {cannot}
          </div>
        </div>
      )}
      {kind !== 'values' && kind !== 'compare' && fields.length > 0 && <details><summary>Values in this question ({fields.length})</summary><Values fields={fields} locked={!!q.unsupported} correct={correct} /></details>}
      <Groups q={q} />
      <details>
        <summary>History of this question{history.length ? ` (${history.length})` : ''}</summary>
        {q.earlier?.map((t) => <blockquote key={t} className="quiet">Reported earlier, not a check: {t}</blockquote>)}
        {q.origin && <p className="quiet">Asked as {q.origin} in the earlier questionnaire. That list is kept; nothing in it was answered here on anyone's behalf.</p>}
        {!history.length && <p className="quiet">Nobody has answered it here yet.</p>}
        <ul className="plain">{history.map((r) => <li key={r.id}><strong>{r.by}</strong>, {when(r.at)}: {r.reason}{' '}<UndoChange revision={r} /></li>)}</ul>
      </details>
    </>
  )
}
/** What a part asks for: its unknown values, or all of them when none is unknown. */
export function workOf(project: { fields: Field[] }, s: Step): string[] {
  const open = s.fieldIds.filter((id) => project.fields.find((f) => f.id === id)?.value === null)
  return open.length ? open : s.fieldIds
}

/** Values under what they belong to, each with its own way to correct it. */
function Values({ fields, locked, correct, title }: { fields: Field[]; locked: boolean; correct: (f: Field) => void; title?: string }) {
  const { state: { project } } = useSession()
  const [all, setAll] = useState(false)
  const owners = useMemo(() => {
    const by = new Map<string, Field[]>()
    for (const f of fields) by.set(f.owner, [...(by.get(f.owner) ?? []), f])
    return [...by]
  }, [fields])
  const shown = all ? owners : owners.slice(0, 5)
  return (
    <section>
      <table className="checklist">
        {title && <caption>{title}</caption>}
        <thead><tr><th scope="col">Value</th><th scope="col" className="num">Used as</th><th scope="col">State</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
        {shown.map(([owner, list]) => {
          const name = ownerLabel(project, owner)
          return (
            <tbody key={owner}>
              <tr className="owner"><th scope="rowgroup" colSpan={4}>{capital(name)}</th></tr>
              {list.map((f) => (
                <tr key={f.id}>
                  <th scope="row">{label(f.name)}</th>
                  <td className={inWords(f) ? undefined : 'num'}>{inWords(f) ?? withUnit(f.value, f.unit)}</td>
                  <td>{f.gapFill ? <span className="tag estimate" title={f.gapFill}>Estimated</span> : <StateMark value={f.value === null ? 'unknown' : markOf(f.status)} />}</td>
                  <td>{(f.value !== null || !locked) && <button type="button" className="link" aria-label={`Correct ${label(f.name).toLowerCase()} of ${name}`} onClick={() => correct(f)}>{f.value === null ? 'Enter' : 'Correct'}</button>}</td>
                </tr>
              ))}
            </tbody>
          )
        })}
      </table>
      {owners.length > 5 && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${fields.length} values`}</button>}
    </section>
  )
}

/** The bar groups of the question, one member at a time, with their full calculation. */
function Groups({ q }: { q: Question }) {
  const { state } = useSession()
  const [member, setMember] = useState(q.memberIds[0] ?? '')
  const result = evaluate(state.project).estimate.members.find((m) => m.memberId === member)
  if (!result) return null
  const ids = new Set(q.groupIds), values = new Set(q.fieldIds)
  const own = result.groups.filter((g) => ids.has(g.groupId) || g.inputs.some((i) => values.has(i.fieldId)) || g.unresolved.some((u) => u.fieldId !== null && values.has(u.fieldId)))
  const groups = own.length ? own : result.groups
  return (
    <details>
      <summary>How the steel is calculated</summary>
      <p><label className="inline">Member <select value={member} onChange={(e) => setMember(e.target.value)}>{q.memberIds.map((m) => <option key={m}>{m}</option>)}</select></label> <a href={href('quantities', member)}>Open {member}</a></p>
      {groups.map((g) => (
        <section key={g.groupId}><h3>{g.role.replace(/^./, (c) => c.toUpperCase())}<span className="num">{g.kg === null ? 'Unknown' : `${kg(g.kg)} kg${g.estimated.length ? ', estimated' : ''}`}</span></h3><Calculation result={g} /></section>
      ))}
    </details>
  )
}
