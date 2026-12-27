// Preview, then save. The preview is calculated on a copy; leaving this form changes nothing.
import { useMemo, useState, type FormEvent } from 'react'
import { typeChain, type Box, type Field } from '../model/project.ts'
import { commitCorrection, previewCorrection, type Preview, type ReviewState } from '../review/state.ts'
import { label, ownerLabel } from '../review/labels.ts'
import { exactPlaces, markKey, type Target } from '../review/target.ts'
import { kg, NameField, Problem, signedKg, withUnit } from './bits.tsx'
import { GateLine, useAnswer } from './desk.tsx'
import { go, useSession } from './session.tsx'
import { ImpactTable } from './Impact.tsx'

const NONE: { field: Field; value: string }[] = []
const REASONS = ['The software misread the drawing', 'Another note or sheet governs', 'The drawing was revised']

/** `similar` are other values the reviewer may correct in the same way. None is chosen for them. */
export function Correction({ field, value, together = NONE, asked, back, similar = [], saved }: { field: Field; value: string; /** Other values of the same note, saved in the same step. */ together?: { field: Field; value: string }[]; /** Every value the open form asks for. */ asked: string[]; back: () => void; similar?: Field[]; saved?: (after: ReviewState, fieldId: string) => void }) {
  const { state, act, saving } = useSession()
  const answer = useAnswer(asked)
  /** What was selected when this preview was made. Another value, place or revision makes it out of date. */
  const [shownFor, setShownFor] = useState<Target>(answer.selection)
  const members = useMemo(() => {
    const p = state.project
    const typeId = p.types.find((t) => t.id === field.owner)?.id ?? p.groups.find((g) => g.id === field.owner)?.owner
    const own = new Set(p.fields.filter((f) => f.overrides === field.id).map((f) => f.owner))
    return p.members.filter((m) => m.inScope && (typeId ? typeChain(p, m.typeId).includes(typeId) : false) && !own.has(m.id) && !own.has(m.typeId)).map((m) => m.id)
  }, [state.project, field])
  /** null: everyone who shares the value. Otherwise only the named members. */
  const [only, setOnly] = useState<string[] | null>(null)
  const [also, setAlso] = useState<string[]>([])
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  // Only the place that is highlighted can be named as the source, and only while its drawing is here.
  const box = exactPlaces(field).find((b) => markKey(b) === shownFor.mark)
  const usable = !!box && answer.file
  const [chosenBasis, setBasis] = useState<'drawing' | 'assumption'>('drawing')
  const basis = usable ? chosenBasis : 'assumption'
  const [assumption, setAssumption] = useState('')
  const [error, setError] = useState<string | null>(null)

  // Kept from when the form opened, so a change made elsewhere is caught as out of date instead of being overwritten.
  const [base, setBase] = useState(state)
  const preview = useMemo((): Preview | string => {
    try { return previewCorrection(base, { fieldId: field.id, value, ...(together.length ? { together: together.map((t) => ({ fieldId: t.field.id, value: t.value })) } : {}), ...(only ? { memberIds: only } : {}), ...(also.length && !only ? { alsoFieldIds: also } : {}) }) } catch (e) { return (e as Error).message }
  }, [base, field.id, value, together, only, also])
  if (typeof preview === 'string') return <div className="answer"><Problem>{preview}</Problem><div className="actions"><button type="button" onClick={back}>Enter another value</button>{(only || also.length > 0) && <button type="button" onClick={() => { setOnly(null); setAlso([]) }}>Start again with the scope</button>}</div></div>

  const stale = base.revision !== state.revision
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const text = reason === 'other' ? other.trim() : reason
    if (!text) return setError('Choose the reason for the change.')
    if (basis === 'assumption' && !assumption.trim()) return setError('Write the assumption, so that others can judge it.')
    const mixed = answer.commit(basis, shownFor)
    if (mixed) return setError(mixed)
    let after = state
    const problem = await act((s, who) => (after = commitCorrection(s, preview, { ...who, reason: text, ...(basis === 'assumption' ? { assumption: assumption.trim() } : { evidence: [box!] }) })), `Change saved. New total ${kg(preview.totalAfter.knownKg)} kg.`)
    setError(problem)
    if (!problem) (saved ?? ((_, id) => go('evidence', id)))(after, preview.after.id)
  }
  const sheet = (b: Box) => state.project.sources.find((s) => s.id === b.source)?.sheets.find((s) => s.page === b.page)?.sheet || `page ${b.page}`

  const change = preview.totalAfter.knownKg - preview.totalBefore.knownKg
  const touched = new Set([...preview.members.map((m) => m.memberId), ...preview.keepOwnValue])
  const calm = state.project.members.filter((m) => m.inScope && !touched.has(m.id) && !(only ?? members).includes(m.id)).map((m) => m.id)
  return (
    <form className="correction" onSubmit={save}>
      <h2>Preview of the correction</h2>
      <p className="swap">{label(field.name)} <del>{withUnit(preview.before?.value ?? field.value, field.unit)}</del> <ins>{withUnit(preview.after.value, field.unit)}</ins></p>
      {preview.changes.length > 1 && together.length > 0 && !only && preview.changes.slice(1).map((c) => c.list === 'fields' && c.after && <p className="swap" key={c.after.id}>{label(c.after.name)} <del>{withUnit(c.before?.value ?? null, c.after.unit)}</del> <ins>{withUnit(c.after.value, c.after.unit)}</ins></p>)}
      <p className="delta"><span className="num">{kg(preview.totalBefore.knownKg)}</span> <span aria-hidden="true">to</span><span className="visually-hidden">becomes</span> <strong className="num">{kg(preview.totalAfter.knownKg)} kg</strong> <span className="num">{Math.abs(change) < 0.005 ? 'no change' : signedKg(change)}</span></p>
      {members.length > 1 && (
        <fieldset>
          <legend>Apply to</legend>
          <label><input type="radio" name="scope" checked={!only} onChange={() => setOnly(null)} /> All {members.length} members that share it{members.length <= 12 ? `: ${members.join(', ')}` : ''}</label>
          <label><input type="radio" name="scope" checked={!!only} onChange={() => { setOnly([members[0]]); setAlso([]) }} /> Only the members I choose</label>
          {only && <div className="picks">{members.map((m) => <label key={m}><input type="checkbox" checked={only.includes(m)} onChange={() => setOnly(only.length === 1 && only[0] === m ? only : toggle(only, m))} /> {m}</label>)}</div>}
        </fieldset>
      )}
      {similar.length > 0 && !only && (
        <fieldset>
          <legend>Similar values, now also {withUnit(field.value, field.unit)}</legend>
          <p className="hint">Tick the ones the same correction is right for. Nothing else changes.</p>
          <div className="picks">{similar.map((f) => <label key={f.id}><input type="checkbox" checked={also.includes(f.id)} onChange={() => setAlso(toggle(also, f.id))} /> {ownerLabel(state.project, f.owner)}</label>)}</div>
          <button type="button" className="link" onClick={() => setAlso(also.length === similar.length ? [] : similar.map((f) => f.id))}>{also.length === similar.length ? 'Choose none' : `Choose all ${similar.length}`}</button>
        </fieldset>
      )}
      <ImpactTable impact={preview} />
      {preview.keepOwnValue.length > 0 && <p>{preview.keepOwnValue.join(', ')} {preview.keepOwnValue.length === 1 ? 'keeps its' : 'keep their'} own value.</p>}
      <p className="calm">{calm.length ? `Unchanged: ${calm.slice(0, 4).join(', ')}${calm.length > 4 ? ` and ${calm.length - 4} other members` : ''}.` : ''}{only && members.length > only.length ? ` ${members.filter((m) => !only.includes(m)).slice(0, 6).join(', ')} keep the shared value.` : ''}</p>
      <div className="field">
        <label htmlFor="reason">Reason</label>
        <select id="reason" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Choose…</option>{REASONS.map((r) => <option key={r}>{r}</option>)}<option value="other">Another reason…</option></select>
        {reason === 'other' && <input aria-label="Your reason" autoFocus value={other} onChange={(e) => setOther(e.target.value)} />}
      </div>
      <div className="field">
        <label htmlFor="basis">Based on</label>
        <select id="basis" value={basis} onChange={(e) => setBasis(e.target.value as typeof chosenBasis)}>{usable && <option value="drawing">The highlighted value, sheet {sheet(box)}</option>}<option value="assumption">An assumption, not shown on the drawing</option></select>
        {basis === 'assumption' && <input aria-label="Assumption" placeholder="For example: same as beam B1…" value={assumption} onChange={(e) => setAssumption(e.target.value)} />}
      </div>
      <GateLine fieldIds={asked} />
      <NameField />
      {stale && <Problem>The estimate changed after this preview.</Problem>}
      <Problem>{error}</Problem>
      <div className="actions main">
        {stale ? <button type="button" className="primary" onClick={() => { setBase(state); setShownFor(answer.selection); setError(null) }}>Preview again</button> : <button className="primary" disabled={saving}>Save change</button>}
        <button type="button" onClick={back}>Cancel</button>
      </div>
    </form>
  )
}
