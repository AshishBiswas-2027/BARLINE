// What a change does to the steel, and taking a change back.
import { useMemo, useState } from 'react'
import { previewUndo, undo, undoBlocker, type Impact, type Revision } from '../review/state.ts'
import { kg, NameField, plural, Problem, signedKg } from './bits.tsx'
import { useSession } from './session.tsx'

const listed = (names: string[]) => (names.length > 4 ? `${names.slice(0, 3).join('; ')} and ${names.length - 3} more` : names.join('; '))
/** Kilograms before and after, for any previewed change. Long lists show the largest changes first. */
export function ImpactTable({ impact, past }: { impact: Impact; /** Something that already happened: approvals are not foretold. */ past?: boolean }) {
  const [all, setAll] = useState(false)
  const size = (m: Impact['members'][number]) => (m.kgBefore === null || m.kgAfter === null ? Infinity : Math.abs(m.kgAfter - m.kgBefore))
  const rows = useMemo(() => [...impact.members].sort((a, b) => (size(a) === size(b) ? 0 : size(b) - size(a))), [impact])
  const shown = all ? rows : rows.slice(0, 8)
  const { totalBefore, totalAfter } = impact
  return (
    <>
      <table className="impact">
        <caption className="visually-hidden">Effect on the steel, kg</caption>
        <thead><tr><th scope="col">kg</th><th scope="col" className="num">Before</th><th scope="col" className="num">After</th><th scope="col" className="num">Change</th></tr></thead>
        <tbody>
          {shown.map((m) => <tr key={m.memberId}><th scope="row">{m.memberId}</th><td className="num">{m.kgBefore === null ? 'Unknown' : kg(m.kgBefore)}</td><td className="num">{m.kgAfter === null ? 'Unknown' : kg(m.kgAfter)}</td><td className="num">{m.kgBefore === null || m.kgAfter === null ? 'Unknown' : signedKg(m.kgAfter - m.kgBefore)}</td></tr>)}
          {!rows.length && <tr><td colSpan={4}>No member changes.</td></tr>}
        </tbody>
        <tfoot><tr><th scope="row">Project total{totalAfter.complete ? '' : ', known part'}</th><td className="num">{kg(totalBefore.knownKg)}</td><td className="num">{kg(totalAfter.knownKg)}</td><td className="num">{signedKg(totalAfter.knownKg - totalBefore.knownKg)}</td></tr></tfoot>
      </table>
      {rows.length > 8 && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show the largest changes only' : `Show all ${rows.length} members`}</button>}
      <ul className="notes">
        {Object.keys(impact.byKind).length > 1 && <li>{Object.entries(impact.byKind).map(([k, n]) => `${k}s ${signedKg(n)} kg`).join(', ').replace(/^./, (c) => c.toUpperCase())}</li>}
        {impact.becomesKnown.length > 0 && <li><strong>{plural(impact.becomesKnown.length, 'bar group')} {impact.becomesKnown.length === 1 ? 'gets' : 'get'} a quantity</strong> that was unknown: {listed(impact.becomesKnown)}</li>}
        {impact.becomesUnknown.length > 0 && <li><strong>{plural(impact.becomesUnknown.length, 'bar group')} {impact.becomesUnknown.length === 1 ? 'loses its' : 'lose their'} quantity.</strong> The steel leaves the total, but it is unknown, not zero: {listed(impact.becomesUnknown)}</li>}
        {Math.abs(totalAfter.estimatedKg - totalBefore.estimatedKg) > 0.004 && <li>Estimated part of the total: {kg(totalBefore.estimatedKg)} to {kg(totalAfter.estimatedKg)} kg</li>}
        {Object.entries(impact.byDiameter).map(([d, n]) => <li key={d}>{d} mm bars: {signedKg(n)} kg</li>)}
        {!past && <li>{impact.withdraws.length ? <strong>Approval of {impact.withdraws.join(', ')} will be withdrawn</strong> : 'No approval is affected'}</li>}
      </ul>
    </>
  )
}

/** Takes one change back. Shows what that does to the total and the approvals before anything is saved. */
export function UndoChange({ revision: r }: { revision: Revision }) {
  const { state, act, saving } = useSession()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!r.changes.length || undoBlocker(state, r.id)) return null
  if (!asking) return <button type="button" className="link" aria-label={`Undo change ${r.id}`} onClick={() => { setError(null); setAsking(true) }}>Undo</button>
  const { totalBefore, totalAfter, withdraws } = previewUndo(state, r.id)
  const change = totalAfter.knownKg - totalBefore.knownKg
  return (
    <div className="answer">
      <p>{Math.abs(change) < 0.005 ? 'The total stays the same.' : `The total goes from ${kg(totalBefore.knownKg)} to ${kg(totalAfter.knownKg)} kg (${signedKg(change)}).`} {withdraws.length ? <strong>Approval of {withdraws.join(', ')} will be withdrawn.</strong> : 'No approval is affected.'}</p>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions"><button type="button" className="primary" disabled={saving} onClick={() => void act((s, who) => undo(s, r.id, { ...who, reason: `Undo change ${r.id}` }), `Change ${r.id} is undone.`).then(setError)}>Undo change {r.id}</button><button type="button" onClick={() => setAsking(false)}>Keep it</button></div>
    </div>
  )
}
