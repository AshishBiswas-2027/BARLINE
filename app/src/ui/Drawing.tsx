// The drawing. Only the visible region is rendered, so memory depends on the window, not on the sheet size or zoom.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Box, Source } from '../model/project.ts'
import { fingerprint, loadDrawing, saveDrawing, WrongDrawing } from '../storage.ts'
import { markKey, type About, type Look } from '../review/target.ts'
import type { PDFPageProxy } from './pdf.ts'
import { useSession } from './session.tsx'
import { closeUp, onPage, onVisiblePage, sameGeometry, sharpness, wholePage, type Size, type View } from './place.ts'

export type Region = { box: Box; label?: string; active?: boolean; /** What the mark shows. */ purpose?: string }
type Fit = 'evidence' | 'all' | 'page' | 'free'
/** A sheet known to matter, without an exact place on it. */
export type PageRef = { source: string; page: number; note: string }

const MAX_SCALE = 12
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export default function Drawing({ projectId, sources, regions, focusKey, pages: pageRefs = [], openPage, name = 'Drawing', onCompare, comparing, together, about, onLook }: {
  projectId: string; sources: Source[]; regions: Region[]; focusKey: string
  /** Sheets named by the question without an exact place. */
  pages?: PageRef[]
  /** Set when the reviewer picked one of them. */
  openPage?: PageRef
  name?: string; onCompare?: () => void; comparing?: boolean
  /** The question is about all marks at once, such as a member list. */
  together?: boolean
  /** The request this picture is drawn for. It comes back with the report once the picture is complete. */
  about?: About
  onLook?: (look: Look) => void
}) {
  const picked = regions.find((r) => r.active)
  const lead = picked ?? regions[0]
  const box = lead?.box
  const wanted = openPage ?? box ?? pageRefs[0]
  const start: Fit = !openPage && box ? (together && !picked ? 'all' : 'evidence') : 'page'
  const [place, setPlace] = useState({ source: wanted?.source ?? sources[0]?.id ?? '', page: wanted?.page ?? 1 })
  const [fit, setFit] = useState<Fit>(start)
  const [seen, setSeen] = useState(focusKey)
  if (seen !== focusKey) {
    // A new question or a different evidence region: go to its sheet.
    setSeen(focusKey)
    if (wanted) setPlace({ source: wanted.source, page: wanted.page })
    setFit(start)
  }

  const [marks, setMarks] = useState(true)
  const [full, setFull] = useState(false)
  const shell = useRef<HTMLElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<Size>({ w: 0, h: 0 })
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [problem, setProblem] = useState<'missing' | 'different' | 'failed' | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [free, setFree] = useState<View | null>(null)
  const [drawn, setDrawn] = useState<(View & { source: string; page: number; mark: string | null; about: About | null }) | null>(null)
  const [uploadError, setUploadError] = useState('')
  const { refreshDrawings } = useSession()

  useLayoutEffect(() => {
    const el = frame.current!
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    let release: (() => void) | undefined
    let live = true
    void import('./pdf.ts').then((pdf) => { if (live) release = pdf.holdDocument() })
    return () => { live = false; release?.() }
  }, [])
  useEffect(() => {
    const change = () => setFull(document.fullscreenElement === shell.current && !!shell.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  useEffect(() => {
    let live = true
    setPage(null)
    setDrawn(null)
    setProblem(null)
    let opened: PDFPageProxy | null = null
    const source = sources.find((s) => s.id === place.source)
    if (!source) return setProblem('failed')
    import('./pdf.ts').then((pdf) => pdf.openPage(`${projectId}/${place.source}`, () => loadDrawing(projectId, source), place.page)).then((p) => {
      opened = p
      if (!live) return
      if (p) setPage(p)
      else setProblem('missing')
    }).catch((e) => {
      console.warn('drawing did not open', e)
      if (live) setProblem(e instanceof WrongDrawing ? 'different' : 'failed')
    })
    return () => { live = false; try { opened?.cleanup() } catch { /* still rendering; released with the document */ } }
  }, [projectId, sources, place.source, place.page, attempt])

  const base = useMemo(() => page?.getViewport({ scale: 1 }) ?? null, [page])
  const recorded = sources.find((x) => x.id === place.source)?.sheets.find((x) => x.page === place.page)?.geometry
  const trusted = !page || sameGeometry(page, recorded)
  const onSheet = useMemo(() => regions.filter((r) => r.box.source === place.source && r.box.page === place.page), [regions, place])
  // On another layout of the page, or outside it, a mark would point at the wrong thing. Then it is not drawn at all.
  const here = useMemo(() => (base && trusted ? onSheet.flatMap((r) => { const at = onPage(base, r.box); return onVisiblePage(base, at) ? [{ ...r, at }] : [] }) : []), [onSheet, base, trusted])
  const lost = base ? onSheet.length - here.length : 0

  const view = useMemo((): View | null => {
    if (!base || !size.w || !size.h) return null
    if (fit === 'free' && free) return free
    if (fit === 'page') return wholePage(base, size)
    // One mark at a readable size. Marks far apart would force such a small picture that none of them can be read.
    const one = fit === 'evidence' ? here.filter((r) => r.box === lead?.box) : []
    return closeUp(base, size, (one.length ? one : here).map((r) => r.at))
  }, [base, size, fit, free, here, lead?.box])

  const main = here.find((r) => r.box === lead?.box)
  const mainKey = main ? markKey(main.box) : null
  // What this picture is made for is fixed before it is drawn. A later choice needs a picture of its own.
  const request = useRef({ source: place.source, page: place.page, mark: mainKey, about: about ?? null })
  request.current = { source: place.source, page: place.page, mark: mainKey, about: about ?? null }
  const wish = about ? `${about.decision}|${about.revision}|${about.generation}` : ''

  useEffect(() => {
    if (!page || !view || !canvas.current) return
    let live = true
    let task: ReturnType<PDFPageProxy['render']> | null = null
    const asked = request.current
    const timer = setTimeout(() => {
      const ratio = sharpness(window.devicePixelRatio, size)
      const next = document.createElement('canvas')
      next.width = Math.round(size.w * ratio)
      next.height = Math.round(size.h * ratio)
      task = page.render({ canvas: next, viewport: page.getViewport({ scale: view.scale * ratio, offsetX: view.x * ratio, offsetY: view.y * ratio }) })
      task.promise.then(() => {
        const el = canvas.current
        if (!live || !el) return
        el.width = next.width
        el.height = next.height
        el.getContext('2d')!.drawImage(next, 0, 0)
        next.width = 0
        setDrawn({ ...view, ...asked })
      }).catch((e: Error) => { if (live && e.name !== 'RenderingCancelledException') setProblem('failed') })
    }, 50)
    return () => { live = false; clearTimeout(timer); task?.cancel() }
  }, [page, view, size, mainKey, wish])

  const move = useCallback((change: (v: View) => View) => {
    if (!view) return
    setFree(change(view))
    setFit('free')
  }, [view])
  const zoom = useCallback((factor: number, cx = size.w / 2, cy = size.h / 2) => move((v) => {
    const scale = clamp(v.scale * factor, 0.05, MAX_SCALE)
    const k = scale / v.scale
    return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
  }), [move, size])

  useEffect(() => {
    const el = frame.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoom])

  /** Back to the marked place, from any sheet and any zoom. */
  const toEvidence = () => { if (!box) return; if (!onSheet.length) setPlace({ source: box.source, page: box.page }); setFit('evidence') }
  const fullScreen = () => { void (document.fullscreenElement ? document.exitFullscreen() : shell.current?.requestFullscreen())?.catch(() => {}) }

  const drag = useRef<{ x: number; y: number } | null>(null)
  const keys: Record<string, () => void> = {
    '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': () => setFit('page'),
    ArrowLeft: () => move((v) => ({ ...v, x: v.x + 60 })), ArrowRight: () => move((v) => ({ ...v, x: v.x - 60 })),
    ArrowUp: () => move((v) => ({ ...v, y: v.y + 60 })), ArrowDown: () => move((v) => ({ ...v, y: v.y - 60 })),
    ...(box ? { e: () => toEvidence() } : {}), a: () => { if (here.length) setFit('all') }, h: () => setMarks((m) => !m), f: () => fullScreen(),
  }

  const pages = sources.flatMap((s) => s.sheets.map((sh) => ({ source: s.id, page: sh.page, name: `${sh.sheet || `Page ${sh.page}`}${sh.revision ? `, rev ${sh.revision}` : ''}` })))
  const at = pages.findIndex((p) => p.source === place.source && p.page === place.page)
  const show = (i: number) => {
    const p = pages[i]
    setPlace({ source: p.source, page: p.page })
    setFit(regions.some((r) => r.box.source === p.source && r.box.page === p.page) ? 'evidence' : 'page')
  }
  const sheet = pages[at]?.name ?? 'unknown sheet'
  const ref = pageRefs.find((p) => p.source === place.source && p.page === place.page)
  const note = !trusted ? 'This page is laid out differently from the one the places were recorded on. The marks are hidden, because they could point at the wrong thing.'
    : lost ? `${lost} recorded place${lost === 1 ? ' lies' : 's lie'} outside this page and cannot be shown.`
    : here.length && here.every((r) => r.box.role === 'context') ? 'The exact place of this value is not recorded. The dashed mark shows a related note.'
    : ref && !onSheet.length ? `The exact place on this sheet is not recorded. Look for: ${ref.note}.`
    : !box && !ref ? 'No place on the drawings is recorded for this item.' : ''
  const caption = main ? `${main.purpose ?? 'Marked value'}. Page ${place.page}, exact place${here.length > 1 ? `, 1 of ${here.length} marks on this sheet` : ''}.` : here.length ? `${here.length} marks on this sheet.` : `Page ${place.page}. No mark on this sheet.`
  const k = view && drawn ? view.scale / drawn.scale : 1

  // Reported from the finished picture: the sheet it holds, and the highlighted place if it is really inside the window.
  const inView = !!main && !!view && main.at.x * view.scale + view.x < size.w - 8 && main.at.y * view.scale + view.y < size.h - 8 && (main.at.x + main.at.w) * view.scale + view.x > 8 && (main.at.y + main.at.h) * view.scale + view.y > 8
  const report = useRef(onLook)
  useEffect(() => { report.current = onLook })
  useEffect(() => {
    report.current?.(problem ? { state: problem, source: place.source, page: place.page, mark: null, about: null }
      : !drawn ? { state: 'loading', source: place.source, page: place.page, mark: null, about: null }
      : { state: 'drawn', source: drawn.source, page: drawn.page, mark: inView && drawn.mark === mainKey ? drawn.mark : null, about: drawn.about })
  }, [drawn, problem, place.source, place.page, inView, mainKey])

  async function add(file: File | undefined) {
    if (!file) return
    const bytes = await file.arrayBuffer()
    if ((await fingerprint(bytes)) !== sources.find((s) => s.id === place.source)?.sha256) return setUploadError('This is not the same file the values were read from. Choose the original PDF.')
    try {
      await saveDrawing(projectId, place.source, bytes)
      setUploadError('')
      refreshDrawings()
      setAttempt((n) => n + 1)
    } catch { setUploadError('The browser could not store this file. Free some space and try again.') }
  }

  return (
    <section className="drawing" aria-label={name} ref={shell}>
      <div className="toolbar">
        <button type="button" className="icon" aria-label="Previous sheet" disabled={at <= 0} onClick={() => show(at - 1)}>‹</button>
        <select aria-label="Sheet" value={at} onChange={(e) => show(Number(e.target.value))}>{pages.map((p, i) => <option key={i} value={i}>{p.name}</option>)}</select>
        <button type="button" className="icon" aria-label="Next sheet" disabled={at >= pages.length - 1} onClick={() => show(at + 1)}>›</button>
        <span className="gap" />
        <button type="button" className="icon" aria-label="Zoom out" onClick={() => zoom(0.8)}>−</button>
        <output aria-label="Zoom">{view ? `${Math.round(view.scale * 100)}%` : '–'}</output>
        <button type="button" className="icon" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
        <button type="button" aria-pressed={fit === 'evidence' && onSheet.length > 0} disabled={!box} title={box ? 'Go to the marked place. Shortcut: E, when the drawing is focused' : 'No exact place is recorded'} onClick={toEvidence}>Evidence</button>
        {here.length > 1 && <button type="button" aria-pressed={fit === 'all'} title="Fit every mark of this question on this sheet. Shortcut: A" onClick={() => setFit('all')}>All marks</button>}
        <button type="button" aria-pressed={fit === 'page'} title="Shortcut: 0, when the drawing is focused" onClick={() => setFit('page')}>Whole sheet</button>
        <button type="button" title="Shortcut: H" onClick={() => setMarks((m) => !m)}>{marks ? 'Hide marks' : 'Show marks'}</button>
        {onCompare && <button type="button" aria-pressed={!!comparing} title="Show a second drawing below this one" onClick={onCompare}>Compare</button>}
        <button type="button" aria-pressed={full} title={full ? 'Leave full screen. Shortcut: F' : 'Full screen. Shortcut: F'} className="icon" aria-label={full ? 'Leave full screen' : 'Full screen'} onClick={fullScreen}><span aria-hidden="true">{full ? '×' : '⛶'}</span></button>
      </div>
      {!problem && <p className={`place-note${lost || !trusted ? ' warn' : ''}`} role="status">{note || caption}</p>}
      <div
        ref={frame} className="canvas" tabIndex={0} role="group"
        aria-label={`Sheet ${sheet}. ${here.length ? `${here.length} marked region${here.length === 1 ? '' : 's'}.` : 'No marked region.'} Arrow keys move, plus and minus zoom.`}
        onKeyDown={(e) => { if (e.target === e.currentTarget && !e.ctrlKey && !e.metaKey && !e.altKey && keys[e.key]) { e.preventDefault(); keys[e.key]() } }}
        onPointerDown={(e) => { if (e.button === 0 && page) { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId) } }}
        onPointerMove={(e) => {
          const from = drag.current
          if (!from) return
          drag.current = { x: e.clientX, y: e.clientY }
          move((v) => ({ ...v, x: v.x + e.clientX - from.x, y: v.y + e.clientY - from.y }))
        }}
        onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
      >
        <canvas ref={canvas} aria-hidden="true" style={{ visibility: drawn ? 'visible' : 'hidden', transform: view && drawn ? `translate(${view.x - drawn.x * k}px, ${view.y - drawn.y * k}px) scale(${k})` : undefined }} />
        {marks && view && drawn && here.map((r, i) => {
          const b = r.at
          return (
            <div key={i} className={`region ${r.box.role}${r.active || (r === main && here.length > 1) ? ' active' : ''}`} data-box={r.box.rect.join(',')} style={{ left: b.x * view.scale + view.x - 3, top: b.y * view.scale + view.y - 3, width: b.w * view.scale + 6, height: b.h * view.scale + 6 }}>
              {r.label && <span>{r.label}</span>}
            </div>
          )
        })}
        {!drawn && !problem && <p className="overlay">Opening {sheet}…</p>}
        {problem === 'failed' && <div className="overlay"><p>This sheet could not be shown.</p><button type="button" onClick={() => setAttempt((n) => n + 1)}>Try again</button></div>}
        {(problem === 'missing' || problem === 'different') && (
          <div className="overlay">
            <p>{problem === 'different' ? 'The stored copy of' : 'The PDF'} “{sources.find((s) => s.id === place.source)?.fileName}” {problem === 'different' ? 'is not the file the values were read from, so it is not shown.' : 'is not in this browser yet.'} You can still review without it.</p>
            <label className="button">Add this PDF<input type="file" accept="application/pdf" className="visually-hidden" onChange={(e) => void add(e.target.files?.[0])} /></label>
            <a className="button" href="#/drawings">Manage drawings</a>
            {uploadError && <p role="alert">{uploadError}</p>}
          </div>
        )}
      </div>
    </section>
  )
}
