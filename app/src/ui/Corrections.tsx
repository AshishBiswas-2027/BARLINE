// F005: what waits for a check, what can be approved, and what stops the rest. Every correction itself is made beside its drawing.
import { useMemo, useState } from 'react'
import { approvalBlockers, approve, evaluate, finalBlockers, openExceptions, type Approval } from '../review/state.ts'
import { reviewSummary } from '../review/groups.ts'
import { isClosed } from '../model/project.ts'
import { kg, NameField, plural, Problem, StateMark, when } from './bits.tsx'
import { AcceptUnchecked } from './Quantities.tsx'
import { href, useKept, useSession } from './session.tsx'

const some = (ids: string[], n = 8) => (ids.length > n ? `${ids.slice(0, n - 2).join(', ')} and ${ids.length - n + 2} more` : ids.join(', '))

export function Corrections() {
  const { state, items, exceptions, act, saving } = useSession()
  const { project, approvals, revisions } = state
  const { estimate } = evaluate(project)
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useKept<'blocked' | 'approved'>('corrections', 'blocked')
  const sum = useMemo(() => reviewSummary(state, items), [state, items])
  const given = useMemo(() => new Map(approvals.map((a) => [a.memberId, a])), [approvals])
  const members = useMemo(() => {
    const asked = new Map<string, typeof items>()
    for (const i of exceptions) if (i.kind !== 'members') for (const m of i.memberIds) asked.set(m, [...(asked.get(m) ?? []), i])
    return estimate.members.filter((m) => !given.has(m.memberId)).map((m) => {
      const all = approvalBlockers(project, m.memberId), hard = openExceptions(project, m.memberId)
      const doubts = asked.get(m.memberId) ?? []
      return { id: m.memberId, kg: m.complete ? m.knownKg : null, doubts, hard, state: !all.length ? 'ready' as const : !hard.length && !doubts.length ? 'acceptable' as const : 'blocked' as const }
    })
  }, [project, estimate, exceptions, given])
  const of = (s: (typeof members)[number]['state']) => members.filter((m) => m.state === s)
  const ready = of('ready').map((m) => m.id), acceptable = of('acceptable').map((m) => m.id), blocked = of('blocked')
  const recheck = items.filter((i) => i.kind === 'recheck')
  const aside = items.filter((i) => i.status !== 'open')
  const engineer = (project.questions ?? []).filter((q) => (isClosed(q) ? q.needsEngineer && q.resolution?.role !== 'engineer' : q.status === 'ENGINEER_CLARIFICATION'))
  // Only what is still without an approval: a member approved again needs no second look.
  const withdrawn = useMemo(() => {
    const last = new Map<string, { by: number; reason: string }>()
    for (const r of revisions) for (const a of r.withdrawn) last.set(a.memberId, { by: r.id, reason: r.reason })
    return [...last].filter(([id]) => !given.has(id))
  }, [revisions, given])
  const final = finalBlockers(state)
  const other = final.filter((b) => !b.memberId)

  return (
    <main className="corrections">
      <header className="bar-head">
        <h1>Corrections and approval</h1>
        <p>{approvals.length} of {plural(estimate.members.length, 'member')} approved, in revision {state.revision}.</p>
      </header>
      <section className={`verdict ${final.length ? 'review' : 'clear'}`}>
        <div>
          <h2>{final.length ? 'The estimate cannot be called final yet' : 'Every quantity is approved'}</h2>
          <p>{final.length ? <>{ready.length + acceptable.length ? `${plural(ready.length + acceptable.length, 'member')} can be approved now. ` : ''}{blocked.length ? `${plural(blocked.length, 'member')} ${blocked.length === 1 ? 'waits' : 'wait'} for a decision. ` : ''}{state.memberList ? '' : 'The member list is not confirmed. '}A draft can be exported at any time.</> : 'The workbook will be marked APPROVED. An approval is a note by the named reviewer, not a design certificate.'}</p>
        </div>
        {exceptions[0] ? <a className="button primary" href={href('evidence', exceptions[0].id)}>Open the next decision</a> : <a className="button" href={href('export')}>Go to export</a>}
      </section>

      <div className="ready-grid">
        <section aria-labelledby="ready">
          <h2 id="ready">Ready to approve <small>Every value was compared by a person or accepted as an assumption</small></h2>
          {ready.length ? <><p>{some(ready)}</p><NameField /><div className="actions"><button type="button" className="primary" disabled={saving} onClick={() => void act((s, who) => approve(s, ready, who), `${some(ready)} approved.`).then(setError)}>Approve {ready.length === 1 ? ready[0] : `${ready.length} ready members`}</button></div></> : <p className="quiet">No member yet.</p>}
          <Problem>{error}</Problem>
        </section>
        <section aria-labelledby="acceptable">
          <h2 id="acceptable">No open doubt, but not compared <small>May be approved, if you accept that nobody compared the values</small></h2>
          {acceptable.length ? <AcceptUnchecked key={acceptable.join()} ids={acceptable} /> : <p className="quiet">No member at the moment.</p>}
        </section>
      </div>

      {(recheck.length > 0 || withdrawn.length > 0 || engineer.length > 0 || aside.length > 0) && (
        <div className="ready-grid">
          {(recheck.length > 0 || withdrawn.length > 0) && (
            <section aria-labelledby="after"><h2 id="after">After a correction</h2>
              <ul className="rows">
                {recheck.map((i) => <li key={i.id}><a href={href('evidence', i.id)}>{i.title}</a><small>Corrected, and waits for a check. {some(i.memberIds)}</small></li>)}
                {withdrawn.map(([id, w]) => <li key={id}><a href={href('quantities', id)}>{id}</a><small>Approval withdrawn by <a href={href('history')}>change {w.by}</a>: {w.reason}</small></li>)}
              </ul>
            </section>
          )}
          {(engineer.length > 0 || aside.length > 0) && (
            <section aria-labelledby="waiting"><h2 id="waiting">Set aside or with the engineer <small>These still block approval. Nothing was sent to anyone</small></h2>
              <ul className="rows">
                {engineer.map((q) => <li key={q.id}><a href={href('evidence', q.id)}>{q.title}</a><small>{isClosed(q) ? 'Answered by the estimator. The structural engineer has not confirmed it' : `For the structural engineer: ${q.resolution?.note ?? 'no note'}`}</small></li>)}
                {aside.filter((i) => !engineer.some((q) => q.id === i.id)).map((i) => <li key={i.id}><a href={href('evidence', i.id)}>{i.title}</a><small>{i.status === 'deferred' ? 'Set aside' : 'Waiting for information'}. {some(i.memberIds)}</small></li>)}
              </ul>
            </section>
          )}
        </div>
      )}

      <section aria-labelledby="members">
        <div className="bar-head"><h2 id="members">Members</h2>
          <div className="tabs" role="group" aria-label="List"><button type="button" aria-pressed={show === 'blocked'} onClick={() => setShow('blocked')}>Still blocked ({blocked.length})</button><button type="button" aria-pressed={show === 'approved'} onClick={() => setShow('approved')}>Approved ({approvals.length})</button></div>
        </div>
        {show === 'blocked' ? (blocked.length ? (
          <table className="list"><thead><tr><th scope="col">Member</th><th scope="col">What it waits for</th><th scope="col" className="num">Steel now, kg</th></tr></thead>
            <tbody>{blocked.map((m) => <tr key={m.id}><th scope="row"><a href={href('quantities', m.id)}>{m.id}</a></th><td data-label="Waits for">{m.doubts[0] ? <><a href={href('evidence', m.doubts[0].id)}>{m.doubts[0].title}</a>{m.doubts.length > 1 && <small>and {plural(m.doubts.length - 1, 'more decision')}</small>}</> : m.hard[0]?.reason}</td><td className="num" data-label="Steel now, kg">{m.kg === null ? 'Unknown' : kg(m.kg)}</td></tr>)}</tbody></table>
        ) : <p className="quiet">Nothing is blocked by an open decision.</p>) : approvals.length ? (
          <table className="list"><thead><tr><th scope="col">Member</th><th scope="col">Approved by</th><th scope="col">Basis</th><th scope="col" className="num">kg</th></tr></thead>
            <tbody>{approvals.map((a: Approval) => <tr key={a.memberId}><th scope="row"><a href={href('quantities', a.memberId)}>{a.memberId}</a></th><td data-label="Approved by">{a.by}<small>{when(a.at)}, change {a.revision}</small></td><td data-label="Basis">{a.unchecked ? <StateMark value="unchecked" text={`${plural(a.unchecked.fieldIds.length, 'value')}${a.unchecked.linkIds.length ? ` and ${plural(a.unchecked.linkIds.length, 'connection')}` : ''} accepted, not compared`} /> : <StateMark value="checked" text="Every value settled" />}</td><td className="num" data-label="kg">{kg(a.kg)}</td></tr>)}</tbody></table>
        ) : <p className="quiet">No quantity is approved yet.</p>}
        {other.length > 0 && <details><summary>Also open for the whole estimate ({other.length})</summary><ul className="notes">{other.map((b) => <li key={b.reason}>{b.reason.replace(/^./, (c) => c.toUpperCase())}</li>)}</ul></details>}
      </section>

      <p className="quiet">To correct a value, open it from the <a href={href('quantities')}>reinforcement BOQ</a> or the <a href={href('review')}>risk queue</a>: the drawing stands beside it. {revisions.length ? <><a href={href('history')}>{plural(revisions.length, 'change')}</a> so far; most can be undone.</> : 'Nothing has been changed yet.'} {sum.accepted ? `${plural(sum.accepted, 'value')} accepted without comparison stay marked.` : ''}</p>
    </main>
  )
}
