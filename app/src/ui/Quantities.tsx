// F001: every member's steel, how it was worked out, and its approval.
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { approvalBlockers, approve, evaluate, uncheckedScope, type Blocker } from '../review/state.ts'
import type { MemberResult } from '../engine/calculate.ts'
import { ALL_BOQ, addAmounts, boqRows, drawingValueOf, isFiltered, KIND_NAME, type Amount, type BoqRow, type BoqView } from '../review/breakdown.ts'
import { label, ownerLabel } from '../review/labels.ts'
import { supportOf } from '../review/estimates.ts'
import { Calculation, kg, NameField, plural, Problem, StateMark, SupportTag, when, type Mark } from './bits.tsx'
import { Breakdown } from './Breakdown.tsx'
import { ReferencePanel } from './References.tsx'
import { go, href, useKept, useKeptScroll, useSession } from './session.tsx'

const KINDS = Object.keys(KIND_NAME) as (keyof typeof KIND_NAME)[]
const NO_SIZES: string[] = []
const sumBy = (rows: BoqRow[], d: string) => rows.reduce((n, r) => n + (r.result.byDiameter[d] ?? 0), 0)

export function Quantities({ selected }: { selected: string }) {
  const { id, state, act, saving, exceptions } = useSession()
  useKeptScroll(id, 'quantities', selected)
  const { estimate } = evaluate(state.project)
  const [kept, setKeptView] = useKept<BoqView>('quantities', ALL_BOQ)
  // Another screen may have stored only the part it needs.
  const view = useMemo(() => ({ ...ALL_BOQ, ...kept }), [kept])
  const set = (part: Partial<BoqView>) => setKeptView({ ...view, ...part })
  const [error, setError] = useState<string | null>(null)
  const approvals = useMemo(() => new Map(state.approvals.map((a) => [a.memberId, a])), [state.approvals])
  const blockers = useMemo(() => new Map(estimate.members.map((m) => [m.memberId, approvalBlockers(state.project, m.memberId)])), [state.project, estimate])
  const allSizes = useMemo(() => [...new Set(estimate.members.flatMap((m) => m.groups.flatMap((g) => (g.diameterMm === null ? [] : [g.diameterMm]))))].sort((a, b) => a - b).map(String), [estimate])
  const ready = estimate.members.filter((m) => !approvals.has(m.memberId) && !blockers.get(m.memberId)!.length).map((m) => m.memberId)
  // Nothing in doubt, only unchecked. A member that is still named in an exception is left out of the group action.
  const asked = useMemo(() => new Set(exceptions.filter((i) => i.kind !== 'members').flatMap((i) => i.memberIds)), [exceptions])
  const acceptable = estimate.members.filter((m) => !approvals.has(m.memberId) && !asked.has(m.memberId) && blockers.get(m.memberId)!.length > 0 && blockers.get(m.memberId)!.every((b) => b.unchecked)).map((m) => m.memberId)
  const stateOf = (m: MemberResult): Mark => (approvals.has(m.memberId) ? 'approved' : !m.complete ? 'unknown' : m.verification === 'verified' ? 'checked' : 'unchecked')
  const shown = useMemo(() => boqRows(state.project, view, {
    approved: (id) => approvals.has(id), ready: (id) => !approvals.has(id) && !blockers.get(id)!.length, blocked: (id) => blockers.get(id)!.length > 0,
  }), [state.project, view, approvals, blockers])
  const types = useMemo(() => {
    const used = new Set(state.project.members.filter((m) => m.inScope && (view.kind === 'all' || m.kind === view.kind)).map((m) => m.typeId))
    return state.project.types.filter((t) => used.has(t.id)).map((t) => ({ id: t.id, name: ownerLabel(state.project, t.id).replace(/^./, (c) => c.toUpperCase()) }))
  }, [state.project, view.kind])
  const current = estimate.members.find((m) => m.memberId === selected)
  const filtered = isFiltered(view)
  // With one bar size chosen, the last column holds that size alone, so the other columns would only confuse.
  const sizes = view.diameter ? NO_SIZES : allSizes
  const lead = current ? 1 : 2
  const sub = addAmounts(shown)
  const total: Amount = filtered ? sub : { ...addAmounts(shown), knownKg: estimate.total.knownKg, estimatedKg: estimate.total.estimatedKg }
  const noSize = shown.reduce((n, r) => n + r.noSize, 0)
  const pick = (v: Partial<BoqView>) => setKeptView({ ...ALL_BOQ, ...v })

  return (
    <main className={`quantities${current ? ' with-detail' : ''}`}>
      <div className="register">
        <header className="bar-head">
          <h1>Reinforcement BOQ</h1>
          <p>{plural(approvals.size, 'member')} approved of {estimate.members.length}. {ready.length ? `${ready.length} ready to approve.` : approvals.size === estimate.members.length ? '' : 'A member can be approved when nothing about it is in doubt. Values nobody compared must be accepted by name.'}</p>
          {ready.length > 0 && (
            <div className="approve-all">
              <NameField />
              <button type="button" className="primary" disabled={saving} onClick={() => void act((s, who) => approve(s, ready, who), `${ready.join(', ')} approved.`).then(setError)}>Approve {ready.length === 1 ? ready[0] : `${ready.length} ready members`}</button>
            </div>
          )}
          {acceptable.length > 0 && <AcceptUnchecked ids={acceptable} />}
          <Problem>{error}</Problem>
        </header>
        <details className="where"><summary>Where the steel is, by bar size and category</summary><Breakdown pick={pick} /></details>
        <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
          <input type="search" aria-label="Search members" placeholder="Search member or gridline…" value={view.search} onChange={(e) => set({ search: e.target.value })} />
          <label>Show <select value={view.show} onChange={(e) => set({ show: e.target.value as BoqView['show'] })}><option value="all">All members</option><option value="ready">Ready to approve</option><option value="blocked">Still blocked</option><option value="approved">Approved</option><option value="incomplete">Incomplete, some steel unknown</option><option value="estimated">With estimated steel</option></select></label>
          <label>Category <select value={view.kind} onChange={(e) => set({ kind: e.target.value as BoqView['kind'], type: '' })}><option value="all">All</option>{KINDS.map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}</select></label>
          <label>Type <select className="type" value={view.type} onChange={(e) => set({ type: e.target.value })}><option value="">Any</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label>Bar size <select value={view.diameter} onChange={(e) => set({ diameter: e.target.value })}><option value="">Any</option>{allSizes.map((d) => <option key={d} value={d}>{d} mm</option>)}</select></label>
          {filtered && <button type="button" onClick={() => setKeptView(ALL_BOQ)}>Clear filters</button>}
        </form>
        {view.only && <p className="only">Only members of the check “{view.only.why}” ({view.only.ids.length}). <button type="button" className="link" onClick={() => set({ only: undefined })}>Show the others too</button></p>}
        {filtered && shown.length > 0 && <p className="subtotal" role="status"><strong>Filtered: {shown.length} of {plural(estimate.members.length, 'member')}{view.diameter && `, ${view.diameter} mm bars only`}.</strong> <span className="num">{kg(sub.knownKg)} kg</span> known{sub.estimatedKg > 0 && <>, of which <span className="num">{kg(sub.estimatedKg)} kg</span> estimated</>}. {sub.unknownGroups ? `${plural(sub.unknownGroups, 'bar group')} without a quantity, not in this sum.` : ''}{noSize ? ` ${plural(noSize, 'bar group')} of these members ${noSize === 1 ? 'has' : 'have'} no known bar size and may belong here.` : ''}</p>}
        {shown.length > 0 && <div className="scroll">
          <table className="matrix members">
            <thead><tr><th scope="col">Member</th>{!current && <th scope="col">Position</th>}{sizes.map((d) => <th scope="col" className="num" key={d}>{d} mm</th>)}<th scope="col" className="num">{view.diameter ? `${view.diameter} mm bars, kg` : 'Total, kg'}</th><th scope="col">State</th></tr></thead>
            {KINDS.map((kind) => {
              const rows = shown.filter((r) => r.member.kind === kind)
              if (!rows.length) return null
              const sum = addAmounts(rows)
              return (
                <tbody key={kind}>
                  <tr className="group"><th scope="rowgroup" colSpan={lead}>{view.kind === kind ? KIND_NAME[kind] : <button type="button" className="link" aria-label={`Show only ${KIND_NAME[kind].toLowerCase()}`} onClick={() => set({ kind, type: '' })}>{KIND_NAME[kind]}</button>}{filtered && <small>{plural(rows.length, 'member')} shown</small>}</th>
                    {sizes.map((d) => { const n = sumBy(rows, d); return <td className="num" key={d}>{n ? <button type="button" className="link" aria-label={`${kg(n)} kg, show the ${kind}s with ${d} mm bars`} onClick={() => set({ kind, diameter: d, type: kind === view.kind ? view.type : '' })}>{kg(n)}</button> : '–'}</td> })}
                    <td className="num">{kg(sum.knownKg)}{sum.estimatedKg > 0 && <small>{kg(sum.estimatedKg)} estimated</small>}</td><td>{(view.diameter ? sum.unknownGroups === 0 : rows.every((r) => r.result.complete)) ? '' : 'Incomplete'}</td></tr>
                  {rows.map((r) => <Row key={r.result.memberId} row={r} sizes={sizes} one={view.diameter !== ''} place={!current} active={r.result.memberId === selected} mark={stateOf(r.result)} notCompared={!!approvals.get(r.result.memberId)?.unchecked} />)}
                </tbody>
              )
            })}
            <tfoot><tr><th scope="row" colSpan={lead}>{filtered ? 'Subtotal of the filter' : estimate.total.complete ? 'Total' : 'Provisional subtotal'}</th>
              {sizes.map((d) => { const n = filtered ? sumBy(shown, d) : estimate.total.byDiameter[d] ?? 0; return <td className="num" key={d}>{n ? <button type="button" className="link" aria-label={`${kg(n)} kg, show the members with ${d} mm bars`} onClick={() => set({ diameter: d })}>{kg(n)}</button> : '–'}</td> })}
              <td className="num grand">{kg(total.knownKg)}{total.estimatedKg > 0 && <small>{kg(total.estimatedKg)} estimated</small>}</td><td>{total.unknownGroups > 0 && <button type="button" className="link" onClick={() => set({ show: 'incomplete' })}>{plural(total.unknownGroups, 'bar group')} unknown</button>}</td></tr></tfoot>
          </table>
        </div>}
        {!shown.length && <div className="empty"><p>No member matches.</p><button type="button" onClick={() => setKeptView(ALL_BOQ)}>Show all members</button></div>}
      </div>
      {current && <Member key={current.memberId} result={current} mark={stateOf(current)} blockers={blockers.get(current.memberId)!} />}
    </main>
  )
}

