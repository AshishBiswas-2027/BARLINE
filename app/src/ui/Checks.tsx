// F002: the engineering checks. What was compared, what came out, what it cannot show, and where to look.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ALL_BOQ } from '../review/breakdown.ts'
import { CLASS_NAME, FINDING_CLASSES, findings, findingsSummary, RESULT_NAME, RESULTS, touched, type Finding } from '../review/findings.ts'
import { isRoutine, reviewGroups } from '../review/groups.ts'
import { DEFAULT_VIEW } from '../review/queue.ts'
import { reopenUnusual } from '../review/judgement.ts'
import { kg, plural, Problem, when } from './bits.tsx'
import { go, href, setKept, useKept, useSession } from './session.tsx'

const ANY = { class: '', result: '' }

export function Checks({ selected }: { selected: string }) {
  const { state, items } = useSession()
  const all = useMemo(() => findings(state, items), [state, items])
  const summary = useMemo(() => findingsSummary(state, all), [state, all])
  const [view, setView] = useKept('checks', ANY)
  const shown = all.filter((f) => (!view.class || view.class === 'all' || f.class === view.class) && (!view.result || view.result === 'all' || f.result === view.result))
  // A finding opened by a link stays visible, whatever the filter says.
  const outside = all.find((f) => f.id === selected && !shown.includes(f))
  const hidden = all.filter((f) => f.result === 'attention' && !shown.includes(f) && f !== outside).length
  const sum = useMemo(() => touched(state.project, all.filter((f) => f.result === 'attention' && f.id !== 'list')), [state.project, all])
  const cannot = all.filter((f) => f.result === 'not-evaluated').length
  const row = (f: Finding) => <Row key={f.id} f={f} open={f.id === selected} />
  return (
    <main className="checks-page">
      <header>
        <h1>Engineering checks</h1>
        <p className="lead">{summary.title}</p>
        <p>{plural(all.length, 'check')}: {all.length - cannot} could be done{cannot ? `, ${cannot} could not, because something they need is missing` : ''}.</p>
        {summary.text && <p>{summary.text}</p>}
        <p className="quiet">These checks compare the estimate with itself and with the recorded readings. They do not look at the drawing for you, and they do not judge the design.</p>
        {(sum.knownKg > 0 || sum.unknownGroups > 0) && <p className="quiet">The checks that need attention touch {plural(sum.members, 'member')}: <span className="num">{kg(sum.knownKg)} kg</span> of known steel, each bar group counted once{sum.unknownGroups > 0 && `, and ${plural(sum.unknownGroups, 'bar group')} without a quantity`}.{!state.memberList && ' The open member list touches everything and is left out here.'}</p>}
      </header>
      <div className="filters">
        <div className="sections" role="group" aria-label="Result">
          <button type="button" aria-pressed={!view.result} onClick={() => setView({ ...view, result: '' })}>All {all.length}</button>
          {RESULTS.map((r) => { const n = all.filter((f) => f.result === r).length; return n > 0 && <button type="button" key={r} aria-pressed={view.result === r} onClick={() => setView({ ...view, result: r })}>{RESULT_NAME[r]} {n}</button> })}
        </div>
        <label>Kind of check <select value={view.class} onChange={(e) => setView({ ...view, class: e.target.value })}><option value="">All</option>{FINDING_CLASSES.map((c) => { const n = all.filter((f) => f.class === c).length; return n > 0 && <option key={c} value={c}>{CLASS_NAME[c]} ({n})</option> })}</select></label>
      </div>
      {hidden > 0 && <p className="notice" role="status">{plural(hidden, 'check')} that {hidden === 1 ? 'needs' : 'need'} attention {hidden === 1 ? 'is' : 'are'} outside this filter. <button type="button" className="link" onClick={() => setView({ class: '', result: 'attention' })}>Show {hidden === 1 ? 'it' : 'them'}</button></p>}
      {outside && <section aria-label="The check you opened"><p className="quiet">You opened this check. It is outside the filter.</p><ul className="findings">{row(outside)}</ul></section>}
      {FINDING_CLASSES.map((c) => {
        const own = shown.filter((f) => f.class === c)
        return own.length > 0 && <section key={c} aria-labelledby={`class-${c}`}><h2 id={`class-${c}`}>{CLASS_NAME[c]}</h2><ul className="findings">{own.map(row)}</ul></section>
      })}
      {!shown.length && <div className="empty"><p>No check matches this filter.</p><button type="button" onClick={() => setView(ANY)}>Show all checks</button></div>}
    </main>
  )
}

