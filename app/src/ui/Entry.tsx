// Enters one value, or all missing values of one note together. The text is kept while the reviewer looks at another part.
import { useState, type FormEvent, type ReactNode } from 'react'
import type { Field } from '../model/project.ts'
import type { ReviewState } from '../review/state.ts'
import { askFor } from '../review/brief.ts'
import { formOf, readEntry } from '../review/forms.ts'
import { label } from '../review/labels.ts'
import { membersOf } from '../review/target.ts'
import { inWords, ValueInput } from './Answer.tsx'
import { Problem, withUnit } from './bits.tsx'
import { Correction } from './Correction.tsx'
import { GateLine, useAnswer, useDesk } from './desk.tsx'
import { go, useDraft, useRoute, useSession } from './session.tsx'

const some = (ids: string[]) => (ids.length > 8 ? `${ids.slice(0, 7).join(', ')} and ${ids.length - 7} more` : ids.join(', '))

/** `ask` puts the question for these values above them. */
export function EditValue({ fields, close, similar, ask, cannot, saved }: { fields: Field[]; close?: () => void; similar?: Field[]; ask?: boolean; cannot?: ReactNode; saved?: (after: ReviewState, fieldId: string) => void }) {
  const { state } = useSession()
  const { arg } = useRoute()
  const desk = useDesk()
  const ids = fields.map((f) => f.id)
  const answer = useAnswer(ids)
  // The name starts differently from the other drafts on purpose: saving one part must not clear what was typed for the next.
  const [draft, setDraft] = useDraft(`entry>${arg}:${ids.join()}`)
  const texts: Record<string, string> = draft ? JSON.parse(draft) : {}
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [field] = fields
  const filled = fields.filter((f) => texts[f.id]?.trim())
  if (ready && filled.length) return <Correction field={filled[0]} value={texts[filled[0].id]} together={filled.slice(1).map((f) => ({ field: f, value: texts[f.id] }))} asked={ids} back={() => setReady(false)} similar={fields.length === 1 ? similar : undefined}
    saved={(after, id) => { setDraft(''); setReady(false); (saved ?? ((_, x) => go('evidence', x)))(after, id) }} />
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!filled.length) return setError(`${formOf(state.project, field).error}.`)
    for (const f of filled) {
      const read = readEntry(state.project, f, texts[f.id])
      if (read === null) return setError(`${fields.length > 1 ? `${label(f.name)}: ` : ''}${formOf(state.project, f).error}.`)
      if (read === f.value && !f.gapFill) return setError('This is already the current value.')
    }
    const away = answer.preview()
    if (away) return setError(away)
    setError(null)
    setReady(true)
  }
  const form = formOf(state.project, field).kind
  const members = membersOf(desk.project, field.owner)
  return (
    <form className="answer" onSubmit={submit}>
      {ask && <h2 className="ask">{askFor(state.project, ids, members)}</h2>}
      <GateLine fieldIds={ids} />
      {fields.map((f, i) => (
        <div key={f.id} className="entry-row">
          <label htmlFor={i ? `new-value-${i}` : 'new-value'}>{f.value === null ? label(f.name) : `Correct ${label(f.name).toLowerCase()}, now ${inWords(f) ?? withUnit(f.value, f.unit)}`}</label>
          <ValueInput id={i ? `new-value-${i}` : 'new-value'} field={f} autoFocus={!i && !ask} value={texts[f.id] ?? ''} onChange={(t) => { setDraft(JSON.stringify({ ...texts, [f.id]: t })); setError(null) }} invalid={!!error} />
        </div>
      ))}
      {fields.length > 1 && <p className="hint">Leave a field empty if the note does not show it. That steel then stays out of the total.</p>}
      {members.length > 1 && <p className="hint">Shared by {some(members)}. You can limit it to some of them in the preview.</p>}
      {(form === 'sets' || form === 'note') && <p className="hint">This corrects the note only. It does not say where the ties run, so it gives no quantity by itself.</p>}
      <Problem>{error}</Problem>
      <div className="actions main"><button className="primary">Preview change</button>{close && <button type="button" onClick={close}>Cancel</button>}{cannot}</div>
    </form>
  )
}
