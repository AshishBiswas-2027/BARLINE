// F003: what needs a person first, with the reason. Routine readings stay in their own list and are never called checked.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_VIEW, ISSUES, PRIORITIES, viewQueue, type Item, type QueueView } from '../review/queue.ts'
import { HIGH_IMPACT, isRoutine, lightReadings, reviewGroups, reviewSummary, SECTION_NAME, SECTION_TEXT, SECTIONS, type Group, type Section } from '../review/groups.ts'
import { blockerLines, coverage, placeName, reconcile, SETS, type Place } from '../review/coverage.ts'
import { effectUnknown, whyHere } from '../review/priority.ts'
import { decisions, dependency, moved, parked, seenNow, type Decision, type Seen, type Standing } from '../review/resolved.ts'
import { evaluate, finalBlockers } from '../review/state.ts'
import { label, ownerLabel } from '../review/labels.ts'
import { kg, plural, PriorityMark, StateMark, when, type Mark } from './bits.tsx'
import { href, useKeptScroll, readKept, setKept, useKept, useSession } from './session.tsx'

/** Every decision opens with the same words. Routine work is a comparison, not an answer. */
const actionOf = (i: Item, routine: boolean) => (!routine ? 'Review & answer' : i.kind === 'link-check' ? 'Compare with plan' : 'Compare values')
const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
const some = (ids: string[]) => (ids.length > 4 ? `${ids.slice(0, 3).join(', ')} and ${ids.length - 3} more` : ids.join(', '))

const STANDING: Record<Standing, [Mark, string]> = { settled: ['checked', 'Settled'], waiting: ['corrected', 'Waits for a check'], reopened: ['unknown', 'Reopened'], changed: ['unknown', 'Basis changed'] }

