// The append-only record: what changed, who did it, and what it did to the total.
import { useMemo, useState } from 'react'
import type { Field } from '../model/project.ts'
import { label, ownerLabel } from '../review/labels.ts'
import { sinceRevision, type Revision } from '../review/state.ts'
import { kg, plural, signedKg, when, withUnit } from './bits.tsx'
import { ExportFeedback } from './Export.tsx'
import { href, useSession } from './session.tsx'
import { ImpactTable, UndoChange } from './Impact.tsx'
import { STATUS_TEXT } from './Task.tsx'

/** The estimate of an earlier revision beside the present one. It only looks; undo is separate. */
function Compare() {
  const { state } = useSession()
  const [from, setFrom] = useState(0)
  const change = useMemo(() => sinceRevision(state, Math.min(from, state.revision)), [state, from])
  return (
    <details className="compare">
      <summary>Compare an earlier revision with now</summary>
      <label className="inline">From <select value={from} onChange={(e) => setFrom(Number(e.target.value))}><option value={0}>the start, before any change</option>{state.revisions.slice(0, -1).map((r) => <option key={r.id} value={r.id}>revision {r.id}, {ACTION[r.action].toLowerCase()}, {when(r.at)}</option>)}</select></label>
      <p>{change.values ? `${plural(change.values, 'record')} changed since then, checks not counted.` : 'No value changed since then.'}</p>
      <ImpactTable impact={change} past />
    </details>
  )
}

const ACTION: Record<Revision['action'], string> = { correct: 'Corrected', verify: 'Checked', 'cross-check': 'Compared automatically', 'set-aside': 'Set aside', link: 'Connection recorded', approve: 'Approved', 'member-list': 'Member list confirmed', recheck: 'Recalculated', question: 'Question answered', undo: 'Undone', judge: 'Unusual quantity judged' }

export function History() {
  const { state } = useSession()
  const describe = (r: Revision) => {
    if (r.action === 'approve') return r.approved.join(', ')
    if (r.action === 'member-list') return plural(state.project.members.filter((m) => m.inScope).length, 'member')
    if (r.action === 'judge') return `Steel of ${r.about}`
    if (r.action === 'undo') return `Change ${r.undoes} was taken back`
    const asked = r.changes.find((c) => c.list === 'questions')
    if (asked?.list === 'questions') { const q = (asked.after ?? asked.before)!; return <><a href={href('evidence', q.id)}>{q.title}</a>: {STATUS_TEXT[q.status].toLowerCase()}{q.resolution?.option ? `, ${q.options.find((o) => o.id === q.resolution!.option)?.label}` : ''}</> }
    const fields = r.changes.flatMap((c) => (c.list === 'fields' && c.after ? [{ before: c.before, after: c.after }] : []))
    if (r.action === 'correct' && fields.length) {
      const { before, after } = fields[0]
      const old: Field | undefined = before ?? state.project.fields.find((f) => f.id === after.overrides)
      return <><a href={href('evidence', after.id)}>{label(after.name)}, {ownerLabel(state.project, after.owner)}</a>: {withUnit(old?.value ?? null, after.unit)} to {withUnit(after.value, after.unit)}{fields.length > 1 ? `, and ${plural(fields.length - 1, 'more value')}` : ''}</>
    }
    const links = r.changes.flatMap((c) => (c.list === 'links' && c.after ? [`${c.after.from} to ${c.after.to}`] : []))
    const names = [...fields.map((c) => `${label(c.after.name)}, ${ownerLabel(state.project, c.after.owner)}`), ...links]
    return names.length > 3 ? `${names.slice(0, 2).join('; ')} and ${names.length - 2} more` : names.join('; ')
  }
  return (
    <main className="history">
      <header className="bar-head"><h1>Activity history</h1><p>{state.revision ? `${plural(state.revision, 'change')}, newest first. Entries are never edited or removed.` : 'Nothing has changed yet. Checks, corrections and approvals will be listed here.'}</p>{state.revision > 0 && <ExportFeedback />}</header>
      {state.revision > 0 ? <Compare /> : <div className="empty"><p>Start with the first decision. Its answer will appear here with your name, the reason and the effect in kg, and it can be undone.</p><a className="button primary" href={href('review')}>Open the risk queue</a></div>}
      {state.revision > 0 && (
        <table className="list">
          <thead><tr><th scope="col" className="num">No.</th><th scope="col">What happened</th><th scope="col">Reason and basis</th><th scope="col">By</th><th scope="col" className="num">Total after, kg</th><th scope="col" className="num">Change, kg</th><th><span className="visually-hidden">Undo</span></th></tr></thead>
          <tbody>
            {[...state.revisions].reverse().map((r) => {
              const change = r.after.knownKg - r.before.knownKg
              return (
                <tr key={r.id}>
                  <td className="num">{r.id}</td>
                  <th scope="row">{ACTION[r.action]}<small>{describe(r)}</small>{r.withdrawn.length > 0 && <small className="withdrawn">Approval withdrawn: {r.withdrawn.map((a) => a.memberId).join(', ')}</small>}</th>
                  <td data-label="Reason">{r.reason}{r.assumption && <small>Assumption: {r.assumption}</small>}</td>
                  <td data-label="By">{r.by}<small>{when(r.at)}</small></td>
                  <td className="num" data-label="Total after, kg">{kg(r.after.knownKg)}{r.after.complete ? '' : ' known'}</td>
                  <td className="num" data-label="Change, kg">{Math.abs(change) < 1e-9 ? '–' : signedKg(change)}</td>
                  <td><UndoChange revision={r} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </main>
  )
}
