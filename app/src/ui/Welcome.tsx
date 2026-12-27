// The opening page. One action: hand over the review file and the drawings, in any order. Everything else is secondary.
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import type { Project } from '../model/project.ts'
import { projectAt, restoreReview, startReview, type ReviewState } from '../review/state.ts'
import { DEFAULT_VIEW, type QueueView } from '../review/queue.ts'
import { complete, drawingsOf, EMPTY, takeFiles, type Intake, type Review } from '../review/intake.ts'
import { DEMOS } from '../synthetic/demos.ts'
import { drawingStates, fingerprint, forgetProject, keptInTabOnly, listProjects, loadPref, reviewStore, saveDrawing, savePref, type Saved } from '../storage.ts'
import { kg, plural, Problem, when } from './bits.tsx'
import { Cage } from './Cage.tsx'

export type Opened = { id: string; state: ReviewState; view: QueueView }

/** Reopens saved work; a newer calculator may add one revision, which is saved at once. */
export async function resume(saved: Saved, by: string): Promise<Opened> {
  const state = restoreReview(saved.state, { by: by || 'this browser', at: new Date().toISOString() })
  if (state !== saved.state) await reviewStore(saved.id).save(state, saved.state.revision)
  return { id: saved.id, state, view: { ...DEFAULT_VIEW, ...(await loadPref<QueueView>(`view:${saved.id}`)) } }
}
async function create(id: string, project: Project, files: [string, ArrayBuffer][]): Promise<Opened> {
  const state = startReview(project)
  for (const [sourceId, bytes] of files) await saveDrawing(id, sourceId, bytes)
  await reviewStore(id).save(state, null)
  await savePref(`view:${id}`, DEFAULT_VIEW)
  return { id, state, view: DEFAULT_VIEW }
}
/** The saved review of exactly this estimate. Another version of the values is another project and is never mixed with it. */
export const savedOf = (review: Review, saved: Saved[]): Saved | undefined =>
  saved.find((s) => s.id === review.id) ?? saved.find((s) => s.id === review.oldId && JSON.stringify(projectAt(s.state, 0)) === JSON.stringify(review.project))

export const Logo = () => <span className="logo"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect x="1.5" y="1.5" width="19" height="19" rx="3" /><rect className="tie" x="5" y="5" width="12" height="12" rx="2" /><path d="M7.2 7.2h.01M14.8 7.2h.01M7.2 14.8h.01M14.8 14.8h.01" /></svg>Barline</span>

const POINTS: [string, string][] = [
  ['Find what is doubtful', 'Missing notes, conflicting readings and unusual weights are ranked by the steel they affect.'],
  ['Read it on the drawing', 'Each question opens beside the marked note that answers it, on the original sheet.'],
  ['Correct it once', 'See the change in kg first. Totals, checks, approvals and the Excel BOQ then follow the saved value.'],
]

