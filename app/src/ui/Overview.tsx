// F002: how much steel, how sure it is, and the one thing to do next. Everything else opens on request.
import { useMemo } from 'react'
import { evaluate, finalBlockers } from '../review/state.ts'
import { verdict } from '../review/plausibility.ts'
import { findings, RESULT_NAME } from '../review/findings.ts'
import { progress } from '../review/tasks.ts'
import { kg, plural, PriorityMark } from './bits.tsx'
import { Breakdown } from './Breakdown.tsx'
import { ExportBoq } from './Export.tsx'
import { CONNECTION_NAME, CONNECTION_TEXT, connectionRows } from '../review/connections.ts'
import { estimatesBySupport, GAP_NAME, GAP_TEXT, gapsByCause, missingGroups, SUPPORT_NAME, SUPPORT_TEXT } from '../review/estimates.ts'
import { reviewSummary } from '../review/groups.ts'
import { STATUS_MEANS, STATUS_NAME, statusRows } from '../review/status.ts'
import { href, useSession } from './session.tsx'

const KINDS = { footing: 'Footings', column: 'Columns', beam: 'Beams' } as const
/** What each category covers. The assignment fixes these three and nothing else. */
const COVERS = { footing: 'Isolated footings', column: 'Ground floor, plinth to first floor', beam: 'Slab over ground floor' } as const

const SCOPE = { footing: 'isolated footings', column: 'ground-floor columns from plinth to first floor', beam: 'beams at the slab over ground floor' } as const

