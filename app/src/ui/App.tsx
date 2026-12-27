import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { evaluate } from '../review/state.ts'
import { reviewSummary } from '../review/groups.ts'
import { checkReview, embeddedSnapshot, type Review } from '../review/intake.ts'
import { checkStorage, keptInTabOnly, listProjects, loadPref, savePref } from '../storage.ts'
import { kg } from './bits.tsx'
import { Checks } from './Checks.tsx'
import { Corrections } from './Corrections.tsx'
import { Drawings } from './Drawings.tsx'
import { ExportPage } from './Export.tsx'
import { History } from './History.tsx'
import { Overview } from './Overview.tsx'
import { Quantities } from './Quantities.tsx'
import { Queue } from './Queue.tsx'
import { References } from './References.tsx'
import { go, href, noteRoute, PLACE_NAME, readKept, SessionProvider, setKept, useRoute, useSession } from './session.tsx'
import { Logo, resume, savedOf, Welcome, type Opened } from './Welcome.tsx'
import { Workspace } from './Workspace.tsx'

export function App() {
  const [opened, setOpened] = useState<Opened | null>(null)
  const [reviewer, setReviewerState] = useState('')
  const [ready, setReady] = useState(false)
  const [packed, setPacked] = useState<Review | null>(null)
  const [damaged, setDamaged] = useState(false)
  const setReviewer = useCallback((name: string) => { setReviewerState(name); void savePref('reviewer', name).catch(() => {}) }, [])

  // A reload returns to the project that was open; the address already holds the screen.
  useEffect(() => {
    let live = true
    void (async () => {
      await checkStorage()
      // A private review file brings its estimate along. It passes the same checks as any chosen file.
      let own: Review | null = null
      try { const inside = embeddedSnapshot(); own = inside ? await checkReview(inside, null) : null } catch { if (live) setDamaged(true) }
      if (live) setPacked(own)
      const name = (await loadPref<string>('reviewer')) ?? ''
      const last = await loadPref<string | null>('open')
      const all = last ? await listProjects() : []
      const saved = all.find((p) => p.id === last && (!own || savedOf(own, all)?.id === last))
      const again = saved ? await resume(saved, name) : null
      if (!live) return
      setReviewerState(name)
      setOpened(again)
    })().catch((e) => console.warn('could not reopen the last project', e)).finally(() => { if (live) setReady(true) })
    return () => { live = false }
  }, [])

  const open = (o: Opened) => { void savePref('open', o.id).catch(() => {}); go('overview'); setOpened(o) }
  const close = () => { void savePref('open', null).catch(() => {}); go(''); setOpened(null) }
  if (!ready) return <p className="loading">Opening…</p>
  if (damaged) return <main className="empty"><Logo /><h1>This review file is damaged</h1><p>The estimate inside it could not be read. Use the original copy of the file. Nothing in this browser was changed.</p></main>
  if (!opened) return <Welcome reviewer={reviewer} open={open} packed={packed} />
  return (
    <SessionProvider key={opened.id} id={opened.id} initial={opened.state} initialView={opened.view} reviewer={reviewer} setReviewer={setReviewer} close={close}>
      <Shell />
    </SessionProvider>
  )
}

/** The eight destinations, in the order of the work. Icons are only a help for the narrow sidebar; the name is always there for a reader. */
const PLACES = [
  ['overview', 'M3 3h7v7H3zM12 3h5v4h-5zM12 9h5v8h-5zM3 12h7v5H3z'],
  ['quantities', 'M3 4h14v12H3zM3 8h14M8 8v8'],
  ['checks', 'M4 5l1.5 1.5L8 4M4 11l1.5 1.5L8 10M11 5.5h6M11 11.5h6M4 16.5h13'],
  ['review', 'M10 3l7.5 13.5h-15zM10 8v4M10 14v.6'],
  ['evidence', 'M9 3.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM13 13l4 4'],
  ['corrections', 'M3 17l.8-3.5L13 4.3l2.7 2.7-9.2 9.2zM11 17h6'],
  ['history', 'M10 3a7 7 0 1 1-6.6 4.6M3 3.5v4.2h4.2M10 6.5V10l2.6 1.8'],
  ['export', 'M10 3v9M6.5 8.8L10 12.3l3.5-3.5M3.5 14v3h13v-3'],
] as const


