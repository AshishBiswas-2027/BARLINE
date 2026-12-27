// Files saved from the open project. They are made in the browser and go to the download folder; nothing is uploaded.
import { useMemo, useState, type ReactNode } from 'react'
import { reviewSummary } from '../review/groups.ts'
import { evaluate, finalBlockers, type ReviewState } from '../review/state.ts'
import { kg, plural, when } from './bits.tsx'
import { href, useSession } from './session.tsx'

function save(data: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function SaveButton({ text, make, className }: { text: string; make: (state: ReviewState) => Promise<string>; className?: string }) {
  const { state } = useSession()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const run = async () => {
    setBusy(true)
    setMessage('')
    try { setMessage(await make(state)) } catch (e) { setMessage(`The file was not made: ${e instanceof Error ? e.message : 'unknown fault'}. Your saved work is not affected.`) } finally { setBusy(false) }
  }
  return <span className="export"><button type="button" className={className} disabled={busy} onClick={() => void run()}>{busy ? 'Preparing…' : text}</button><small role="status">{message}</small></span>
}

export const ExportBoq = ({ primary }: { primary?: boolean }) => (
  <SaveButton className={primary ? 'primary' : undefined} text="Download Excel" make={async (state) => {
    const { boqFileName, boqWorkbook } = await import('../export/boq.ts')
    const name = boqFileName(state)
    save(await boqWorkbook(state, { at: new Date().toISOString(), appUrl: window.location.href }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name)
    return `${finalBlockers(state).length ? 'Draft saved' : 'Saved'} as ${name}`
  }} />
)

/** Answers and corrections as data, for studying later. */
export const ExportFeedback = () => (
  <SaveButton text="Save answers as a file" make={async (state) => {
    const { feedbackRecords } = await import('../review/feedback.ts')
    const records = feedbackRecords(state)
    if (!records.length) return 'There are no answers or corrections yet'
    const name = `${state.project.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-answers-r${state.revision}.private.json`
    save(JSON.stringify({ project: state.project.name, revision: state.revision, records }, null, 1), 'application/json', name)
    return `Saved as ${name}. It holds project values, so keep it private`
  }} />
)

const SHEETS = [
  ['Summary', 'State, total, kg by category and diameter'], ['Footings, Columns, Beams', 'One line for each member: kg by bar size, state, drawing reference'],
  ['Calculations', 'One line for each bar group: number, length, mass and kg as live formulas'], ['Drawing references', 'Every value with sheet, page and place'],
  ['Assumptions, Missing quantities, Conflicts and review', 'What is assumed, missing or in conflict, and what would settle it'], ['Rules and standards, Verification, Reconciliation, Revision history', 'How it was worked out, checked and changed'],
]

/** The state of the workbook before it is saved: a draft must be known as a draft. */
export function ExportPage() {
  const { state, items, reviewer } = useSession()
  const { estimate } = evaluate(state.project)
  const { total, members } = estimate
  const sum = useMemo(() => reviewSummary(state, items), [state, items])
  const blockers = finalBlockers(state)
  const final = !blockers.length
  const accepted = state.approvals.filter((a) => a.unchecked)
  const incomplete = members.filter((m) => !m.complete)
  const facts: [string, ReactNode, ReactNode?][] = [
    ['Revision', state.revision, state.revision ? `Last change by ${state.revisions.at(-1)!.by}, ${when(state.revisions.at(-1)!.at)}` : 'Nothing has been changed since the project was opened'],
    [total.complete ? 'Total' : 'Provisional subtotal', `${kg(total.knownKg)} kg`, total.complete ? 'Every bar group has a quantity' : 'The missing part is unknown. It is not zero'],
    ['Included estimates', `${kg(total.estimatedKg)} kg`, total.estimatedKg ? 'Already inside the subtotal, and marked Estimated on each line' : 'Nothing rests on an estimate'],
    ['Bar groups without a quantity', sum.missingGroups, incomplete.length ? <>In {plural(incomplete.length, 'member')}. <a href={href('review')}>Open the risk queue</a></> : undefined],
    ['Decisions still open', sum.exceptions + sum.aside, sum.aside ? `${sum.aside} of them set aside` : undefined],
    ['Members approved', `${state.approvals.length} of ${members.length}`, accepted.length ? `${plural(accepted.length, 'approval')} with values accepted without comparing them` : undefined],
    ['Member list', state.memberList ? `Confirmed by ${state.memberList.by}` : 'Not confirmed'],
  ]
  return (
    <main className="export-page">
      <header className="bar-head"><h1>Export</h1><p>The workbook is made from revision {state.revision}, the one on the screen now.</p></header>
      <section className={`verdict ${final ? 'clear' : 'review'}`}>
        <div>
          <h2>{final ? 'Final: every quantity is approved' : `Draft${total.complete ? '' : ', and incomplete'}`}</h2>
          <p>{final ? 'The workbook is marked APPROVED.' : `The workbook is marked DRAFT, NOT APPROVED${total.complete ? '' : ', INCOMPLETE TOTAL'}. You can save it now and again later; each file carries its revision.`}</p>
        </div>
        <ExportBoq primary />
      </section>
      <div className="columns">
        <section aria-labelledby="state-now">
          <h2 id="state-now">What it will say</h2>
          <table className="support"><tbody>{facts.map(([name, value, note]) => <tr key={name}><th scope="row">{name}{note && <small>{note}</small>}</th><td className="num">{value}</td></tr>)}</tbody></table>
          {!final && <details><summary>What stops it being final ({blockers.length})</summary><ul className="notes">{blockers.slice(0, 12).map((b) => <li key={b.memberId + b.reason}>{b.memberId ? <a href={href('quantities', b.memberId)}>{b.memberId}</a> : null}{b.memberId ? ': ' : ''}{b.reason}</li>)}{blockers.length > 12 && <li>and {blockers.length - 12} more. <a href={href('corrections')}>See readiness</a></li>}</ul></details>}
        </section>
        <section aria-labelledby="inside">
          <h2 id="inside">What is inside</h2>
          <dl className="contents">{SHEETS.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
          <p className="quiet">The file is made in this browser and goes to your download folder. Nothing is uploaded. Changes made in Excel do not come back into the review.</p>
          {!state.project.synthetic && <p className="notice">This workbook holds quantities from private drawings. Share it only with people who may see them.</p>}
        </section>
      </div>
      <section aria-labelledby="answers"><h2 id="answers">Answers and corrections</h2><p className="quiet">{state.revision ? `Every answer with its old and new value, reason and name${reviewer.trim() ? '' : ' of the reviewer'}, as a data file.` : 'There are no answers yet. They can be saved as a data file later.'}</p>{state.revision > 0 && <ExportFeedback />}</section>
    </main>
  )
}