/** Memoised on what it shows: with 200 members, typing in the search field must not draw all rows again. */
const Row = memo(function Row({ row, sizes, one, place, active, mark, notCompared }: { row: BoqRow; sizes: string[]; one: boolean; place: boolean; active: boolean; mark: Mark; notCompared: boolean }) {
  const { result: m, member } = row
  const whole = one ? row.unknownGroups === 0 : m.complete
  return (
    <tr className={active ? 'active' : undefined}>
      <th scope="row"><a href={href('quantities', m.memberId)} aria-current={active || undefined}>{m.memberId}</a></th>
      {place && <td>{member.place}</td>}
      {sizes.map((d) => <td className="num" key={d}>{m.byDiameter[d] ? kg(m.byDiameter[d]) : '–'}</td>)}
      <td className="num">{whole ? kg(row.knownKg) : <>Unknown<small>{kg(row.knownKg)} known</small></>}{row.estimatedKg > 0 && <small>{kg(row.estimatedKg)} estimated</small>}</td>
      <td><StateMark value={mark} />{notCompared && <small>some values not compared</small>}</td>
    </tr>
  )
}, (a, b) => a.row.result === b.row.result && a.row.member === b.row.member && a.row.knownKg === b.row.knownKg && a.row.estimatedKg === b.row.estimatedKg && a.row.unknownGroups === b.row.unknownGroups && a.sizes === b.sizes && a.one === b.one && a.place === b.place && a.active === b.active && a.mark === b.mark && a.notCompared === b.notCompared)

