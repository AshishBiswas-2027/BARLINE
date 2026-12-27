// The PDFs of an open project: which are here, which are missing, and adding them without touching the review.
import { useEffect, useState } from 'react'
import { matchDrawings, roleOf, strangers, type Pdf } from '../review/drawings.ts'
import { drawingStates, fingerprint, saveDrawing, type StoredDrawing } from '../storage.ts'
import { plural, Problem } from './bits.tsx'
import { useSession } from './session.tsx'

export const readPdfs = (files: File[], slot?: string): Promise<Pdf[]> => Promise.all(files.map(async (f) => { const bytes = await f.arrayBuffer(); return { name: f.name, bytes, sha: await fingerprint(bytes), ...(slot === undefined ? {} : { slot }) } }))

export function FileButton({ id, text, accept, multiple, onFiles, disabled }: { id: string; text: string; accept: string; multiple?: boolean; onFiles: (files: File[]) => void; disabled?: boolean }) {
  return <label className="button" htmlFor={id}>{text}<input id={id} type="file" className="visually-hidden" accept={accept} multiple={multiple} disabled={disabled} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onFiles(files) }} /></label>
}

const TEXT: Record<StoredDrawing, string> = { attached: 'Attached. Its contents match the project', different: 'The stored file is not the one the values were read from, so it is not shown', missing: 'Not in this browser. Marked places cannot be shown' }

export function Drawings() {
  const { id, state, refreshDrawings } = useSession()
  const { sources } = state.project
  const [stored, setStored] = useState<Record<string, StoredDrawing> | null>(null)
  const [messages, setMessages] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => drawingStates(id, sources).then(setStored).catch(() => setError('The stored drawings could not be read. Reload the page.'))
  useEffect(() => { void load() }, [id])

  async function add(files: File[], slot?: string) {
    setBusy(true); setError(null); setDone(''); setMessages([])
    try {
      const pdfs = await readPdfs(files, slot)
      const found = matchDrawings(sources, pdfs)
      const right = found.filter((d) => d.state === 'matched')
      for (const d of right) await saveDrawing(id, d.sourceId, d.pdf!.bytes)
      const wrong = found.filter((d) => d.state === 'different')
      const named = new Set(wrong.map((d) => d.fileName))
      setMessages([...wrong.map((d) => `${d.role}: ${d.message}.`), ...strangers(sources, pdfs).filter((p) => slot === undefined && !named.has(p.name)).map((p) => `${p.name} does not belong to this project. It was not stored.`)])
      if (right.length) setDone(`${right.map((d) => d.fileName).join(' and ')} attached. The review is unchanged.`)
      await load()
      refreshDrawings()
    } catch { setError('The browser could not store this file. Free some space and try again.') } finally { setBusy(false) }
  }

  const missing = stored ? sources.filter((s) => stored[s.id] !== 'attached').length : 0
  return (
    <main className="drawings-page">
      <header className="bar-head">
        <h1>Drawings of this project</h1>
        <p>{!stored ? 'Looking for the stored files…' : missing ? `${plural(missing, 'drawing')} missing.` : 'All drawings are here.'} Files stay in this browser and are not uploaded. Adding one changes no value, answer or approval.</p>
      </header>
      <Problem>{error}</Problem>
      {messages.length > 0 && <div className="problem" role="alert"><ul>{messages.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      <p role="status">{done}</p>
      <ul className="projects">
        {sources.map((s, i) => {
          const now = stored?.[s.id]
          return (
            <li key={s.id}>
              <div><strong>{roleOf(s, i)}</strong> {s.fileName}<small>{now ? TEXT[now] : 'Looking…'}. {plural(s.sheets.length, 'sheet')} used.</small></div>
              <div className="actions"><FileButton id={`pdf-${i}`} text={now === 'attached' ? 'Replace…' : 'Choose this PDF'} accept="application/pdf,.pdf" disabled={busy} onFiles={(f) => void add(f, s.id)} /></div>
            </li>
          )
        })}
      </ul>
      <FileButton id="pdf-all" text="Choose several PDFs together" accept="application/pdf,.pdf" multiple disabled={busy} onFiles={(f) => void add(f)} />
    </main>
  )
}