function Shell() {
  const { id, state, items, exceptions, missingDrawings, reviewer, setReviewer, saving, notice, close } = useSession()
  const { screen, arg } = useRoute()
  noteRoute(screen, arg)
  const { estimate } = evaluate(state.project)
  const { total } = estimate
  const [naming, setNaming] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { void loadPref<boolean>('sidebar').then((v) => setNarrow(!!v)).catch(() => {}) }, [])
  const open = useMemo(() => reviewSummary(state, items).exceptions, [state, items])
  const at = screen in PLACE_NAME ? screen : 'overview'
  const name = PLACE_NAME[at]
  useEffect(() => { document.title = `${name}, ${state.project.name}, Barline` }, [name, state.project.name])
  // The two long lists keep their own place (useKeptScroll).
  useLayoutEffect(() => { if (at !== 'review' && at !== 'quantities') window.scrollTo(0, 0) }, [at])
  useEffect(() => { setMenu(false); if (screen === 'evidence' && arg) setKept(id, 'evidence', arg) }, [id, screen, arg])
  // Listened for on the window: not every browser moves the focus to a button that was tapped.
  useEffect(() => {
    if (!menu) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); menuButton.current?.focus() } }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [menu])
  // Evidence review opens the question that was last in view, else the first one that needs a person.
  const lastSeen = readKept(id, 'evidence', '')
  const evidence = items.some((i) => i.id === lastSeen) ? lastSeen : exceptions[0]?.id ?? lastSeen
  const count: Record<string, [number, string]> = { review: [open, 'to decide'] }
  const allApproved = total.complete && state.approvals.length === estimate.members.length && state.memberList
  return (
    <div className={`shell${screen === 'evidence' ? ' fixed' : ''}${narrow ? ' narrow' : ''}${menu ? ' menu-open' : ''}`}>
      <a className="skip" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById('content')?.focus() }}>Skip to content</a>
      <header className="top">
        <button type="button" className="menu" ref={menuButton} aria-expanded={menu} aria-controls="places" onClick={() => setMenu(!menu)}>Menu</button>
        <div className="project">
          <button type="button" className="home" onClick={close} aria-label="Projects" title="Back to the opening page"><Logo /></button>
          <strong>{state.project.name}</strong>
          <span className={state.project.synthetic ? 'tag example' : 'tag private'}>{state.project.synthetic ? 'Example, invented data' : 'Private project'}</span>
        </div>
        <div className="files">
          <a className={missingDrawings ? 'manage missing' : 'manage'} href={href('drawings')} aria-current={at === 'drawings' ? 'page' : undefined}>Manage drawings{missingDrawings ? ` (${missingDrawings} missing)` : ''}</a>
          <a className="manage" href={href('references')} aria-current={at === 'references' ? 'page' : undefined}>References</a>
        </div>
        <div className="total">
          <span className="num" data-total>{kg(total.knownKg)} kg</span>
          <small>{allApproved ? 'approved' : !total.complete ? 'draft, incomplete' : 'draft'}{total.estimatedKg > 0 && `, ${kg(total.estimatedKg)} kg estimated`}</small>
        </div>
        <div className="who">
          <span className="rev">Revision {state.revision}<small>{saving ? 'saving' : keptInTabOnly() ? 'this tab only' : 'saved here'}</small></span>
          {naming ? <input aria-label="Reviewer name" autoFocus value={reviewer} onChange={(e) => setReviewer(e.target.value)} onBlur={() => setNaming(false)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') setNaming(false) }} />
            : reviewer.trim() && <button type="button" className="link" title="The name recorded with checks. It is not a login." onClick={() => setNaming(true)}>{reviewer}</button>}
        </div>
      </header>
      <nav className="side" id="places" aria-label="Project">
        <ul>
          {PLACES.map(([p, icon]) => (
            <li key={p}>
              <a href={href(p, p === 'evidence' ? evidence : undefined)} aria-current={at === p ? 'page' : undefined} title={narrow ? PLACE_NAME[p] : undefined}>
                <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d={icon} /></svg>
                <span>{PLACE_NAME[p]}</span>
                {count[p]?.[0] > 0 && <b aria-label={`${count[p][0]} ${count[p][1]}`}>{count[p][0]}</b>}
              </a>
            </li>
          ))}
        </ul>
        <button type="button" className="fold" aria-pressed={narrow} onClick={() => { setNarrow(!narrow); void savePref('sidebar', !narrow).catch(() => {}) }} aria-label={narrow ? 'Show names in the sidebar' : 'Make the sidebar narrow'}><span aria-hidden="true">{narrow ? '»' : '«'}</span><span className="fold-text">Narrow sidebar</span></button>
      </nav>
      <div id="content" tabIndex={-1}>
        {keptInTabOnly() && <p className="notice tab-only" role="status">This browser does not keep files for this page. Your work is gone when this tab closes: export the BOQ and save your answers first.</p>}
        <Boundary key={screen}>
          {at === 'evidence' ? <Workspace target={arg} /> : at === 'quantities' ? <Quantities selected={arg} /> : at === 'checks' ? <Checks selected={arg} /> : at === 'review' ? <Queue /> : at === 'corrections' ? <Corrections /> : at === 'history' ? <History /> : at === 'export' ? <ExportPage /> : at === 'references' ? <References selected={arg} /> : at === 'drawings' ? <Drawings /> : <Overview />}
        </Boundary>
      </div>
      <div className={`toast${notice || saving ? ' on' : ''}`} role="status">{saving ? 'Saving…' : notice}</div>
    </div>
  )
}

/** A fault in one screen must not hide the saved work. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (!this.state.error) return this.props.children
    return <main className="empty" role="alert"><h1>This screen could not be shown</h1><p>Your saved work is not affected. {this.state.error.message}</p><button type="button" className="primary" onClick={() => window.location.reload()}>Reload</button> <a className="button" href={href('overview')}>Go to the overview</a></main>
  }
}