/** Approval of members without an open doubt, with a statement of what nobody checked. */
export function AcceptUnchecked({ ids }: { ids: string[] }) {
  const { state, act, saving } = useSession()
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scope = useMemo(() => uncheckedScope(state.project, ids), [state.project, ids.join()])
  const what = ids.length === 1 ? ids[0] : plural(ids.length, 'member')
  return (
    <details className="accept" open={ids.length === 1 || undefined}>
      <summary>{what} {ids.length === 1 ? 'has' : 'have'} no open doubt, but unchecked values</summary>
      <p>{plural(scope.fieldIds.length, 'value')}{scope.linkIds.length ? ` and ${plural(scope.linkIds.length, 'connection')}` : ''} were read by software and never compared with the drawing by a person. A wrong reading would stay in the quantity.</p>
      <label className="tick"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /> I accept these values without comparing each one</label>
      <NameField />
      <Problem>{error}</Problem>
      <button type="button" className="primary" disabled={saving || !agreed} onClick={() => void act((s, who) => approve(s, ids, who, '', true), `${what} approved. The unchecked values stay marked.`).then(setError)}>Accept and approve {what}</button>
    </details>
  )
}

function Member({ result, mark, blockers }: { result: MemberResult; mark: Mark; blockers: Blocker[] }) {
  const { state, act, saving, items } = useSession()
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useKept<string[]>('quantities:open', [])
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const member = state.project.members.find((m) => m.id === result.memberId)!
  const approval = state.approvals.find((a) => a.memberId === member.id)
  const withdrawn = approval ? undefined : state.revisions.findLast((r) => r.withdrawn.some((a) => a.memberId === member.id))
  // One link per piece of work, not one per value.
  const work = items.filter((i) => i.memberIds.includes(member.id) && i.kind !== 'members' && i.kind !== 'anomaly' && i.priority !== 'low')
  const unusual = items.find((i) => i.id === `unusual:${member.id}`)
  const hard = blockers.some((b) => !b.unchecked)
  const close = () => {
    go('quantities')
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`a[href="${href('quantities', member.id)}"]`)?.focus())
  }
  return (
    <aside className="detail" aria-label={`Member ${member.id}`} onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
      <header>
        <h2 ref={heading} tabIndex={-1}>{member.id}<small>{ownerLabel(state.project, member.typeId)}, at {member.place}</small></h2>
        <button type="button" onClick={close}>Close</button>
      </header>
      <p className="weight">{result.complete ? <span className="num">{kg(result.knownKg)} kg</span> : 'Unknown'} <StateMark value={mark} /></p>
      {!result.complete && <p className="quiet">{kg(result.knownKg)} kg could be calculated. The missing part is unknown, not zero.</p>}
      {result.estimatedKg > 0 && <p><span className="tag estimate">Estimated</span> {kg(result.estimatedKg)} kg of this rests on assumptions for values the drawings do not give.</p>}
      {approval && <p className="quiet">Approved by {approval.by}, {when(approval.at)}.{approval.unchecked && ` ${plural(approval.unchecked.fieldIds.length, 'value')} accepted without individual verification.`}</p>}
      {unusual && <p className="notice"><a href={href('evidence', unusual.id)}>{unusual.title}</a>. {unusual.reason}.</p>}
      {withdrawn && <p className="notice">The approval was withdrawn by change {withdrawn.id}: {withdrawn.reason}. Check the change, then approve again.</p>}
      {!approval && (blockers.length ? (
        <div className="blockers">
          <h3>Before {member.id} can be approved</h3>
          <ul>{work.map((i) => <li key={i.id}><a href={href('evidence', i.id)}>{i.title}</a><small>{i.reason}</small></li>)}</ul>
          {!hard && <AcceptUnchecked ids={[member.id]} />}
          {!work.length && <ul>{blockers.map((b) => <li key={b.reason}>{b.reason}</li>)}</ul>}
        </div>
      ) : (
        <div className="actions"><button type="button" className="primary" disabled={saving} onClick={() => void act((s, who) => approve(s, [member.id], who), `${member.id} approved.`).then(setError)}>Approve {member.id}</button></div>
      ))}
      <Problem>{error}</Problem>
      <h3>Calculation</h3>
      {result.groups.map((g) => {
        const isOpen = open.includes(g.groupId), at = g.countedIn ? null : drawingValueOf(state.project, g)
        return (
          <details key={g.groupId} open={isOpen} onToggle={(e) => { if (e.target === e.currentTarget && e.currentTarget.open !== isOpen) setOpen(e.currentTarget.open ? [...open, g.groupId] : open.filter((x) => x !== g.groupId)) }}>
            <summary><span>{g.role.replace(/^./, (c) => c.toUpperCase())}{g.count !== null && g.diameterMm !== null && <small>{g.count} bars of {g.diameterMm} mm{g.cutLengthMm !== null && `, ${(g.cutLengthMm / 1000).toFixed(3)} m each`}</small>}{g.countedIn && <small>counted with the next member</small>}</span><span className="num">{g.kg === null ? 'Unknown' : g.countedIn ? '–' : `${kg(g.kg)} kg`}{g.kg !== null && g.estimated.length > 0 && <small>estimated <SupportTag support={supportOf(state.project, g)!} /></small>}</span></summary>
            {!g.countedIn && <p className="source">{at ? <a href={href('evidence', at)}>Show on drawing</a> : <span className="quiet">No place on a drawing is recorded for these bars</span>}</p>}
            <Calculation result={g} />
            {isOpen && g.ruleIds.length > 0 && <ReferencePanel ruleIds={g.ruleIds} memberKind={result.kind} topics={[...new Set(g.inputs.map((i) => label(i.name)))]} />}
          </details>
        )
      })}
    </aside>
  )
}