export function Welcome({ reviewer, open, packed }: { reviewer: string; open: (o: Opened) => void; /** The estimate inside a private review file. */ packed: Review | null }) {
  const [saved, setSaved] = useState<Saved[] | null>(null)
  const [files, setFiles] = useState<Intake>(() => ({ ...EMPTY, review: packed }))
  const [stored, setStored] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [forgetting, setForgetting] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const projects = useRef<HTMLDialogElement>(null)
  const refresh = useCallback(() => listProjects().then(setSaved).catch(() => { setSaved([]); setError('The saved projects of this browser could not be read. They were not changed.') }), [])
  useEffect(() => { document.title = 'Barline: check reinforcement quantities against the drawings'; void refresh() }, [refresh])

  const { review } = files
  const mine = review && saved ? savedOf(review, saved) : undefined
  useEffect(() => {
    if (!mine) return
    let live = true
    void drawingStates(mine.id, mine.state.project.sources).then((d) => { if (live) setStored(new Set(Object.keys(d).filter((k) => d[k] === 'attached'))) }).catch(() => {})
    return () => { live = false }
  }, [mine?.id])
  const drawings = drawingsOf(files, stored)
  const missing = drawings.filter((d) => d.state !== 'matched' && d.state !== 'attached')

  const attempt = async (what: string, work: () => Promise<Opened | null>) => {
    setBusy(what); setError(null)
    try { const o = await work(); if (o) open(o) } catch (e) { setError(`Not opened: ${e instanceof Error ? e.message.replace(/\.$/, '') : 'this browser refused it'}. Saved work is unchanged.`) } finally { setBusy('') }
  }
  const openReview = async (now: Intake, own: Saved | undefined): Promise<Opened> => {
    const pdfs = drawingsOf(now).flatMap((d): [string, ArrayBuffer][] => (d.pdf ? [[d.sourceId, d.pdf.bytes]] : []))
    if (!own) return create(now.review!.id, now.review!.project, pdfs)
    for (const [k, v] of pdfs) await saveDrawing(own.id, k, v)
    return resume(own, reviewer)
  }
  /** Opens by itself once the estimate and all of its drawings are here. */
  const take = (list: File[]) => attempt('Checking the files in this browser…', async () => {
    const now = await takeFiles(files, list)
    setFiles(now)
    if (!now.review) return null
    const all = await listProjects()
    const own = savedOf(now.review, all)
    const states = own ? await drawingStates(own.id, now.review.project.sources) : {}
    const here = new Set(Object.entries(states).flatMap(([k, s]) => (s === 'attached' ? [k] : [])))
    setSaved(all); setStored(here)
    if (now.messages.length || !complete(now, here)) return null
    setBusy('Opening the BOQ…')
    return openReview(now, own)
  })
  const demo = (id: keyof typeof DEMOS) => attempt('Drawing the example…', async () => {
    const before = (await listProjects()).find((s) => s.id === id)
    if (before) return resume(before, reviewer)
    const { project, files: made } = DEMOS[id].make()
    const sources = await Promise.all(project.sources.map(async (s) => ({ ...s, sha256: await fingerprint(made[s.id].buffer) })))
    return create(id, { ...project, sources }, Object.entries(made).map(([k, v]) => [k, v.buffer]))
  })
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const list = [...e.dataTransfer.files]; if (list.length && !busy) void take(list) }
  const pick = () => input.current?.click()
  const others = (Object.keys(DEMOS) as (keyof typeof DEMOS)[])
  const action = !review ? (files.pdfs.length ? 'Add the review file' : 'Open review files') : missing.length === drawings.length ? (drawings.length === 1 ? 'Choose the drawing' : 'Choose both PDFs') : 'Add the other PDF'

  return (
    <div className={`welcome${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }} onDrop={drop}>
      <header className="welcome-top">
        <Logo />
        <nav aria-label="Other ways to open">
          <button type="button" onClick={() => projects.current?.showModal()}>Projects{saved?.length ? ` (${saved.length})` : ''}</button>
          <button type="button" disabled={!!busy || !saved} onClick={() => void demo('demo-building')}>Try an example</button>
        </nav>
      </header>
      <main>
        <div className="pitch">
          <h1>Check the steel. See the source.</h1>
          <p>Barline opens a prepared reinforcement BOQ, shows which quantities are most doubtful, and puts each one beside the drawing note it was read from. Correct a value and the BOQ, the totals and the Excel file follow.</p>
          <input ref={input} id="file-all" type="file" multiple className="visually-hidden" tabIndex={-1} aria-hidden="true" accept={packed ? '.pdf,application/pdf' : '.html,.htm,.json,.pdf'} disabled={!!busy} onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ''; if (list.length) void take(list) }} />
          {mine ? (
            <div className="actions">
              <button type="button" className="primary big" disabled={!!busy} onClick={() => void attempt('Opening the BOQ…', () => openReview(files, mine))}>Continue your review</button>
              {missing.length > 0 && <button type="button" className="big" disabled={!!busy} onClick={pick}>{action}</button>}
            </div>
          ) : (
            <div className="actions">
              <button type="button" className="primary big" disabled={!!busy} onClick={pick}><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 15.5v-11h5l2 2.2h8v8.8zM2.5 9h15" /></svg>{action}</button>
              {review && <button type="button" className="big" disabled={!!busy} onClick={() => void attempt('Opening the BOQ…', () => openReview(files, mine))}>{files.pdfs.length ? 'View with one drawing' : 'View BOQ without drawings'}</button>}
            </div>
          )}
          <p className="hint">{packed ? 'Choose the original structural and architectural PDFs together or one after the other, in either order. You can add them later as well.' : 'Choose the private review file (.html) and both original PDFs, together or one by one, in any order, or drop them here. The review file is supplied with the Excel workbook. This opens a prepared estimate; it does not read new drawings.'}</p>
          <p className="working-now" role="status">{busy}</p>
          <Problem>{error}</Problem>
          {(files.messages.length > 0 || files.problems.length > 0) && (
            <div className="problem" role="alert">
              <ul className="plain">{files.messages.map((m) => <li key={m}>{m}</li>)}</ul>
              {files.problems.length > 0 && <ul>{files.problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}{files.problems.length > 6 && <li>and {files.problems.length - 6} more.</li>}</ul>}
            </div>
          )}
          {(review || files.pdfs.length > 0) && (
            <ul className="tray" aria-label="Files so far">
              <li className={review ? 'have' : undefined}><strong>Review file</strong><span>{review ? `${review.project.name}${review.release ? `, ${review.release}` : ''}${review.project.synthetic ? ', invented example' : ''}` : 'Still needed'}</span></li>
              {review ? drawings.map((d) => <li key={d.sourceId} className={d.state === 'matched' || d.state === 'attached' ? 'have' : undefined}><strong>{d.role}</strong><span>{d.state === 'matched' || d.state === 'attached' ? `${d.fileName}: ${d.message}` : `${d.fileName}: still needed to show marked places`}</span>{d.pdf && <button type="button" className="link" disabled={!!busy} aria-label={`Remove ${d.pdf.name}`} onClick={() => setFiles({ ...files, pdfs: files.pdfs.filter((p) => p !== d.pdf), messages: [], problems: [] })}>Remove</button>}</li>)
                : files.pdfs.map((p) => <li key={p.sha}><strong>PDF</strong><span>{p.name}: compared once the review file is here</span><button type="button" className="link" aria-label={`Remove ${p.name}`} onClick={() => setFiles({ ...files, pdfs: files.pdfs.filter((x) => x !== p), messages: [], problems: [] })}>Remove</button></li>)}
              {mine && <li className="have"><strong>Saved here</strong><span>{mine.state.revision ? `Revision ${mine.state.revision}, ${when(mine.savedAt)}` : 'Opened before, no changes yet'}</span></li>}
            </ul>
          )}
          {keptInTabOnly() && <p className="notice">This browser does not keep files for this page. You can review and export, but the work is gone when this tab closes.</p>}
        </div>
        <Cage />
      </main>
      <dl className="points">{POINTS.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
      <footer>Files stay in this browser and are never uploaded. {packed ? 'This private file and the public site do not share saved work.' : 'The example uses invented drawings and values.'}</footer>

      <dialog ref={projects} className="projects-dialog" aria-labelledby="projects-title" onClose={() => setForgetting(null)}>
        <header><h2 id="projects-title">Projects in this browser</h2><button type="button" onClick={() => projects.current?.close()}>Close</button></header>
        {!saved?.length ? <p className="quiet">Nothing is saved here yet.</p> : (
          <ul className="projects">
            {saved.map((s) => (
              <li key={s.id}>
                <div><strong>{s.name}</strong> <span className={s.synthetic ? 'tag example' : 'tag private'}>{s.synthetic ? 'Example' : 'Private project'}</span>
                  <small>{s.state.revision ? `Revision ${s.state.revision}, saved ${when(s.savedAt)}` : `Opened ${when(s.savedAt)}, no changes`}{s.state.revisions.at(-1) ? `. ${kg(s.state.revisions.at(-1)!.after.knownKg)} kg` : ''}</small></div>
                {forgetting === s.id ? (
                  <div className="actions"><span>Delete this project, its history and its drawings from this browser?</span><button type="button" className="danger" onClick={() => void forgetProject(s.id).then(() => { setForgetting(null); return refresh() }).catch(() => setError('It could not be deleted. Try again.'))}>Delete</button><button type="button" autoFocus onClick={() => setForgetting(null)}>Keep</button></div>
                ) : (
                  <div className="actions"><button type="button" className="quiet-button" onClick={() => setForgetting(s.id)}>Delete…</button><button type="button" disabled={!!busy} onClick={() => void attempt('Opening the project…', () => resume(s, reviewer))}>Continue</button></div>
                )}
              </li>
            ))}
          </ul>
        )}
        <h3>Examples</h3>
        <ul className="projects">
          {others.filter((id) => !saved?.some((s) => s.id === id)).map((id) => (
            <li key={id}><div><strong>{DEMOS[id].title}</strong><small>{DEMOS[id].about}</small></div><div className="actions"><button type="button" disabled={!!busy || !saved} onClick={() => void demo(id)}>Open example</button></div></li>
          ))}
          {saved && others.every((id) => saved.some((s) => s.id === id)) && <li><small>All examples are open above. Delete one to start it again.</small></li>}
        </ul>
        <p className="quiet">{plural(others.length, 'example')} with invented drawings and values. {files.review ? '' : `A project file (.json) from an earlier version opens with “${action}” as well.`}</p>
      </dialog>
    </div>
  )
}