export function Overview() {
  const { state, items, exceptions } = useSession()
  const { estimate } = evaluate(state.project)
  const { total } = estimate
  const checks = useMemo(() => findings(state, items), [state, items])
  const alarms = checks.filter((c) => c.result === 'attention'), unavailable = checks.filter((c) => c.result === 'not-evaluated')
  const done = useMemo(() => progress(state), [state])
  const v = verdict(state, items)
  const next = exceptions[0]
  const sum = useMemo(() => reviewSummary(state, items), [state, items])
  const support = estimatesBySupport(state.project)
  const missing = missingGroups(state.project)
  const connections = connectionRows(state.project)
  /** The review item that asks about one of these connections, if there is one. */
  const askedAt = (ids: Set<string>) => items.find((i) => i.links.some((l) => ids.has(l.id)) || i.about?.linkIds?.some((l) => ids.has(l)))
  const diameters = Object.keys(total.byDiameter).sort((a, b) => Number(a) - Number(b))
  const kinds = (Object.keys(KINDS) as (keyof typeof KINDS)[]).filter((k) => estimate.members.some((m) => m.kind === k))
  const final = !finalBlockers(state).length
  const missingOf = (k: string) => estimate.members.filter((m) => m.kind === k).flatMap((m) => m.groups).filter((g) => g.kg === null).length

  // Steel by how far its review has come. Each member is in exactly one part.
  const approved = new Set(state.approvals.map((a) => a.memberId))
  const parts = { approved: 0, checked: 0, open: 0 }
  for (const m of estimate.members) parts[approved.has(m.memberId) ? 'approved' : m.verification === 'verified' ? 'checked' : 'open'] += m.knownKg
  const share = (n: number) => `${total.knownKg ? (n / total.knownKg) * 100 : 0}%`
  const listAsked = exceptions.some((i) => i.kind === 'members')

  const steps = [
    { name: 'Decide what is in doubt', left: sum.exceptions + sum.aside, text: sum.exceptions ? `${plural(sum.exceptions, 'decision')}${sum.blockers ? `, ${sum.blockers} ${sum.blockers === 1 ? 'blocks' : 'block'} a calculation` : ''}${listAsked ? '. The member list is one of them' : ''}${sum.aside ? `. ${sum.aside} set aside` : ''}` : sum.aside ? `${sum.aside} set aside` : 'Nothing open', to: href('review') },
    { name: 'Accept or check routine readings', left: sum.routineValues, text: sum.routineValues ? `${plural(sum.routineValues, 'reading')} without a doubt. Checking is optional; accepting them needs your name` : 'None left', to: href('review') },
    { name: 'Approve the quantities', left: done.members - done.approved, text: `${done.approved} of ${done.members} members approved${done.readyToApprove ? `, ${done.readyToApprove} ready` : ''}`, to: href('corrections') },
  ]

  return (
    <main className="overview">
      <header className="project-head">
        <div>
          <h1>{state.project.name}</h1>
          <p>Reinforcement only: {kinds.map((k) => SCOPE[k]).join(', ')}. Revision {state.revision}.</p>
        </div>
        <ExportBoq />
      </header>

      <section className={`verdict ${v.level}`} aria-label="Total and next step">
        <div className="sum">
          <h2>{total.complete ? (final ? 'Total' : 'Total, not approved') : 'Provisional subtotal'}</h2>
          <p className="big num">{kg(total.knownKg)} <span>kg</span></p>
          <ul className="plain sum-parts">
            {total.estimatedKg > 0 && <li><span className="tag estimate">Estimated</span> {kg(total.estimatedKg)} kg of it rests on values the drawings do not give</li>}
            {sum.missingGroups > 0 && <li><strong>{plural(sum.missingGroups, 'bar group')} without a quantity</strong>, not in the subtotal. Their weight is unknown, not zero</li>}
          </ul>
        </div>
        <div className="next-step">
          <h2>{v.title}</h2>
          <p>{v.text}</p>
          {next ? (
            <a className="next" href={href('evidence', next.id)}>
              <span>Recommended next</span>
              <strong>{next.title}</strong>
              <PriorityMark value={next.priority} />
              <span className="button primary">Review &amp; answer</span>
            </a>
          ) : !final && <a className="button primary" href={href('corrections')}>Approve quantities</a>}
        </div>
      </section>

      <section aria-labelledby="steel">
        <h2 id="steel">Reinforcement, kg by bar diameter</h2>
        <div className="scroll">
          <table className="matrix">
            <thead><tr><th scope="col">Category</th><th scope="col" className="num">Members</th>{diameters.map((d) => <th scope="col" className="num" key={d}>{d} mm</th>)}<th scope="col" className="num">All sizes, kg</th><th scope="col" className="num">No quantity</th></tr></thead>
            <tbody>
              {kinds.map((k) => {
                const row = estimate.byKind[k], open = missingOf(k)
                return <tr key={k}><th scope="row"><a href={href('quantities')}>{KINDS[k]}</a><small>{COVERS[k]}</small></th><td className="num">{estimate.members.filter((m) => m.kind === k).length}</td>{diameters.map((d) => <td className="num" key={d}>{row.byDiameter[d] ? kg(row.byDiameter[d]) : '–'}</td>)}<td className="num strong">{kg(row.knownKg)}</td><td className="num">{open ? <span className="open-groups">{plural(open, 'group')}</span> : 'None'}</td></tr>
              })}
            </tbody>
            <tfoot><tr><th scope="row">{total.complete ? 'Total' : 'Provisional subtotal'}</th><td className="num">{estimate.members.length}</td>{diameters.map((d) => <td className="num" key={d}>{kg(total.byDiameter[d])}</td>)}<td className="num grand">{kg(total.knownKg)}</td><td className="num">{sum.missingGroups ? plural(sum.missingGroups, 'group') : 'None'}</td></tr></tfoot>
          </table>
        </div>
      </section>

      <div className="columns">
        <section aria-labelledby="checks">
          <h2 id="checks">Does it make sense?</h2>
          <p className="quiet">{plural(checks.length, 'engineering check')}: {alarms.length} {alarms.length === 1 ? 'needs' : 'need'} attention, {unavailable.length} could not be done. <a href={href('checks')}>Open the engineering checks</a></p>
          {alarms.length > 0 && <ul className="alarms">{alarms.slice(0, 4).map((c) => <li key={c.id}><a href={href('checks', c.id)}>{c.question}</a><span className="result attention">{RESULT_NAME[c.result]}</span><small>{c.found}</small></li>)}{alarms.length > 4 && <li><a href={href('checks')}>{alarms.length - 4} more</a></li>}</ul>}
        </section>
        <section aria-labelledby="left">
          <h2 id="left">What is left</h2>
          <ul className="todo">{steps.map((s) => <li key={s.name} className={s.left ? undefined : 'done'}><a href={s.to}>{s.name}</a><span>{s.text}</span></li>)}</ul>
          <div className="stages">
            <div className="bar" aria-hidden="true"><i className="approved" style={{ width: share(parts.approved) }} /><i className="checked" style={{ width: share(parts.checked) }} /><i className="open" style={{ width: share(parts.open) }} /></div>
            <ul><li className="approved">{kg(parts.approved)} kg approved</li><li className="checked">{kg(parts.checked)} kg checked, not approved</li><li className="open">{kg(parts.open)} kg not fully checked</li>{estimate.open.map((text) => <li className="unknown" key={text}>{text}</li>)}{estimate.exclusions.map((text) => <li key={text}>{text}</li>)}</ul>
          </div>
        </section>
      </div>

      <div className="more-detail">
        <details><summary>Where the steel is</summary><Breakdown /></details>
        {(support.length > 0 || missing.length > 0) && (
          <details>
            <summary>What is estimated, and what is missing</summary>
            <table className="support">
              <caption>The estimated steel is already inside the subtotal</caption>
              <thead><tr><th scope="col">Support</th><th scope="col" className="num">Bar groups</th><th scope="col" className="num">kg</th></tr></thead>
              <tbody>
                {support.map((r) => <tr key={r.support}><th scope="row">{SUPPORT_NAME[r.support]}<small>{SUPPORT_TEXT[r.support]}</small></th><td className="num">{r.groups}</td><td className="num">{kg(r.kg)}</td></tr>)}
                {gapsByCause(state.project).map((g) => <tr key={g.cause}><th scope="row"><a href={href('review')}>No quantity: {GAP_NAME[g.cause].replace(/^./, (c) => c.toLowerCase())}</a><small>{GAP_TEXT[g.cause]}. Not in the subtotal; unknown, not zero</small></th><td className="num">{g.groups}</td><td className="num">Unknown</td></tr>)}
              </tbody>
            </table>
          </details>
        )}
        <details>
          <summary>How far each value was checked</summary>
          <table className="support">
            <thead><tr><th scope="col">Status</th><th scope="col" className="num">Values</th></tr></thead>
            <tbody>{statusRows(state).map((r) => <tr key={r.status}><th scope="row">{STATUS_NAME[r.status]}<small>{STATUS_MEANS[r.status]}</small></th><td className="num">{r.values}</td></tr>)}</tbody>
          </table>
          <p className="quiet">{kg(sum.checkedKg)} kg rests only on values that a person checked. Mass per metre: {estimate.massBasis.name}{estimate.massBasis.verified ? '' : ', not yet checked'}.</p>
        </details>
        {connections.length > 0 && (
          <details>
            <summary>What the beams rest on</summary>
            <table className="support">
              <thead><tr><th scope="col">State</th><th scope="col" className="num">Connections</th><th scope="col">Effect</th></tr></thead>
              <tbody>{connections.map((r) => { const at = r.class === 'checked' ? undefined : askedAt(new Set(r.links.map((l) => l.id))); return <tr key={r.class}><th scope="row">{at ? <a href={href('evidence', at.id)}>{CONNECTION_NAME[r.class]}</a> : CONNECTION_NAME[r.class]}<small>{CONNECTION_TEXT[r.class]}</small></th><td className="num">{r.links.length}</td><td>{r.stops ? `${r.stops} ${r.stops === 1 ? 'stops' : 'stop'} a calculation` : 'Stops no calculation'}</td></tr> })}</tbody>
            </table>
          </details>
        )}
      </div>
    </main>
  )
}