function Row({ f, open }: { f: Finding; open: boolean }) {
  const { id, state, items, setView } = useSession()
  const at = useRef<HTMLLIElement>(null)
  const wasOpen = useRef(false)
  // Opened by a link from another screen: bring it into view. A click on the row itself is already there.
  useEffect(() => { if (open && !wasOpen.current) at.current?.scrollIntoView({ block: 'nearest' }); wasOpen.current = open }, [open])
  const several = f.memberIds.length > 1
  const toQueue = () => {
    const section = reviewGroups(state.project, items).find((g) => g.items.includes(f.queueItem!))?.section
    setView({ ...DEFAULT_VIEW, status: 'all', tab: isRoutine(section) ? 'routine' : 'queue', search: f.queueItem!.title })
  }
  const part = (name: string, text: string) => <div><dt>{name}</dt><dd>{text}</dd></div>
  return (
    <li ref={at} className={f.result}>
      <h3><button type="button" aria-expanded={open} aria-controls={open ? `finding-${f.id}` : undefined} onClick={() => go('checks', open ? '' : f.id)}><span className="turn" aria-hidden="true">{open ? '▾' : '▸'}</span><span>{f.question}<small>{f.found}</small></span></button></h3>
      <p className="outcome"><span className={`result ${f.result}`}>{RESULT_NAME[f.result]}</span>{f.memberIds.length > 0 && <small>{plural(f.memberIds.length, 'member')}</small>}</p>
      {open && (
        <div className="finding" id={`finding-${f.id}`}>
          <dl className="brief">
            {part('Compared', f.compared)}
            {part('Looked at', f.scope)}
            {part('Rests on', f.basis)}
            {part('Cannot show', f.limit)}
            {part('Why it matters', f.consequence)}
            {f.memberIds.length > 0 && part('Members and steel', `${f.memberIds.length > 8 ? `${f.memberIds.slice(0, 7).join(', ')} and ${f.memberIds.length - 7} more` : f.memberIds.join(', ')}. ${f.groupKeys.length ? `${kg(f.knownKg)} kg known${f.unknownGroups ? `, ${plural(f.unknownGroups, 'bar group')} without a quantity` : ''}` : 'No bar group'}`)}
          </dl>
          {f.notes && <ul className="notes">{f.notes.slice(0, 12).map((n, i) => <li key={i}>{n}</li>)}{f.notes.length > 12 && <li>{f.notes.length - 12} more like these</li>}</ul>}
          {f.peers && (
            <div className="scroll">
              <table className="peers list">
                <caption>Each beam beside the middle value of its size</caption>
                <thead><tr><th scope="col">Member</th><th scope="col" className="num">This beam, {f.peers[0].unit}</th><th scope="col" className="num">Middle value, {f.peers[0].unit}</th><th scope="col" className="num">Finished beams of this size</th><th scope="col">What the project shows about it</th></tr></thead>
                <tbody>{f.peers.map((p) => <tr key={p.memberId}><th scope="row"><a href={href('quantities', p.memberId)}>{p.memberId}</a></th><td className="num" data-label={`This beam, ${p.unit}`}>{p.value.toFixed(2)}</td><td className="num" data-label={`Middle value, ${p.unit}`}>{p.baseline.toFixed(2)}</td><td className="num" data-label="Beams of this size">{p.group}</td><td>{p.reasons.length ? p.reasons.map((r) => <small key={r}>{r}</small>) : 'No reason was found here'}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {f.id === 'spans' && <Accepted />}
          <div className="actions">
            {f.evidenceId && <a className={`button${f.result === 'attention' ? ' primary' : ''}`} href={href('evidence', f.evidenceId)}>Open on the drawing</a>}
            {f.memberIds.length > 0 && <a className="button" href={href('quantities', several ? undefined : f.memberIds[0])} onClick={() => { if (several) setKept(id, 'quantities', { ...ALL_BOQ, only: { ids: f.memberIds, why: f.question } }) }}>Open the affected {several ? 'members' : 'member'}</a>}
            {f.queueItem && <a className="button" href={href('review')} onClick={toQueue}>Open in the risk queue</a>}
            {f.references && <a className="button" href={href('references')}>Open the references</a>}
          </div>
        </div>
      )}
    </li>
  )
}

/** Differences a person accepted, and the way to ask again. */
function Accepted() {
  const { state, act, saving } = useSession()
  const [error, setError] = useState<string | null>(null)
  if (!state.judged?.length) return null
  return (
    <>
      <ul className="plain">{state.judged.map((j) => <li key={j.memberId}><strong>{j.memberId}</strong> accepted by {j.by}, {when(j.at)}. <button type="button" className="link" disabled={saving} aria-label={`Ask again about ${j.memberId}`} onClick={() => void act((s, who) => reopenUnusual(s, j.memberId, { ...who, reason: 'Asked again' }), `${j.memberId} is asked again.`).then(setError)}>Ask again</button></li>)}</ul>
      <Problem>{error}</Problem>
    </>
  )
}
