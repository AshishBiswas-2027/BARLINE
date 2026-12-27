// Small shared pieces: numbers, status marks, the name field and the worked calculation.
import { useId, useState, type ReactNode } from 'react'
import type { GroupResult } from '../engine/calculate.ts'
import { roundKg } from '../engine/units.ts'
import type { EstimateSupport, Status, Value } from '../model/project.ts'
import { SUPPORT_NAME, SUPPORT_TEXT, supportOf } from '../review/estimates.ts'
import { STATUS_MEANS, STATUS_NAME, valueStatuses } from '../review/status.ts'
import { label, plainFormula } from '../review/labels.ts'
import type { Priority } from '../review/queue.ts'
import { href, useSession } from './session.tsx'

const two = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const kg = (n: number) => two.format(roundKg(n))
export const signedKg = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${kg(Math.abs(n))}`
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
export const withUnit = (value: Value | null, unit: string) => (value === null ? 'Unknown' : unit === 'mm' ? `${value} mm` : String(value))
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const LEVEL: Record<Priority, number> = { critical: 3, high: 3, medium: 2, low: 1, routine: 0, unassessed: 0 }
/** Severity: bars. How much it matters. */
export function PriorityMark({ value }: { value: Priority }) {
  const name = value === 'routine' ? 'Routine check' : value[0].toUpperCase() + value.slice(1)
  return (
    <span className={`priority ${value}`}>
      <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
        {[0, 1, 2].map((i) => <rect key={i} x={i * 5} y={8 - i * 4} width="3.4" height={4 + i * 4} className={i < LEVEL[value] ? 'on' : 'off'} />)}
      </svg>
      {name}
    </span>
  )
}

export type Mark = 'unknown' | 'unchecked' | 'corrected' | 'aside' | 'checked' | 'approved'
const MARK_TEXT: Record<Mark, string> = { unknown: 'Unknown', unchecked: 'Not checked', corrected: 'Corrected, not checked', aside: 'Set aside', checked: 'Checked', approved: 'Approved' }
export const markOf = (s: Status): Mark => (s === 'verified' ? 'checked' : s === 'corrected' ? 'corrected' : s === 'deferred' || s === 'info-requested' ? 'aside' : 'unchecked')
/** Verification: circles. Who has looked at it. Approved is the only filled tag. */
export function StateMark({ value, text }: { value: Mark; text?: string }) {
  return (
    <span className={`mark ${value}`}>
      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.6" />
        {value === 'corrected' && <path className="fill" d="M7 1.4a5.6 5.6 0 0 1 0 11.2z" />}
        {(value === 'checked' || value === 'approved') && <path className="tick" d="M4.2 7.2l2 2 3.6-4.2" />}
        {value === 'aside' && <path className="tick" d="M5.4 5v4M8.6 5v4" />}
        {value === 'unknown' && <path className="tick" d="M5.4 5.4c.2-1.9 3.3-1.8 3.2 0 0 1.1-1.6 1.1-1.6 2.3M7 9.6v.6" />}
      </svg>
      {text ?? MARK_TEXT[value]}
    </span>
  )
}

/** Asked only while the name is empty, next to the action that needs it. */
export function NameField() {
  const { reviewer, setReviewer } = useSession()
  const [needed] = useState(!reviewer.trim())
  const id = useId()
  if (!needed) return null
  return (
    <div className="field">
      <label htmlFor="reviewer-name">Your name</label>
      <input id="reviewer-name" name="name" spellCheck={false} value={reviewer} onChange={(e) => setReviewer(e.target.value)} autoComplete="name" aria-describedby={id} />
      <p className="hint" id={id}>Recorded with each check and approval. It is a note of who worked on this, not a login.</p>
    </div>
  )
}

export const SupportTag = ({ support }: { support: EstimateSupport }) => <span className={`tag support ${support}`} title={SUPPORT_TEXT[support]}>{SUPPORT_NAME[support]}</span>
/** How far one value can be trusted, in words. */
export function ValueStanding({ fieldId }: { fieldId: string }) {
  const { state } = useSession()
  const s = valueStatuses(state).get(fieldId)
  return s ? <small className={`standing ${s}`} title={STATUS_MEANS[s]}>{STATUS_NAME[s]}</small> : null
}

export const Problem = ({ children }: { children: ReactNode }) => (children ? <p className="problem" role="alert">{children}</p> : null)

export function Calculation({ result, activeField }: { result: GroupResult; activeField?: string }) {
  const { state } = useSession()
  const support = supportOf(state.project, result)
  if (result.countedIn) return <p className="quiet">These bars run through from the next member and are counted there once ({result.countedIn}).</p>
  return (
    <div className="calc">
      {result.unresolved.length > 0 && (
        <ul className="plain">
          {result.unresolved.map((u) => (
            <li key={u.input + u.reason}><StateMark value="unknown" text={`${label(u.input)}: ${u.reason}`} />{u.fieldId && <> <a href={href('evidence', u.fieldId)}>Review &amp; answer</a></>}</li>
          ))}
        </ul>
      )}
      {result.estimated.length > 0 && <div className="notice"><span className="tag estimate">Estimated</span> {support && <><SupportTag support={support} /> {SUPPORT_TEXT[support]}.</>}<ul className="notes">{result.estimated.map((t) => <li key={t}>{t.replace(/^([A-Za-z0-9 ]+): /, (_, n: string) => `${label(n)}: `)}</li>)}</ul></div>}
      <table className="inputs">
        <caption>Values used</caption>
        <tbody>
          {result.inputs.map((i) => (
            <tr key={i.fieldId} className={i.fieldId === activeField ? 'active' : undefined}>
              <th scope="row"><a href={href('evidence', i.fieldId)}>{label(i.name)}</a></th>
              <td className="num">{i.value}{i.unit === 'mm' ? ' mm' : ''}</td>
              <td><StateMark value={markOf(i.status)} /><ValueStanding fieldId={i.fieldId} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {result.steps.length > 0 && (
        <table className="steps">
          <caption>Working</caption>
          <tbody>
            {result.steps.map((s, i) => (
              <tr key={i}>
                <th scope="row">{s.quantity}<small>{plainFormula(s.formula)}</small></th>
                <td className="num"><small>{s.numbers}</small>{Number(s.value.toFixed(4))} {s.unit === 'nos' ? '' : s.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {result.assumptions.length > 0 && (
        <>
          <h4>Assumed in this calculation</h4>
          <ul className="notes">{result.assumptions.map((a) => <li key={a}>{plainFormula(a)}</li>)}</ul>
        </>
      )}
    </div>
  )
}