/** What was decided, by whom and when. Whatever no longer stands comes first. */
function SettledList({ list }: { list: Decision[] }) {
  const { state, items } = useSession()
  const c = coverage(state)
  const sum = useMemo(() => {
    const { entries, lost, repeated } = reconcile(state, items, reviewGroups(state.project, items))
    const places = [...new Set(entries.map((e) => e.place))].sort((a, b) => order(a) - order(b))
    return { rows: places.map((p) => ({ place: p, counts: SETS.map((s) => entries.filter((e) => e.place === p && e.set === s).length) })), totals: SETS.map((s) => entries.filter((e) => e.set === s).length), wrong: lost.length + repeated.length }
  }, [state, items])
  return (
    <>
      <p><strong className="num">{c.checked.groups} of {c.groups}</strong> bar groups in the estimate rest only on what a person compared with the drawing: <span className="num">{kg(c.checked.kg)} of {kg(c.calculatedKg)} kg</span> calculated so far.
        {c.accepted.groups > 0 && ` ${plural(c.accepted.groups, 'bar group')} (${kg(c.accepted.kg)} kg) ${c.accepted.groups === 1 ? 'is' : 'are'} approved with values that nobody compared.`}
        {c.assumed.groups > 0 && ` ${plural(c.assumed.groups, 'bar group')} (${kg(c.assumed.kg)} kg) ${c.assumed.groups === 1 ? 'rests' : 'rest'} on an accepted assumption.`} Opening an item never changes these numbers.</p>
      {!list.length ? <div className="empty"><p>Nothing has been decided yet. Each answer, check and approval will be listed here with its reason.</p></div> : (
        <table className="list settled">
          <thead><tr><th scope="col">State</th><th scope="col">What was decided</th><th scope="col">Reason given</th><th scope="col">By</th><th scope="col">Recorded</th></tr></thead>
          <tbody>
            {list.map((d) => (
              <tr key={d.id}>
                <td><StateMark value={STANDING[d.standing][0]} text={STANDING[d.standing][1]} /></td>
                <th scope="row">{d.target ? <a href={href('evidence', d.target)}>{d.title}</a> : <a href={href('quantities')}>{d.title}</a>}<small>{d.outcome}{d.why && <span className="withdrawn">. {d.why}</span>}</small></th>
                <td data-label="Reason">{d.note || 'None given'}</td>
                <td data-label="By">{d.by}<small>{when(d.at)}</small></td>
                <td data-label="Recorded">{d.revision ? <a href={href('history')}>Change {d.revision}</a> : 'In the project file'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details className="register-check">
        <summary>Where every point stands{sum.wrong ? ` (${sum.wrong} without one clear place)` : ''}</summary>
        {sum.wrong > 0 && <p className="problem">{plural(sum.wrong, 'point')} {sum.wrong === 1 ? 'has' : 'have'} no place, or more than one. This is a fault of the queue: use the BOQ list to find open values.</p>}
        <p className="quiet">Each value, connection, question and doubtful bar group stands in one place. The columns describe the same drawings in different ways, so do not add them to each other.</p>
        <div className="scroll"><table className="matrix">
          <thead><tr><th scope="col">Place</th>{SETS.map((s) => <th scope="col" className="num" key={s}>{s}</th>)}</tr></thead>
          <tbody>{sum.rows.map((r) => <tr key={r.place}><th scope="row">{placeName(r.place)}</th>{r.counts.map((n, k) => <td className="num" key={SETS[k]}>{n}</td>)}</tr>)}</tbody>
          <tfoot><tr><th scope="row">All</th>{sum.totals.map((n, k) => <td className="num" key={SETS[k]}>{n}</td>)}</tr></tfoot>
        </table></div>
      </details>
    </>
  )
}
const order = (p: Place) => [...SECTIONS, 'aside', 'settled', 'unused'].indexOf(p)

/** Readings below the planning value. They were read without a doubt, and a wrong one would still be wrong. */
function LightReadings() {
  const { state, items } = useSession()
  const [shown, setShown] = useKept('queue:light', false)
  const [all, setAll] = useState(false)
  const list = useMemo(() => lightReadings(state.project, items), [state.project, items])
  if (!list.length) return null
  const names = new Map(state.project.fields.map((f) => [f.id, `${label(f.name)}, ${ownerLabel(state.project, f.owner)}`]))
  return (
    <div className="light">
      <p>{plural(list.length, 'single reading')} here {list.length === 1 ? 'decides' : 'each decide'} less than {HIGH_IMPACT * 100}% of the steel, so {list.length === 1 ? 'it is' : 'they are'} not asked. That limit is a planning value of this product, not a standard. A reading in doubt is always asked, whatever its weight. <button type="button" className="link" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide the readings' : 'List them by the steel they decide'}</button></p>
      {shown && <>
        <table className="list" aria-label="Single readings by the steel they decide">
          <thead><tr><th scope="col">Reading</th><th scope="col">Members</th><th scope="col" className="num">Steel it decides, kg</th></tr></thead>
          <tbody>{(all ? list : list.slice(0, 25)).map((r) => <tr key={r.fieldId}><th scope="row"><a href={href('evidence', r.itemId)}>{names.get(r.fieldId)}</a></th><td data-label="Members">{some(r.memberIds)}</td><td className="num" data-label="Steel it decides, kg">{r.kg === null ? 'Unknown' : `${kg(r.kg)}${r.partly ? ' known' : ''}`}</td></tr>)}</tbody>
        </table>
        <p className="quiet">Several readings decide the same bars, so these weights must not be added. {!all && list.length > 25 && <button type="button" className="link" onClick={() => setAll(true)}>Show all {list.length}</button>}</p>
      </>}
    </div>
  )
}

export function Queue() {
  const { id, state, items, exceptions, groups, visible, view, setView } = useSession()
  const set = (part: Partial<QueueView>) => setView({ ...view, ...part })
  const sum = useMemo(() => reviewSummary(state, items), [state, items])
  const all = reviewGroups(state.project, items)
  const own = all.filter((g) => isRoutine(g.section) === (view.tab === 'routine')).flatMap((g) => g.items)
  const open = own.filter((i) => i.status === 'open').length
  const aside = own.length - open
  const count = (s: Section) => all.filter((g) => g.section === s).length
  const hiddenCritical = items.filter((i) => i.priority === 'critical' && !visible.includes(i)).length
  const plain = (v: QueueView) => JSON.stringify({ ...v, sort: '', tab: '', opened: [] })
  const filtered = plain(view) !== plain(DEFAULT_VIEW)
  const settled = useMemo(() => decisions(state), [state])
  const reopened = settled.filter((d) => d.standing === 'reopened' || d.standing === 'changed').length
  const inTab = all.filter((g) => isRoutine(g.section) === (view.tab === 'routine') && g.section !== 'aside')
  const unknown = inTab.filter((g) => g.items.some(effectUnknown)).length
  const hiddenBlockers = view.tab === 'queue' && filtered ? all.filter((g) => g.section === 'blockers' && !g.items.some((i) => visible.includes(i))).length : 0
  /** The question that was open last, so that the list comes back to it. */
  const [last] = useState(() => readKept(id, 'evidence', ''))
  const next = exceptions.find((i) => i.status === 'open')
  const lastRow = useRef<HTMLAnchorElement>(null)
  /** Compared once with the list of the last visit; after that the new list is the one to compare with. */
  const [changes, setChanges] = useState(() => moved(state, items, readKept<Seen[]>(id, 'queue:seen', [])))
  useEffect(() => setKept(id, 'queue:seen', seenNow(state.project, items)), [id, state.project, items])
  useEffect(() => { if (document.activeElement === document.body) lastRow.current?.focus({ preventScroll: true }) }, [])
  const [why, setWhy] = useState('')
  const extra = [view.status !== 'open', view.priority !== 'all', view.issue !== 'all', view.sort !== 'recommended', view.quick, view.unknown].filter(Boolean).length
  const [more, setMore] = useKept('queue:filters', extra > 0)
  const nothingOpen = view.tab === 'queue' && !open
  const reset = () => setView({ ...DEFAULT_VIEW, tab: view.tab, opened: view.opened })
  const elsewhere = view.search.trim() && (view.tab === 'queue' || view.tab === 'routine') ? viewQueue(state.project, items, { ...view, tab: view.tab === 'routine' ? 'queue' : 'routine', section: 'all' }).length : 0
  const heavy = useMemo(() => {
    const done = new Set(state.approvals.map((a) => a.memberId))
    return evaluate(state.project).estimate.members.filter((m) => !done.has(m.memberId)).sort((a, b) => b.knownKg - a.knownKg)
  }, [state])

  useKeptScroll(id, 'review')

  const toggle = (g: Group) => set({ opened: view.opened.includes(g.id) ? view.opened.filter((x) => x !== g.id) : [...view.opened, g.id] })
  const first = groups[0]?.items[0]
  const whyButton = (g: Group, title: string) => <button type="button" className="link why" aria-expanded={why === g.id} aria-label={`Why here: ${title}`} onClick={() => setWhy(why === g.id ? '' : g.id)}>Why here</button>
  const whyRow = (g: Group) => {
    const w = whyHere(all, g.id), d = dependency(state.project, g.items)
    return (
      <tr className="whyrow">
        <td colSpan={6}>
          <dl>
            <div><dt>Why here</dt><dd>{w.reasons.join('; ').replace(/^./, (c) => c.toUpperCase())}.{w.before && <small>In the recommended order it stands before “{w.before.title}” because of the {w.before.key}: {w.before.text}.</small>}</dd></div>
            <div><dt>Next action</dt><dd>{w.action}</dd></div>
            <div><dt>Stands on</dt><dd>{d.on}.</dd></div>
            <div><dt>Affects</dt><dd>{d.memberIds.join(', ') || 'No single member is named'}{d.own.length > 0 && <small>Own value, so not changed: {d.own.join(', ')}</small>}</dd></div>
          </dl>
        </td>
      </tr>
    )
  }
  const asideNote = (i: Item) => {
    const { since, blocks } = parked(state, i)
    return <small className="parked"><StateMark value="aside" text={i.status === 'deferred' ? 'Set aside' : 'Waiting for information'} /> {since ? `${since.by}, ${when(since.at)}: ${since.reason}. ` : ''}{blocks.length ? `Still blocks the approval of ${some(blocks)}.` : 'It blocks no single member.'}</small>
  }
  const row = (i: Item, inside?: Group) => (
    <tr key={i.id} aria-current={i.id === last || undefined} className={[i === first && view.sort === 'recommended' && view.tab === 'queue' ? 'first' : '', inside ? 'inside' : '', i.id === last ? 'last' : ''].join(' ').trim() || undefined}>
      <td><PriorityMark value={i.priority} /></td>
      <th scope="row"><a href={href('evidence', i.id)} ref={i.id === last ? lastRow : undefined}>{i.title}</a><small>{i.reason}{!inside && <>. {whyButton(all.find((g) => g.items.includes(i))!, i.title)}</>}</small>{i.status !== 'open' && asideNote(i)}</th>
      <td data-label="Members">{some(i.memberIds)}</td>
      <td className="num" data-label="Possible change, kg">{i.differenceKg !== null ? kg(i.differenceKg) : i.hasDoubt ? 'Unknown' : 'None read'}</td>
      <td className="num" data-label="Known weight of affected members, kg">{i.steelCoveredKg ? kg(i.steelCoveredKg) : 'Unknown'}</td>
      <td><a className={i === first ? 'button primary' : 'button'} href={href('evidence', i.id)} aria-label={`${actionOf(i, view.tab === 'routine')}: ${i.title}`}>{actionOf(i, view.tab === 'routine')}</a></td>
    </tr>
  )
  const table = (list: Group[], name: string) => (
    <table className="list work" aria-label={name}>
      <thead><tr><th scope="col">Priority</th><th scope="col">{view.tab === 'routine' ? 'Reading' : 'Decision, and why it is asked'}</th><th scope="col">Members</th><th scope="col" className="num">Possible change, kg</th><th scope="col" className="num">Known weight of affected members, kg</th><th><span className="visually-hidden">Open</span></th></tr></thead>
      <tbody>
        {list.map((g) => {
          if (g.items.length === 1) return <Fragment key={g.id}>{row(g.items[0])}{why === all.find((x) => x.items.includes(g.items[0]))!.id && whyRow(all.find((x) => x.items.includes(g.items[0]))!)}</Fragment>
          const shown = view.opened.includes(g.id)
          return (
            <Fragment key={g.id}>
              <tr className="shared">
                <td><PriorityMark value={g.items[0].priority} /></td>
                <th scope="row"><button type="button" className="link" aria-expanded={shown} onClick={() => toggle(g)}>{g.title}</button><small>{g.why}. {shown ? 'Hide' : 'Open the title to see'} the {g.items.length} {view.tab === 'routine' ? 'checks' : 'questions'}. {whyButton(g, g.title)}</small></th>
                <td data-label="Members">{some(g.memberIds)}</td>
                <td className="num" data-label="Possible change, kg">{g.items.some(effectUnknown) ? `Unknown for ${g.items.filter(effectUnknown).length} of ${g.items.length}` : 'See each'}</td>
                <td className="num" data-label="Known weight of affected members, kg">{g.steelKg ? kg(g.steelKg) : 'Unknown'}</td>
                <td><a className="button" href={href('evidence', (g.items.find((i) => i.status === 'open') ?? g.items[0]).id)} aria-label={`${actionOf(g.items[0], view.tab === 'routine')}: ${g.title}`}>{actionOf(g.items[0], view.tab === 'routine')}</a></td>
              </tr>
              {why === g.id && whyRow(all.find((x) => x.id === g.id)!)}
              {shown && g.items.map((i) => row(i, g))}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )

  return (
    <main className="queue">
      <header className="bar-head">
        <h1>Risk queue</h1>
        <p>{sum.exceptions ? <><strong>{plural(sum.exceptions, 'decision')}</strong>{sum.blockers > 0 && <>, {sum.blockers} {sum.blockers === 1 ? 'blocks' : 'block'} a calculation</>}.{sum.shared > 0 && ` They hold ${sum.exceptionItems} questions, because some wait for the same thing.`} {plural(sum.members, 'member')} affected.</> : 'No decision is open.'}</p>
        {next && <a className="button primary start-next" href={href('evidence', next.id)}>Start next review</a>}
        <div className="tabs" role="group" aria-label="List">
          <button type="button" aria-pressed={view.tab === 'queue'} onClick={() => set({ tab: 'queue', section: 'all' })}>Needs a decision ({sum.exceptions + sum.aside})</button>
          <button type="button" aria-pressed={view.tab === 'routine' || view.tab === 'heavy'} onClick={() => set({ tab: 'routine', section: 'all' })}>Routine checks ({sum.routine})</button>
          <button type="button" aria-pressed={view.tab === 'settled'} onClick={() => set({ tab: 'settled' })}>Settled ({settled.length}{reopened ? `, ${reopened} reopened` : ''})</button>
        </div>
      </header>
      {changes.length > 0 && (
        <div className="moved" role="status">
          <p>Since you last saw this list:</p>
          <ul>{changes.slice(0, 4).map((c) => <li key={c.title}><strong>{c.title}</strong>. {c.text}.</li>)}{changes.length > 4 && <li>And {changes.length - 4} more.</li>}</ul>
          <div className="actions">{changes.some((c) => c.to === 'settled') && view.tab !== 'settled' && <button type="button" onClick={() => set({ tab: 'settled' })}>Show what is settled</button>}<button type="button" className="link" onClick={() => setChanges([])}>Dismiss</button></div>
        </div>
      )}
      {view.tab === 'settled' ? <SettledList list={settled} /> : view.tab === 'heavy' ? (
        <>
          <p className="quiet"><button type="button" className="link" onClick={() => set({ tab: 'routine' })}>Back to routine checks</button>. For spot checks. The weight is the steel in the member, not the size of a possible mistake.</p>
          <table className="list">
            <thead><tr><th scope="col">Member</th><th scope="col">Kind</th><th scope="col">State</th><th scope="col" className="num">Known weight, kg</th></tr></thead>
            <tbody>{heavy.map((m) => <tr key={m.memberId}><th scope="row"><a href={href('quantities', m.memberId)}>{m.memberId}</a></th><td>{m.kind}</td><td><StateMark value={!m.complete ? 'unknown' : m.verification === 'verified' ? 'checked' : 'unchecked'} /></td><td className="num">{m.complete ? kg(m.knownKg) : 'Unknown'}</td></tr>)}</tbody>
          </table>
        </>
      ) : (
        <>
          <form className="filters" role="search" onSubmit={(e) => e.preventDefault()}>
            <input type="search" aria-label="Search the queue" placeholder="Search member or value…" value={view.search} onChange={(e) => set({ search: e.target.value })} />
            <label>Member <select name="kind" value={view.kind} onChange={(e) => set({ kind: e.target.value as QueueView['kind'] })}><option value="all">Any</option><option value="footing">Footings</option><option value="column">Columns</option><option value="beam">Beams</option></select></label>
            <details className="more-filters" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
              <summary>Filters{extra ? ` (${extra})` : ''}</summary>
              <div>
                <label>Show <select name="status" value={view.status} onChange={(e) => set({ status: e.target.value as QueueView['status'] })}><option value="open">Open ({open})</option><option value="aside">Set aside ({aside})</option><option value="all">All ({own.length})</option></select></label>
                <label>Priority <select name="priority" value={view.priority} onChange={(e) => set({ priority: e.target.value as QueueView['priority'] })}><option value="all">Any</option>{PRIORITIES.map((p) => <option key={p} value={p}>{capital(p)}</option>)}</select></label>
                <label>Issue <select name="issue" value={view.issue} onChange={(e) => set({ issue: e.target.value })}><option value="all">Any</option>{ISSUES.map((i) => <option key={i} value={i}>{capital(i)}</option>)}</select></label>
                <label>Sort <select name="sort" value={view.sort} onChange={(e) => set({ sort: e.target.value as QueueView['sort'] })}><option value="recommended">Recommended</option><option value="difference">Largest possible change</option><option value="steel">Heaviest affected members</option><option value="members">Most members</option><option value="effort">Least effort</option></select></label>
                <label className="tick"><input type="checkbox" checked={view.quick} onChange={(e) => set({ quick: e.target.checked })} /> Quick only</label>
                {(unknown > 0 || view.unknown) && <label className="tick"><input type="checkbox" checked={view.unknown} onChange={(e) => set({ unknown: e.target.checked })} /> Change unknown ({unknown})</label>}
              </div>
            </details>
            {(filtered || view.sort !== 'recommended') && <button type="button" onClick={reset}>Reset</button>}
          </form>
          {view.tab === 'queue' && (
            <div className="sections" role="group" aria-label="Kind of exception">
              <button type="button" aria-pressed={view.section === 'all'} onClick={() => set({ section: 'all' })}>All</button>
              {SECTIONS.filter((s) => !isRoutine(s) && count(s) > 0).map((s) => <button type="button" key={s} aria-pressed={view.section === s} onClick={() => set({ section: s })}>{SECTION_NAME[s]} ({count(s)})</button>)}
            </div>
          )}
          {view.tab === 'queue' && view.status === 'open' && aside > 0 && open > 0 && <p>{plural(aside, 'question')} set aside or waiting for an answer. {aside === 1 ? 'It stays' : 'They stay'} open and {aside === 1 ? 'counts' : 'count'} against approval. <button type="button" className="link" onClick={() => setView({ ...DEFAULT_VIEW, opened: view.opened, status: 'aside' })}>Show {aside === 1 ? 'it' : 'them'}</button></p>}
          <details className="how">
            <summary>How to read this list</summary>
            <ul className="notes">
              <li><strong>Possible change</strong> is how far the answers to one question lie apart, in kg. Unknown means that it cannot be worked out yet. It is never counted as zero, and it stands before known differences of the same priority.</li>
              <li><strong>Known weight of affected members</strong> is the steel calculated so far for the members a question touches. It is not the size of a mistake: a heavy member can be read correctly.</li>
              <li>Neither column is added up. Questions share members, and only one of several alternatives can be true.</li>
              <li>A reading without a doubt is not asked. If it decides at least {HIGH_IMPACT * 100}% of the steel it is listed first under Routine checks; it is asked only when its member has another open concern. That is a planning value of this product, not a standard.</li>
            </ul>
          </details>
          {hiddenBlockers > 0 && <p className="quiet">{plural(hiddenBlockers, 'decision')} that {hiddenBlockers === 1 ? 'stops' : 'stop'} a calculation {hiddenBlockers === 1 ? 'is' : 'are'} not shown with these filters. <button type="button" className="link" onClick={reset}>Reset</button></p>}
          {hiddenCritical > 0 && <p className="problem">{plural(hiddenCritical, 'critical item')} hidden by these filters.</p>}
          {elsewhere > 0 && <p className="quiet">{plural(elsewhere, 'more match', 'more matches')} under “{view.tab === 'routine' ? 'Needs a decision' : 'Routine checks'}”.</p>}
          {!visible.length ? (
            <div className="empty">
              <p>{nothingOpen && aside ? `Nothing else is open. ${plural(aside, 'question')} set aside or waiting for an answer still ${aside === 1 ? 'counts' : 'count'} against approval.` : own.length ? 'Nothing matches these filters.' : view.tab === 'routine' ? 'No routine reading is left.' : 'No exception is open. The next step is to approve the quantities. Values that nobody compared must be accepted by name.'}</p>
              {nothingOpen && finalBlockers(state).length > 0 && <div><p>What still stops the approval of the whole estimate:</p><ul className="notes">{blockerLines(finalBlockers(state)).map((t) => <li key={t}>{t}</li>)}</ul></div>}
              {own.length ? <button type="button" onClick={() => setView({ ...DEFAULT_VIEW, tab: view.tab, status: open ? 'open' : aside ? 'aside' : 'all' })}>Show {open ? 'open items' : 'what is set aside'}</button> : <a className="button primary" href={href('quantities')}>Go to quantities</a>}
            </div>
          ) : view.sort !== 'recommended' ? table(groups, 'Review items') : view.tab === 'routine' ? (
            <>
              <p className="quiet">{plural(sum.routineValues, 'value')} and connections that nobody compared. Checking them is optional; before approval each one must be checked or accepted by name. <button type="button" className="link" onClick={() => set({ tab: 'heavy' })}>Heaviest unapproved members</button></p>
              {(['optional', 'routine'] as const).map((s) => {
                const list = groups.filter((g) => g.section === s)
                return list.length ? <section key={s} aria-label={SECTION_NAME[s]}><h2>{SECTION_NAME[s]} <small>{SECTION_TEXT[s]}</small></h2>{s === 'routine' && <LightReadings />}{table(list, SECTION_NAME[s])}</section> : null
              })}
            </>
          ) : ([...SECTIONS, 'aside'] as Section[]).map((s) => {
            const list = groups.filter((g) => g.section === s)
            return list.length ? <section key={s} aria-label={SECTION_NAME[s]}><h2>{SECTION_NAME[s]} <small>{SECTION_TEXT[s]}</small></h2>{table(list, SECTION_NAME[s])}</section> : null
          })}
        </>
      )}
    </main>
  )
}
