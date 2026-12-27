// Kg by bar size and by category, on one scale. A table, so every bar also stands there in numbers.
import { useMemo } from 'react'
import { ALL_BOQ, breakdown, type BoqView, type BreakdownRow } from '../review/breakdown.ts'
import { kg, plural } from './bits.tsx'
import { href, setKept, useSession } from './session.tsx'

/** `pick` is for the BOQ itself, which is already open and only changes its filter. */
export function Breakdown({ pick }: { pick?: (view: Partial<BoqView>) => void }) {
  const { id, state } = useSession()
  const b = useMemo(() => breakdown(state.project), [state.project])
  const estimated = b.byKind.some((r) => r.estimatedKg > 0)
  const chart = (title: string, first: string, rows: BreakdownRow[], view: (key: string) => Partial<BoqView>) => (
    <table className="breakdown">
      <caption>{title}</caption>
      <thead><tr><th scope="col">{first}</th><th className="track" aria-hidden="true" /><th scope="col" className="num">Known, kg</th>{estimated && <th scope="col" className="num">Of it estimated, kg</th>}<th scope="col">Without quantity</th></tr></thead>
      <tbody>
        {rows.map((r) => {
          const known = r.drawnKg + r.estimatedKg, width = (n: number) => `${b.scaleKg > 0 ? (n / b.scaleKg) * 100 : 0}%`
          const open = () => (pick ? pick(view(r.key)) : setKept(id, 'quantities', { ...ALL_BOQ, ...view(r.key) }))
          return (
            <tr key={r.key}>
              <th scope="row">{pick ? <button type="button" className="link" onClick={open}>{r.label}</button> : <a href={href('quantities')} onClick={open}>{r.label}</a>}</th>
              <td className="track" aria-hidden="true"><div>{r.drawnKg > 0 && <i className="drawn" style={{ width: width(r.drawnKg) }} />}{r.estimatedKg > 0 && <i className="guessed" style={{ width: width(r.estimatedKg) }} />}{r.unknownGroups > 0 && <i className="unknown">?</i>}</div></td>
              <td className="num" data-label="Known, kg">{known > 0 || !r.unknownGroups ? kg(known) : 'Unknown'}</td>
              {estimated && <td className="num" data-label="Of it estimated, kg">{r.estimatedKg > 0 ? kg(r.estimatedKg) : '–'}</td>}
              <td data-label="Without quantity">{r.unknownGroups ? plural(r.unknownGroups, 'bar group') : 'None'}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
  if (!b.byKind.length) return <p className="quiet">No member is in the estimate yet.</p>
  return (
    <div className="breakdowns">
      <ul className="legend"><li className="drawn">From the drawings</li>{estimated && <li className="guessed">Estimated</li>}<li className="unknown">Weight unknown, its length says nothing</li></ul>
      {chart('By bar size', 'Bar size', b.byDiameter, (diameter) => ({ diameter }))}
      {chart('By category', 'Category', b.byKind, (kind) => ({ kind: kind as BoqView['kind'] }))}
      <p className="quiet">Both charts use one scale. {b.noSize > 0 && `${plural(b.noSize, 'bar group')} ${b.noSize === 1 ? 'has' : 'have'} no known bar size, so only the category shows ${b.noSize === 1 ? 'it' : 'them'}.`}</p>
    </div>
  )
}
