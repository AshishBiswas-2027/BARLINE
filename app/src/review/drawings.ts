// Which PDF belongs to which source of a project. A file is accepted by its contents (SHA-256), never by its name.
import type { Source } from '../model/project.ts'

export type Pdf = { name: string; sha: string; bytes: ArrayBuffer; /** The slot it was chosen for. Missing: chosen together with others. */ slot?: string }
export type DrawingState = { sourceId: string; fileName: string; role: string; state: 'matched' | 'attached' | 'different' | 'missing'; message: string; pdf?: Pdf }

/** "Structural drawing" and so on, for people. The file name decides only this label. */
export function roleOf(s: Pick<Source, 'fileName'>, index: number): string {
  const n = s.fileName.toLowerCase()
  return /struct|\bstr\b|reinf|rebar/.test(n) ? 'Structural drawing' : /arch/.test(n) ? 'Architectural drawing' : `Drawing ${index + 1}`
}

/** Adds newly chosen files to the ones chosen before. Files that match the project stay; a wrong one is replaced by the next choice for the same place. */
export function addPdfs(before: Pdf[], chosen: Pdf[], sources: Pick<Source, 'sha256'>[]): Pdf[] {
  const wanted = new Set(sources.map((s) => s.sha256))
  const kept = before.filter((p) => !chosen.some((c) => c.sha === p.sha || (!wanted.has(p.sha) && sources.length > 0 && (c.name === p.name || (c.slot !== undefined && c.slot === p.slot)))))
  // A place holds its last choice. An earlier file that matches the project stays, but no longer speaks for that place.
  const taken = new Set(chosen.flatMap((c) => (c.slot === undefined ? [] : [c.slot])))
  return [...kept.map((p) => { if (p.slot === undefined || !taken.has(p.slot)) return p; const { slot: _slot, ...rest } = p; return rest }), ...chosen]
}

/** What is known about every drawing of the project. `stored` holds sources whose right PDF is already in this browser. */
export function matchDrawings(sources: Source[], pdfs: Pdf[], stored: ReadonlySet<string> = new Set()): DrawingState[] {
  return sources.map((s, i) => {
    const base = { sourceId: s.id, fileName: s.fileName, role: roleOf(s, i) }
    const match = pdfs.find((p) => p.sha === s.sha256)
    if (match) return { ...base, state: 'matched', pdf: match, message: `matches the project${match.name === s.fileName ? '' : `, although it is now called ${match.name}`}` }
    if (stored.has(s.id)) return { ...base, state: 'attached', message: 'is attached, and its contents match the project' }
    // The other drawing of this project, chosen for this place, is a mix-up and not another version.
    const wrong = pdfs.find((p) => p.slot === s.id) ?? pdfs.find((p) => p.name === s.fileName)
    if (!wrong) return { ...base, state: 'missing', message: 'not chosen' }
    const other = sources.find((x) => x.sha256 === wrong.sha)
    return { ...base, state: 'different', message: other ? `${wrong.name} is the other drawing of this project (${other.fileName}). Choose ${s.fileName} here` : wrong.name === s.fileName ? 'a file with this name was chosen, but its contents differ. The values were read from another version. Choose the original PDF' : `${wrong.name} was chosen, but its contents differ from ${s.fileName}. Choose the original PDF` }
  })
}
/** Chosen files that belong to no source of this project. */
export const strangers = (sources: Source[], pdfs: Pdf[]) => pdfs.filter((p) => !sources.some((s) => s.sha256 === p.sha))
