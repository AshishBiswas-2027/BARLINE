// F004, section 11: the engineering references behind the calculation. Reading and searching here never changes the project.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ruleById } from '../engine/rules.ts'
import { DIFFERENCES, KIND_MEANS, NO_STANDARD, noteById, referenceOf, standingOf, type MemberKind } from '../reference/notes.ts'
import { linked, nameOf, search, type Hit } from '../reference/search.ts'
import { contextFor } from '../reference/context.ts'
import { explainNote, mayExplain, type Explanation } from '../reference/explain.ts'
import { StateMark, plural } from './bits.tsx'
import { href, useKept, useSession } from './session.tsx'

const EXAMPLES = ['what does cover mean', 'are laps measured', 'hook tail', 'mass per metre', '26.2.5.1', 'RUL-13']
const PLACE: Record<string, string> = { overview: 'the overview', quantities: 'the reinforcement BOQ', checks: 'engineering checks', review: 'the risk queue', evidence: 'the evidence', corrections: 'corrections', history: 'history', export: 'export', drawings: 'drawings' }

/** The last screen before the references. Links between records do not count, so one step leads back to the work. */
let cameFrom = ''
if (typeof window !== 'undefined') window.addEventListener('hashchange', (e) => {
  const from = e.oldURL.includes('#') ? e.oldURL.slice(e.oldURL.indexOf('#')) : ''
  if (!/^#\/references(\/|$)/.test(from)) cameFrom = from
})
function BackLink() {
  const [from, setFrom] = useKept('references:from', '')
  useEffect(() => { if (cameFrom) { setFrom(cameFrom); cameFrom = '' } }, [setFrom])
  const target = cameFrom || from
  const place = PLACE[/^#\/([^/]+)/.exec(target)?.[1] ?? '']
  return <a className="ref-back" href={place ? target : href('overview')}>Back to {place ?? PLACE.overview}</a>
}

function Checked({ id }: { id: string }) {
  const s = standingOf(id)
  return <StateMark value={s.checked ? 'checked' : 'unchecked'} text={s.text} />
}
/** How far a rule can be trusted: a rule is only as checked as the pages it cites. */
function RuleStanding({ id }: { id: string }) {
  const refs = ruleById.get(id)!.references
  if (!refs.length) return <span className="quiet">No standard claimed</span>
  const open = refs.filter((r) => !standingOf(r).checked)
  return <StateMark value={open.length ? 'unchecked' : 'checked'} text={open.length ? `Not checked by a person: ${open.join(', ')}` : 'Its references are checked by a person'} />
}

function Hits({ hits, selected }: { hits: Hit[]; selected?: string }) {
  return (
    <ul className="plain ref-hits">
      {hits.map(({ id, why }) => {
        const note = noteById.get(id)
        return (
          <li key={id}>
            <a href={href('references', id)} aria-current={selected === id ? 'true' : undefined}><b>{id}</b> {nameOf(id)}</a>
            <small>{why}</small>
            {note && <small>{referenceOf(id).standard}, {referenceOf(id).clause}</small>}
            {note ? <Checked id={id} /> : <RuleStanding id={id} />}
            {note && <small>Limit: {note.limits[0]}</small>}
          </li>
        )
      })}
    </ul>
  )
}

function Results({ question, memberKind, selected }: { question: string; memberKind?: MemberKind; selected?: string }) {
  const found = useMemo(() => search(question, memberKind), [question, memberKind])
  if (found.outcome === 'empty') return null
  return (
    <section className="ref-results" aria-label="Search results">
      <p role="status" className={found.outcome === 'found' ? 'quiet' : 'notice'}>
        {found.outcome === 'found' ? `${plural(found.hits.length, 'record')} found.${found.message ? ` ${found.message}` : ''}` : <><strong>{found.outcome === 'none' ? 'No answer in our notes. ' : 'Search cannot decide this. '}</strong>{found.message.replace(/^Not in our notes[.:] */, '').replace(/^./, (c) => c.toUpperCase())}</>}
      </p>
      <Hits hits={found.hits} selected={selected} />
      {found.cautions.map((c) => <p className="notice" key={c}>These differ: {c}</p>)}
      {found.background.length > 0 && <><h3>Related, but not an answer</h3><Hits hits={found.background} selected={selected} /></>}
      <small>Reference search, on this computer. A match shows a related source. It does not show that the source applies here.</small>
    </section>
  )
}

/** AI wording of one note. Shown only in an example project of a build that allows it. */
function Explain({ id }: { id: string }) {
  const { state } = useSession()
  const [shown, setShown] = useState<Explanation | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  // The card is mounted anew for each record; leaving it stops the request.
  useEffect(() => () => request.current?.abort(), [])
  if (!mayExplain(state.project.synthetic)) return null
  const ask = async () => {
    const mine = request.current = new AbortController()
    setBusy(true)
    const answer = await explainNote(id, { synthetic: state.project.synthetic, signal: mine.signal })
    if (mine.signal.aborted || answer.noteId !== id) return
    setShown(answer)
    setBusy(false)
  }
  return (
    <div className="ref-explain">
      <button type="button" disabled={busy} onClick={() => void ask()}>{busy ? 'Asking…' : 'Explain with AI'}</button>
      <small>Sends only the ID {id}. Nothing of the project is sent.</small>
      <div role="status">
        {shown && <><h3>{shown.path}</h3>{shown.message && <p className="notice">{shown.message} The note itself is shown instead.</p>}{shown.sentences.map((s, i) => <p key={i}>{s}</p>)}{shown.path === 'AI explanation' && <small>Written by AI{shown.model ? ` (${shown.model})` : ''} from {id} only. Its words and numbers were compared with the note by software.</small>}</>}
      </div>
    </div>
  )
}

function Card({ id }: { id: string }) {
  const note = noteById.get(id), rule = ruleById.get(id)
  if (!note && !rule) return <section className="ref-card"><h2>{id}</h2><p>There is no record with this ID.</p></section>
  const links = linked(id), differs = DIFFERENCES.filter((d) => d.ids.includes(id))
  const differences = differs.map((d) => <p className="notice" key={d.text}>These differ: {d.text}</p>)
  if (rule) return (
    <section className="ref-card" aria-labelledby="ref-title">
      <header><small>Rule of the calculator, {rule.category}</small><h2 id="ref-title" tabIndex={-1}><b>{id}</b> {rule.title}</h2><RuleStanding id={id} /></header>
      <dl>
        {rule.lengths && <><dt>Lengths</dt><dd>{rule.lengths}</dd></>}
        <dt>Still to confirm on the drawing</dt><dd>{rule.confirm ?? 'Nothing is recorded.'}</dd>
        <dt>Version</dt><dd className="ref-plain">{rule.version}</dd>
      </dl>
      {differences}
      <h3>Reference behind it</h3>
      {links.length ? <Hits hits={links} /> : <p>{NO_STANDARD}</p>}
    </section>
  )
  const r = referenceOf(id), standing = standingOf(id)
  return (
    <section className="ref-card" aria-labelledby="ref-title">
      <header><small>{KIND_MEANS[note!.kind]}</small><h2 id="ref-title" tabIndex={-1}><b>{id}</b> {note!.title}</h2><Checked id={id} /><small>{standing.detail}</small></header>
      <h3>Source summary, in our own words</h3>
      <ul className="notes">{note!.says.map((s) => <li key={s}>{s}</li>)}</ul>
      <dl>
        <dt>Applies when</dt><dd>{note!.when}. {note!.members ? `About ${note!.members.join(' and ')}s only.` : ''}</dd>
        <dt>Limits</dt><dd>{note!.limits.join(' ')}</dd>
        <dt>Source</dt><dd>{r.standard}, {r.clause}</dd>
        <dt>Page</dt><dd>{note!.page ?? 'Not recorded'}</dd>
        <dt>Copy that was read</dt><dd>{r.copy}</dd>
        <dt>Later changes</dt><dd>{note!.later}</dd>
        <dt>Read from</dt><dd>{note!.readFrom}</dd>
      </dl>
      {differences}
      <h3>Rules that use it</h3>
      {links.length ? <Hits hits={links} /> : <p>No rule of the calculator uses this note.</p>}
      <Explain id={id} />
    </section>
  )
}

/** The page. `selected` is a reference or rule ID, or empty. */
export function References({ selected }: { selected: string }) {
  const [question, setQuestion] = useKept('references:question', '')
  const box = useId()
  const first = useRef(true)
  // Moving to another record brings its heading into view, also on a phone where the card is below the list.
  useEffect(() => {
    if (first.current && !selected) { first.current = false; return }
    first.current = false
    document.getElementById('ref-title')?.focus()
  }, [selected])
  return (
    <main className="references">
      <header>
        <BackLink />
        <h1>References</h1>
        <p className="quiet">Our own notes on the standards behind the measuring rules. They explain a calculation. They never change it, and they do not certify a design.</p>
      </header>
      <div className={selected ? 'ref-page with-card' : 'ref-page'}>
        <div className="ref-find">
          <form role="search" onSubmit={(e) => e.preventDefault()}>
            <label htmlFor={box}>Search by subject, clause or ID</label>
            <input id={box} type="search" value={question} onChange={(e) => setQuestion(e.target.value)} autoComplete="off" maxLength={300} />
          </form>
          <p className="ref-examples">Try {EXAMPLES.map((x) => <button key={x} type="button" className="link" onClick={() => setQuestion(x)}>{x}</button>)}</p>
          <Results question={question} selected={selected} />
          {!question.trim() && <><h2>All notes</h2><Hits hits={[...noteById.keys()].map((n) => ({ id: n, why: KIND_MEANS[noteById.get(n)!.kind] }))} selected={selected} /><h2>Rules of the calculator</h2><Hits hits={[...ruleById.values()].map((r) => ({ id: r.id, why: r.category.replace(/^./, (c) => c.toUpperCase()) }))} selected={selected} /></>}
        </div>
        {selected && <Card key={selected} id={selected} />}
      </div>
    </main>
  )
}

function PanelSearch({ memberKind }: { memberKind?: MemberKind }) {
  const [question, setQuestion] = useState('')
  const box = useId()
  return (
    <div className="ref-find">
      <label htmlFor={box}>Search the references{memberKind ? ` for this ${memberKind}` : ''}</label>
      <input id={box} type="search" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} autoComplete="off" maxLength={300} />
      <Results question={question} memberKind={memberKind} />
    </div>
  )
}

/** The same records beside a calculation, a finding or a question. `ruleIds` are the rules the calculation used; `topics` are plain words such as a value name. */
export function ReferencePanel({ ruleIds, topics, memberKind }: { ruleIds: string[]; topics?: string[]; memberKind?: MemberKind }) {
  const task = JSON.stringify([ruleIds, topics ?? [], memberKind ?? null])
  const context = useMemo(() => contextFor({ ruleIds, topics, memberKind }), [task])
  if (!ruleIds.length && !topics?.length) return null
  const { rules, notes, missing, differences } = context
  return (
    <details className="ref-panel">
      <summary><span>References for this calculation</span> <small>{plural(notes.length, 'note')}, {plural(rules.length, 'rule')}</small></summary>
      <div>
        {rules.length > 0 && <h4>What the calculation does</h4>}
        <ul className="plain">
          {rules.map(({ rule, noStandard, confirm }) => (
            <li key={rule.id}>
              <a href={href('references', rule.id)}>{rule.id}</a> {rule.title}
              <small>{noStandard ? 'No standard is claimed: arithmetic, geometry or a product decision.' : `Supported by ${rule.references.join(', ')}`}</small>
              {confirm && <small>Still to confirm: {confirm}</small>}
            </li>
          ))}
        </ul>
        {notes.length > 0 && <h4>What the references say</h4>}
        <ul className="plain">
          {notes.map(({ note, because, applies, appliesText }) => (
            <li key={note.id}>
              <a href={href('references', note.id)}>{note.id}</a> {note.title}
              <small>{referenceOf(note.id).standard}, {referenceOf(note.id).clause}. {because}.</small>
              <p>{note.says.join(' ')}</p>
              <small className={applies === 'other-member' ? 'ref-not-here' : undefined}>{appliesText}</small>
              <small>Limits: {note.limits.join(' ')}</small>
              <Checked id={note.id} />
            </li>
          ))}
        </ul>
        {differences.map((d) => <p className="notice" key={d}>These differ: {d}</p>)}
        {missing.length > 0 && <><h4>What the references cannot tell you</h4><ul className="notes">{missing.map((m) => <li key={m}>{m}</li>)}</ul></>}
        <small>Source summary, written without AI. It explains the calculation and does not certify the design.</small>
        <PanelSearch key={task} memberKind={memberKind} />
        <a href={href('references')}>Open all references</a>
      </div>
    </details>
  )
}
