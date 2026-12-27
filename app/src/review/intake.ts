// The files a person hands over: a private review file (HTML or JSON) and the drawings, in any order and one by one or together.
// A review file is only ever read as text. It is never shown, put into the page, loaded in a frame or run. Adapted from the kit of P011H2.
import { validateProject, type Project } from '../model/project.ts'
import { fingerprint } from '../storage.ts'
import { addPdfs, matchDrawings, strangers, type DrawingState, type Pdf } from './drawings.ts'

const MARKER = '<script id="barline-snapshot-v1" type="application/octet-stream">'
const MAX_FILE = 80 * 1024 * 1024
const MAX_SNAPSHOT = 64 * 1024 * 1024

function decode(text: string): unknown {
  if (!text || text.length > MAX_SNAPSHOT) throw new Error('the prepared estimate inside it has an impossible size')
  const bytes = Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0))
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
/** The estimate that a private review file carries inside itself. Nothing in the public site. */
export function embeddedSnapshot(): unknown | null {
  const node = typeof document === 'undefined' ? null : document.getElementById('barline-snapshot-v1')
  return node ? decode(node.textContent ?? '') : null
}
/** Reads only the inert data section of a chosen file. */
export async function readReviewFile(file: File): Promise<unknown> {
  if (!file.size) throw new Error('it is empty')
  if (file.size > MAX_FILE) throw new Error('it is larger than a review file can be')
  const text = await file.text()
  if (/\.json$/i.test(file.name)) return JSON.parse(text.replace(/^\uFEFF/, ''))
  const at = text.indexOf(MARKER), start = at + MARKER.length, end = text.indexOf('</script>', start)
  if (at < 0) throw new Error('it holds no prepared estimate')
  if (end <= start || text.indexOf(MARKER, start) >= 0) throw new Error('its prepared estimate is damaged')
  return decode(text.slice(start, end))
}

export type Review = { project: Project; /** Names this exact estimate. Another version of the values gets another one. */ id: string; /** The name an earlier version of the app gave it. */ oldId: string; release: string | null; fileName: string | null }
export class Refused extends Error {
  problems: string[]
  constructor(message: string, problems: string[] = []) { super(message); this.problems = problems }
}
const short = async (value: unknown) => `file-${(await fingerprint(new TextEncoder().encode(JSON.stringify(value)).buffer)).slice(0, 16)}`
/** The same checks for a file, an embedded estimate and an old project file. Refuses with reasons. */
export async function checkReview(raw: unknown, fileName: string | null): Promise<Review> {
  const pack = raw as { kind?: unknown; version?: unknown; release?: unknown; project?: unknown } | null
  const wrapped = typeof raw === 'object' && raw !== null && pack!.kind === 'barline-review'
  if (wrapped && pack!.version !== 1) throw new Refused('This review file was made for another version of Barline.')
  const project = (wrapped ? pack!.project : raw) as Project
  const problems = validateProject(project)
  if (problems.length) throw new Refused('This file cannot be opened.', problems)
  return { project, id: await short(project), oldId: await short([project.name, project.sources.map((s) => s.sha256)]), release: wrapped && typeof pack!.release === 'string' ? pack!.release.slice(0, 40) : null, fileName }
}

export type Intake = { review: Review | null; pdfs: Pdf[]; /** What could not be used, and what to do about it. */ messages: string[]; problems: string[] }
export const EMPTY: Intake = { review: null, pdfs: [], messages: [], problems: [] }

/** Adds chosen files to what is here already. Whatever was right before stays, also when a new file is wrong. */
export async function takeFiles(before: Intake, files: File[]): Promise<Intake> {
  const messages: string[] = []
  let problems: string[] = []
  let review = before.review
  const packs = files.filter((f) => /\.(html?|json)$/i.test(f.name)), pdfs = files.filter((f) => /\.pdf$/i.test(f.name))
  const other = files.filter((f) => !packs.includes(f) && !pdfs.includes(f))
  if (other.length) messages.push(`${other.map((f) => f.name).join(', ')}: only a review file and PDF drawings can be opened.`)
  if (packs.length > 1) messages.push('Choose one review file at a time. None of them was used.')
  else if (packs.length) {
    try { review = await checkReview(await readReviewFile(packs[0]), packs[0].name) } catch (e) {
      problems = e instanceof Refused ? e.problems : []
      messages.push(e instanceof Refused ? `${packs[0].name}: ${e.message}` : `${packs[0].name} is not a readable review file: ${e instanceof SyntaxError || e instanceof TypeError || (e as Error).name === 'InvalidCharacterError' ? 'its contents are damaged' : (e as Error).message}.`)
    }
  }
  const read: Pdf[] = []
  for (const f of pdfs) {
    if (!f.size) { messages.push(`${f.name} is empty.`); continue }
    const bytes = await f.arrayBuffer(), sha = await fingerprint(bytes)
    if (read.some((p) => p.sha === sha) || before.pdfs.some((p) => p.sha === sha)) messages.push(`${f.name} was chosen already.`)
    else read.push({ name: f.name, sha, bytes })
  }
  const sources = review?.project.sources ?? []
  let kept = addPdfs(before.pdfs, read, sources)
  if (review) {
    // Files that belong to no drawing of this estimate are named and let go. They are never paired with it.
    const wrong = strangers(sources, kept)
    for (const p of wrong) messages.push(sources.some((x) => x.fileName === p.name) ? `${p.name} has the right name, but its contents differ from the drawing the values were read from. Choose the original PDF.` : `${p.name} is not a drawing of this project.`)
    kept = kept.filter((p) => !wrong.includes(p))
  }
  return { review, pdfs: kept, messages, problems }
}
export const drawingsOf = (i: Intake, stored?: ReadonlySet<string>): DrawingState[] => (i.review ? matchDrawings(i.review.project.sources, i.pdfs, stored) : [])
export const complete = (i: Intake, stored?: ReadonlySet<string>) => !!i.review && drawingsOf(i, stored).every((d) => d.state === 'matched' || d.state === 'attached')
