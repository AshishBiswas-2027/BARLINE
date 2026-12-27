// The review desk: which values are being answered, which place is highlighted, and whether the two belong together.
import { createContext, use, useState } from 'react'
import type { Box, Project } from '../model/project.ts'
import { answerGate, assumptionGate, commitGate, GATE, shownTarget, targetOf, viewGate, type About, type Look, type Target, type ViewState } from '../review/target.ts'
import { purposeOf } from '../review/evidence.ts'
import { href } from './session.tsx'

export type Desk = {
  project: Project
  about: About
  /** The values being answered. Empty: the question as a whole. */
  work: string[]
  /** Chooses the values to answer. The highlight moves to their place. */
  open: (fieldIds: string[]) => void
  selection: Target
  look: Look | null
  comparing: boolean
  /** Every marked place of the item. */
  places: string[]
  /** Shows the place of the selected values again. */
  back: () => void
}
const DeskContext = createContext<Desk | null>(null)
export const DeskProvider = DeskContext
export const useDesk = () => use(DeskContext)!

/** Ties an open form to the drawing. The form states its own values; it does not copy them from the selection. */
export function useAnswer(fieldIds: string[]) {
  const d = useDesk()
  const [opened] = useState(d.about)
  const form = targetOf(d.project, { ...opened, revision: d.about.revision }, fieldIds, d.selection.mark)
  const rendered = shownTarget(d.project, d.look, d.selection)
  const file = !(d.look && ['missing', 'different', 'failed'].includes(d.look.state))
  const late = d.look?.state === 'drawn' && (d.look.about?.generation !== d.about.generation || d.look.about.revision !== d.about.revision || d.look.about.decision !== d.about.decision)
  const view: ViewState = {
    selection: d.selection, form, rendered, pdfMatches: file,
    mode: !file ? 'unavailable' : !d.look || d.look.state === 'loading' || late ? 'loading' : rendered && rendered.mark === d.selection.mark ? 'target' : d.comparing ? 'comparison' : 'context',
  }
  const exact = form.mark !== ''
  return {
    /** Its exact place is on record. */
    exact, file,
    /** Why the answer cannot be previewed or saved as a drawing reading now. */
    reason: exact ? answerGate(view) : 'The exact place of this value is not recorded.',
    /** Without a file, or without an exact place, an answer can still be given as a stated assumption. */
    preview: (): string | null => (!exact || !file ? assumptionGate(d.selection, form, d.selection) : answerGate(view)),
    commit: (basis: 'drawing' | 'assumption', preview: Target | null) => (basis === 'drawing' ? commitGate(view, preview) : assumptionGate(d.selection, form, preview)),
    /** The present selection, to be kept with a preview. */
    selection: d.selection,
  }
}
/** For a decision about the question as a whole. */
export function useViewing(): { reason: string | null; file: boolean } {
  const d = useDesk()
  return { reason: viewGate(d.look, d.about, d.places), file: !(d.look && ['missing', 'different', 'failed'].includes(d.look.state)) }
}

/** One line under the question: what the drawing shows for this answer, or how to get back to it. */
export function GateLine({ fieldIds }: { fieldIds: string[] }) {
  const d = useDesk()
  const { exact, file, reason } = useAnswer(fieldIds)
  const field = d.project.fields.find((f) => f.id === fieldIds[0])
  const box: Box | undefined = field?.evidence.find((b) => JSON.stringify([b.source, b.page, b.rect]) === d.selection.mark)
  const sheet = box && (d.project.sources.find((s) => s.id === box.source)?.sheets.find((s) => s.page === box.page)?.sheet || `page ${box.page}`)
  if (!file) return <p className="gate none" data-gate="file" role="status">{GATE.file} Without it, an answer can only be saved as an assumption. <a href={href('drawings')}>Attach drawings</a></p>
  if (!exact) return <p className="gate none" data-gate="open" role="status">The exact place of this value is not recorded{field?.evidenceGap ? `: ${field.evidenceGap.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}` : ''}. An answer is saved as an assumption until someone finds the place.</p>
  if (!reason) return <p className="gate ready" data-gate="ready" role="status"><i aria-hidden="true" />Highlighted on sheet {sheet}: {purposeOf(d.project, box!)}</p>
  if (reason === GATE.loading) return <p className="gate" data-gate="loading" role="status">{reason}</p>
  return <p className="gate away" data-gate="away" role="status">{reason} <button type="button" onClick={d.back}>Show this value</button></p>
}
