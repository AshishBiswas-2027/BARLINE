// PDF.js, loaded only when a drawing is shown. One document is kept, or two while two drawings are compared.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// The private review file has no server to fetch a worker from: it brings the worker with it, and one port is used for every drawing.
const packed = (globalThis as { barlineWorkerURL?: string }).barlineWorkerURL
if (packed) pdfjs.GlobalWorkerOptions.workerPort = new Worker(packed)
else pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
export type { PDFPageProxy, RenderTask } from 'pdfjs-dist'

type Open = { key: string; task: pdfjs.PDFDocumentLoadingTask }
/** Most recently used last. */
let open: Open[] = []
let viewers = 0
const trim = () => { while (open.length > Math.max(1, Math.min(2, viewers))) void open.shift()!.task.destroy() }
/** A viewer on screen may keep its document. Returns the function that lets it go. */
export function holdDocument(): () => void {
  viewers++
  return () => { viewers--; trim() }
}
export async function openPage(key: string, bytes: () => Promise<ArrayBuffer | undefined>, page: number): Promise<pdfjs.PDFPageProxy | null> {
  let doc = open.find((d) => d.key === key)
  if (!doc) {
    const data = await bytes()
    if (!data) return null
    doc = open.find((d) => d.key === key)
    if (!doc) open = [...open, (doc = { key, task: pdfjs.getDocument({ data: new Uint8Array(data) }) })]
  }
  open = [...open.filter((d) => d !== doc), doc]
  trim()
  const pdf = await doc.task.promise
  if (page > pdf.numPages) throw new Error(`the file has no page ${page}`)
  return pdf.getPage(page)
}
