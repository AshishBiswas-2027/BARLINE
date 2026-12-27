// The shared parts of every review question: its briefing, and one entry field for each kind of value.
import { useId } from 'react'
import type { Field } from '../model/project.ts'
import { briefOf } from '../review/brief.ts'
import { formOf, setsOf } from '../review/forms.ts'
import type { Item } from '../review/queue.ts'
import { useSession } from './session.tsx'

export function BriefView({ item }: { item: Item }) {
  const { state } = useSession()
  const b = briefOf(state.project, item)
  // The answer comes first on the screen; its background is one click away.
  const list = (rows: [string, string][]) => <dl className="brief">{rows.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
  return <details className="more"><summary>Why this matters</summary>{list([['Why it matters', b.matters], ['Not certain', b.unsure], ['Known', b.known], ['Look at', b.look], ['How to answer', b.answer], ['After that', b.after]])}</details>
}

/** The entry that fits the value: a list of bar sizes, two numbers for tie sets and links, a length with its unit, or a whole number. */
export function ValueInput({ field, id, value, onChange, invalid, autoFocus }: { field: Field; id: string; value: string; onChange: (text: string) => void; invalid?: boolean; autoFocus?: boolean }) {
  const { state } = useSession()
  const form = formOf(state.project, field)
  const hint = useId()
  const common = { id, 'aria-invalid': !!invalid, 'aria-describedby': hint, autoFocus }
  const [sets, links] = value.includes('+') ? value.split('+') : ['', '']
  return (
    <span className="value-input">
      {form.kind === 'diameter' ? <select {...common} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{form.sizes!.map((d) => <option key={d} value={d}>{d} mm</option>)}</select>
        : form.kind === 'sets' ? (
          <span className="pair">
            <label>Closed tie sets <input {...common} type="number" min={1} max={9} step={1} value={sets} onChange={(e) => onChange(`${e.target.value}+${links}`)} /></label>
            <label>Single links <input type="number" min={0} max={9} step={1} value={links} aria-describedby={hint} onChange={(e) => onChange(`${sets}+${e.target.value}`)} /></label>
          </span>
        ) : <span className="unit"><input {...common} value={value} onChange={(e) => onChange(e.target.value)} inputMode={form.kind === 'note' ? 'text' : form.kind === 'count' ? 'numeric' : 'decimal'} autoComplete="off" />{field.unit === 'mm' ? <span>mm</span> : form.kind === 'count' ? <span>bars or pieces</span> : null}</span>}
      <small id={hint} className="hint">{form.hint}</small>
    </span>
  )
}
/** "3+1" as words, so that no reader has to know the notation. */
export const inWords = (field: Pick<Field, 'name' | 'value'>): string | null => {
  const s = field.name === 'ringSets' ? setsOf(field.value) : null
  return s ? `${s.sets} closed tie ${s.sets === 1 ? 'set' : 'sets'} and ${s.links} single ${s.links === 1 ? 'link' : 'links'}` : null
}
