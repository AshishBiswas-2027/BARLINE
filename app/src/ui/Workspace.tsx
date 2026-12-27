// One question at a time, beside the drawing that answers it.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { Box, Field, Project } from '../model/project.ts'
import { parkQuestion } from '../review/questions.ts'
import { evaluate, confirmMemberList, setAside, setLink, verify, type ReviewState } from '../review/state.ts'
import { groupLabel, label, ownerLabel } from '../review/labels.ts'
import { exceptionsOf, linkTitle, reviewQueue, viewQueue, type Item } from '../review/queue.ts'
import { CONNECTION_NAME, CONNECTION_TEXT, connectionReport } from '../review/connections.ts'
import { acceptUnusual } from '../review/judgement.ts'
import { heavyReadings, narrowed, reviewGroups } from '../review/groups.ts'
import { loadPref, savePref } from '../storage.ts'
import { Calculation, kg, markOf, NameField, plural, PriorityMark, Problem, StateMark, ValueStanding, when, withUnit } from './bits.tsx'
import { purposeOf } from '../review/evidence.ts'
import { formOf, readEntry } from '../review/forms.ts'
import { exactPlaces, markKey as boxKey, stepsOf, targetOf, type About, type Look } from '../review/target.ts'
import { answerKind } from '../review/brief.ts'
import { BriefView, ValueInput } from './Answer.tsx'
import { Correction } from './Correction.tsx'
import type { PageRef, Region } from './Drawing.tsx'
import { DeskProvider, GateLine, useAnswer, useDesk, useViewing, type Desk } from './desk.tsx'
import { EditValue } from './Entry.tsx'
import { CannotTell, STATUS_TEXT, TaskPanel, workOf, type Outcome } from './Task.tsx'
import { ReferencePanel } from './References.tsx'
import { cameFrom, go, href, nextItem, PLACE_NAME, useDraft, useRoute, useSession } from './session.tsx'

const Drawing = lazy(() => import('./Drawing.tsx'))
const Snippet = lazy(() => import('./Snippet.tsx'))

const sheetName = (state: ReviewState, b: Box) => state.project.sources.find((s) => s.id === b.source)?.sheets.find((s) => s.page === b.page)
const pageKey = (p: PageRef) => `page:${p.source}:${p.page}`

const NO_PLACES: Box[] = []
const NO_PAGES: PageRef[] = []
/** Which values an item asks for first. Nothing is chosen for a question that is not about reading a value. */
function firstWork(project: Project, item: Item | undefined, field: Field | undefined, target: string): string[] {
  if (!item) return field ? [field.id] : []
  if (item.kind === 'question' || item.kind === 'recheck') return [item.tasks[0].fieldId]
  if (item.kind === 'check') return [item.tasks.find((t) => t.fieldId === target)?.fieldId ?? item.tasks[0].fieldId]
  if (item.kind !== 'task' || !['values', 'compare'].includes(answerKind(project, item.about!))) return []
  const steps = stepsOf(project, item.about!.fieldIds)
  const step = steps.find((s) => s.fieldIds.includes(target)) ?? steps[0]
  return step ? workOf(project, step) : []
}

export function Workspace({ target }: { target: string }) {
  const { id, state, items, visible, exceptions } = useSession()
  // A field opened from a calculation may sit inside a grouped check.
  const item = items.find((i) => i.id === target) ?? items.find((i) => i.tasks.some((t) => t.fieldId === target) || i.about?.fieldIds.includes(target))
  const field = state.project.fields.find((f) => f.id === target)
  const closed = state.project.questions?.find((q) => q.id === target)
  const all = item?.evidence ?? field?.evidence ?? closed?.evidence ?? NO_PLACES
  const pages = item?.about?.pages ?? closed?.pages ?? NO_PAGES
  /** The values being answered. A new item starts with its own; every choice after that gets a new number. */
  const [work, setWork] = useState(() => ({ target, ids: firstWork(state.project, item, field, target), generation: 0 }))
  const [chosen, setPicked] = useState<string | null>(null)
  const [nudge, setNudge] = useState(0)
  if (work.target !== target) { setWork({ target, ids: firstWork(state.project, item, field, target), generation: work.generation + 1 }); setPicked(null) }
  const about: About = { project: id, revision: state.revision, decision: item?.id ?? field?.id ?? (target || 'none'), question: item?.about?.id ?? item?.id ?? field?.id ?? (target || 'none'), generation: work.generation }
  const ids = work.ids.filter((x) => state.project.fields.some((f) => f.id === x))
  const step = ids.length ? stepsOf(state.project, ids)[0] : undefined
  // One part of a question shows only its own places, so that the note of another member is never the highlighted one.
  const evidence = useMemo(() => {
    if (item?.kind !== 'task' || !step) return all
    const part = [...(step.mark ? [step.mark] : []), ...step.near]
    // A place the reviewer chose is always shown, also when it belongs to no part.
    const extra = chosen === null || part.some((b) => boxKey(b) === chosen) ? undefined : all.find((b) => boxKey(b) === chosen)
    return extra ? [...part, extra] : part
  }, [all, item?.kind, step?.id, state.project, ids.join(), chosen])
  const own = [...new Map(ids.flatMap((x) => exactPlaces(state.project.fields.find((f) => f.id === x)!)).map((b) => [boxKey(b), b])).keys()]
  /** What is highlighted: the reviewer's choice, else the place of the values being answered. */
  const picked = chosen ?? (ids.length ? own[0] ?? null : null)
  const selection = targetOf(state.project, about, ids, picked)
  const [look, setLook] = useState<Look | null>(null)
  /** The second drawing, for comparing two places. null: only one drawing. */
  const [second, setSecond] = useState<{ picked: string | null } | null>(null)
  const [lower, setLower] = useState(false)
  const [width, setWidth] = useState(58)
  useEffect(() => { void loadPref<number>('split').then((w) => w && setWidth(w)).catch(() => {}) }, [])
  useEffect(() => { setSecond(null); setLower(false) }, [target])

  const mark = useCallback((chosen: string | null): Region[] => evidence.map((box, i) => ({ box, active: chosen === boxKey(box), purpose: purposeOf(state.project, box), ...(evidence.length > 1 && box.role === 'value' && !item?.links.length && item?.kind !== 'task' ? { label: String(i + 1) } : {}) })), [evidence, item?.links.length, state.project])
  const regions = useMemo(() => mark(picked), [mark, picked])
  // A part without a place of its own opens the sheet of the rest of the question, without a highlight: nothing there may look like its answer.
  const sheets = useMemo(() => (evidence.length || pages.length ? pages : [...new Map(all.map((b) => [`${b.source}|${b.page}`, { source: b.source, page: b.page, note: 'Other parts of this question are on this sheet' }])).values()]), [evidence, pages, all])
  const lowerRegions = useMemo(() => mark(second?.picked ?? null), [mark, second?.picked])
  const refFor = (chosen: string | null) => pages.find((p) => pageKey(p) === chosen)
  const compare = () => {
    if (second) { setSecond(null); setLower(false); return }
    // Start with the next place, so that two different ones stand together.
    const keys = [...evidence.map(boxKey), ...pages.map(pageKey)]
    const now = picked ?? keys[0]
    setSecond({ picked: keys[(keys.indexOf(now) + 1) % keys.length] ?? null })
    if (!picked && keys[0]) setPicked(keys[0])
    setLower(true)
  }
  const swap = () => { if (!second) return; setPicked(second.picked); setSecond({ picked }) }
  // A question about a list or about connections needs all marks in view; any other question starts at the mark that answers it.
  const together = item?.kind === 'members' || !!item?.links.length
  const [from] = useState(cameFrom)
  const openWork = useCallback((next: string[]) => { setWork((w) => ({ ...w, ids: next, generation: w.generation + 1 })); setPicked(null) }, [])
  /** Another marked place. If it belongs to other values of this question, those are answered now; anything else is only looked at. */
  const pick = (k: string | null) => {
    if (second && lower) return setSecond({ picked: k })
    if (k !== null && !own.includes(k) && (item?.kind === 'task' || item?.kind === 'check')) {
      const other = stepsOf(state.project, item.about?.fieldIds ?? item.tasks.map((t) => t.fieldId)).find((s) => s.mark && boxKey(s.mark) === k)
      if (other && (item.kind === 'check' || ['values', 'compare'].includes(answerKind(state.project, item.about!)))) return openWork(workOf(state.project, other))
    }
    setPicked(k)
  }
  const back = () => { setPicked(null); setSecond(null); setLower(false); setNudge((n) => n + 1) }
  const desk: Desk = { project: state.project, about, work: ids, open: openWork, selection, look, comparing: !!second, places: [...new Set([...all.map(boxKey), ...own])], back }
  /** On a phone one of the two is in front. */
  const [side, setSide] = useState<'question' | 'drawing'>('question')
  const shownPick = second && lower ? second.picked : picked
  const list = [visible, exceptions].find((l) => l.some((i) => i.id === item?.id)) ?? items
  const position = item ? list.findIndex((i) => i.id === item.id) : -1
  /** Questions that wait for the same thing stand in one decision of the queue. */
  const decision = item ? reviewGroups(state.project, items).find((g) => g.items.includes(item)) : undefined

  const split = useRef<HTMLDivElement>(null)
  const resize = (w: number) => { const v = Math.min(72, Math.max(35, w)); setWidth(v); void savePref('split', v).catch(() => {}) }

  return (
    <DeskProvider value={desk}>
    <div className={`workspace show-${side}`} ref={split} style={{ ['--split' as string]: `${width}%` }}>
      <Suspense fallback={<section className="drawing"><p className="overlay">Loading the drawing viewer…</p></section>}>
        <div className={second ? 'drawings two' : 'drawings'}>
          <Drawing projectId={id} sources={state.project.sources} regions={regions} pages={sheets} openPage={refFor(picked)} focusKey={`${target}|${picked}|${work.generation}|${nudge}`} onCompare={compare} comparing={!!second} together={together} about={about} onLook={setLook} />
          {second && <Drawing projectId={id} sources={state.project.sources} regions={lowerRegions} pages={pages} openPage={refFor(second.picked)} focusKey={`${target}|${second.picked}|2`} name="Second drawing" together={together} />}
        </div>
      </Suspense>
      <div className="side-switch" role="group" aria-label="Show"><button type="button" aria-pressed={side === 'question'} onClick={() => setSide('question')}>Question</button><button type="button" aria-pressed={side === 'drawing'} onClick={() => setSide('drawing')}>Drawing</button></div>
      <div
        className="divider" role="separator" aria-orientation="vertical" aria-label="Drawing width" aria-valuenow={Math.round(width)} aria-valuemin={35} aria-valuemax={72} tabIndex={0} title="Drag, or use the arrow keys. Double click or Home sets it back"
        onKeyDown={(e: KeyboardEvent) => { if (e.key === 'ArrowLeft') resize(width - 3); if (e.key === 'ArrowRight') resize(width + 3); if (e.key === 'Home') resize(58) }}
        onDoubleClick={() => resize(58)}
        onPointerDown={(e: PointerEvent) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e: PointerEvent) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { const r = split.current!.getBoundingClientRect(); resize(((e.clientX - r.left) / r.width) * 100) } }}
      />
      <section className="panel" aria-label="Question">
        <nav className="steps-nav" aria-label="Review items">
          {from && from.screen !== 'review' && from.screen in PLACE_NAME ? <a href={href(from.screen, from.arg)}>Back to {PLACE_NAME[from.screen]}</a> : <a href={href('review')}>Risk queue</a>}
          {position >= 0 && <span>Question {position + 1} of {list.length}</span>}
          <span className="gap" />
          {position >= 0 && (
            <>
              {position ? <a className="button" href={href('evidence', list[position - 1].id)}>Previous</a> : <button type="button" disabled>Previous</button>}
              {position < list.length - 1 ? <a className="button" href={href('evidence', list[position + 1].id)}>Next</a> : <button type="button" disabled>Next</button>}
            </>
          )}
        </nav>
        {decision && decision.items.length > 1 && decision.section !== 'routine' && (
          <label className="decision">{decision.title}, question {decision.items.indexOf(item!) + 1} of {decision.items.length} <select value={item!.id} onChange={(e) => go('evidence', e.target.value)}>{decision.items.map((i, n) => <option key={i.id} value={i.id}>{n + 1}. {i.title}{i.status === 'open' ? '' : ' (set aside)'}</option>)}</select></label>
        )}
        {second && (
          <div className="tabs slot" role="group" aria-label="Show the chosen place in">
            <button type="button" aria-pressed={!lower} onClick={() => setLower(false)}>Upper drawing</button>
            <button type="button" aria-pressed={lower} onClick={() => setLower(true)}>Lower drawing</button>
            <button type="button" onClick={swap}>Swap the two</button>
            {evidence.length + pages.length < 2 && <p className="hint">No second place is recorded for this item. Choose any sheet above the lower drawing.</p>}
          </div>
        )}
        {item ? <ItemPanel key={item.id} item={item} list={list} target={target} picked={shownPick} pick={pick} />
          : field ? <FieldPanel key={field.id} field={field} picked={shownPick} pick={pick} />
          : <Settled id={closed?.id} asked={!!target} />}
      </section>
    </div>
    </DeskProvider>
  )
}

function Heading({ children }: { children: string }) {
  const ref = useRef<HTMLHeadingElement>(null)
  // Moving to another item moves the reader there too.
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return <h1 ref={ref} tabIndex={-1}>{children}</h1>
}

function Settled({ id, asked }: { id?: string; asked: boolean }) {
  const { state, exceptions, act } = useSession()
  const [error, setError] = useState<string | null>(null)
  const q = state.project.questions?.find((x) => x.id === id)
  const next = exceptions[0]
  return (
    <div className="body">
      <Heading>{asked ? 'This item is settled' : 'Choose a question'}</Heading>
      {q?.resolution ? (
        <>
          <p><strong>{q.title}</strong>: {STATUS_TEXT[q.status].toLowerCase()} by {q.resolution.by}, {q.resolution.role === 'engineer' ? 'structural engineer' : 'estimator'}, {when(q.resolution.at)}. {q.resolution.note}</p>
          <NameField />
          <Problem>{error}</Problem>
          <div className="actions"><button type="button" onClick={() => void act((s, who) => parkQuestion(s, q.id, 'NEEDS_REVIEW', { ...who, reason: 'Opened again' }), 'The question is open again.').then(setError)}>Open it again</button></div>
        </>
      ) : <p>{!asked ? 'Each question opens beside the drawing that answers it. Any sheet can be looked at on the left.' : next ? 'It no longer needs an answer.' : 'No exception is left.'}</p>}
      <a className="button primary" href={next ? href('evidence', next.id) : href('quantities')}>{next ? 'Open the next question' : 'Review the quantities'}</a>
    </div>
  )
}

function EvidenceList({ boxes, gap, picked, pick }: { boxes: Box[]; gap?: string; picked: string | null; pick: (k: string | null) => void }) {
  const { id, state } = useSession()
  // Readings that may conflict are shown together, even from different sheets.
  // Only a few are drawn as pictures; a long list stays a list of places.
  const compare = boxes.length > 1 && boxes.length <= 4
  if (!boxes.length) return <p className="quiet">No place on the drawing is marked for this value{gap ? `: ${gap}` : ''}. Use the sheet list above the drawing to look for it.</p>
  return (
    <ul className="evidence" aria-label="Where it is on the drawing">
      {boxes.map((b, i) => {
        const s = sheetName(state, b)
        const key = boxKey(b)
        return (
          <li key={key}>
            <button type="button" className={compare ? 'chip crop' : 'chip'} aria-pressed={picked === key} onClick={() => pick(picked === key ? null : key)}>
              {compare && <Suspense fallback={<span className="snippet none" />}><Snippet projectId={id} source={state.project.sources.find((x) => x.id === b.source)!} box={b} /></Suspense>}
              {boxes.length > 1 && b.role === 'value' && <b>{i + 1}</b>}
              {purposeOf(state.project, b)}, sheet {s?.sheet || `page ${b.page}`}{s?.revision ? ` ${s.revision}` : ''}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** Saves, then opens the next open item in the list the estimator is working through. */
function useAdvance(item: Item, list: Item[]) {
  const { state, act, view } = useSession()
  return useCallback(async (change: Parameters<typeof act>[0], done: string) => {
    let after: ReviewState = state
    const error = await act((s, who) => (after = change(s, who)), done)
    if (error) return error
    const all = reviewQueue(after)
    // The rest of this list first, then any other exception. Routine readings never open by themselves.
    const shown = narrowed(reviewGroups(after.project, all), viewQueue(after.project, all, view)).flatMap((g) => g.items)
    const next = nextItem(list, item.id, shown) ?? exceptionsOf(after.project, all).find((i) => i.id !== item.id)
    if (next) go('evidence', next.id)
    else go('quantities')
    return null
  }, [state, act, view, item.id, list])
}

function PageList({ pages, picked, pick }: { pages: PageRef[]; picked: string | null; pick: (k: string | null) => void }) {
  const { state } = useSession()
  if (!pages.length) return null
  return (
    <ul className="evidence" aria-label="Sheets without an exact place">
      {pages.map((p) => { const k = pageKey(p); const s = state.project.sources.find((x) => x.id === p.source)?.sheets.find((x) => x.page === p.page); return (
        <li key={k}><button type="button" className="chip page" aria-pressed={picked === k} onClick={() => pick(picked === k ? null : k)}>Sheet {s?.sheet || `page ${p.page}`}: {p.note}</button></li>
      ) })}
    </ul>
  )
}

type PanelProps = { item: Item; list: Item[]; target: string; picked: string | null; pick: (k: string | null) => void }

function Task({ item, list }: PanelProps) {
  const advance = useAdvance(item, list)
  return <TaskPanel q={item.about!} item={item} advance={advance} />
}

function ItemPanel(props: PanelProps) {
  const { item, picked, pick } = props
  const body = {
    task: <Task {...props} />, question: <Question {...props} />, recheck: <Recheck {...props} />, check: <Checklist {...props} />,
    link: <LinkQuestion {...props} />, 'link-check': <LinkChecklist {...props} />, members: <MemberList {...props} />, finding: <Finding item={item} />, anomaly: <Anomaly item={item} list={props.list} />,
  }[item.kind]
  return (
    <div className="body">
      <p className="marks"><PriorityMark value={item.priority} />{item.about && <><span className={`tag status ${item.about.status.toLowerCase()}`}>{STATUS_TEXT[item.about.status]}</span><span className="quiet">{item.about.nature.replace(/^./, (c) => c.toUpperCase())}</span></>}</p>
      <Heading>{item.question}</Heading>
      {/* The answer comes first. The drawing beside it already shows its place; everything else is background. */}
      {body}
      {(item.kind === 'question' || item.kind === 'recheck') && item.evidence.length > 1 && <Places n={item.evidence.length}><EvidenceList boxes={item.evidence} picked={picked} pick={pick} /></Places>}
      {item.about && item.evidence.length + item.about.pages.length > 0 && <Places n={item.evidence.length + item.about.pages.length}>{item.evidence.length > 0 && <EvidenceList boxes={item.evidence} picked={picked} pick={pick} />}<PageList pages={item.about.pages} picked={picked} pick={pick} /></Places>}
      <BriefView item={item} />
      <Affected item={item} />
      <Working fieldId={item.tasks[0]?.fieldId} memberIds={item.memberIds} />
      {item.kind !== 'members' && item.kind !== 'finding' && <Help fieldIds={[...item.tasks.map((t) => t.fieldId), ...(item.about?.fieldIds ?? [])]} groupIds={item.about?.groupIds} memberIds={item.memberIds} />}
      <Keys />
    </div>
  )
}

/** Marked places of the whole item. A few stand open, because they are compared with each other. */
function Places({ n, children }: { n: number; children: ReactNode }) {
  return <details className="places" open={n <= 4}><summary>Marked places on the drawings ({n})</summary>{children}</details>
}

/** The engineering references behind the bars that use these values. */
function Help({ fieldIds, groupIds = [], memberIds }: { fieldIds: string[]; groupIds?: string[]; memberIds: string[] }) {
  const { state: { project } } = useSession()
  const fields = new Set(fieldIds), groups = new Set(groupIds), members = new Set(memberIds)
  const used = evaluate(project).estimate.members.filter((m) => members.has(m.memberId)).flatMap((m) => m.groups).filter((g) => groups.has(g.groupId) || g.inputs.some((i) => fields.has(i.fieldId)) || g.unresolved.some((u) => u.fieldId !== null && fields.has(u.fieldId)))
  const kinds = new Set(project.members.filter((m) => members.has(m.id)).map((m) => m.kind))
  const topics = [...new Set(project.fields.filter((f) => fields.has(f.id)).map((f) => f.name))]
  return <ReferencePanel ruleIds={[...new Set(used.flatMap((g) => g.ruleIds))]} topics={topics} memberKind={kinds.size === 1 ? [...kinds][0] : undefined} />
}

function Keys() {
  return (
    <details className="keys">
      <summary>Keyboard, when the drawing is focused</summary>
      <dl>{[['Arrow keys', 'move the drawing'], ['+ and −', 'zoom'], ['E', 'the marked place'], ['A', 'all marks'], ['0', 'whole sheet'], ['H', 'hide or show marks'], ['F', 'full screen, Escape leaves it']].map(([k, t]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t}</dd></div>)}</dl>
    </details>
  )
}

function Affected({ item }: { item: Item }) {
  if (item.kind === 'members' || item.kind === 'finding') return null
  return (
    <p className="affected">
      Affects {item.memberIds.length > 12 ? `${item.memberIds.slice(0, 10).join(', ')} and ${item.memberIds.length - 10} more` : item.memberIds.join(', ') || 'no single member'}{item.steelCoveredKg > 0 ? `: ${kg(item.steelCoveredKg)} kg of steel now` : ''}.
      {item.exceptions.length > 0 && ` ${item.exceptions.join(', ')} ${item.exceptions.length === 1 ? 'has its' : 'have their'} own value and will not change.`}
      {item.differenceKg !== null && !item.about && ` The readings differ by ${kg(item.differenceKg)} kg.`}
    </p>
  )
}

function Working({ fieldId, memberIds }: { fieldId?: string; memberIds: string[] }) {
  const { state } = useSession()
  const [member, setMember] = useState(memberIds[0] ?? '')
  const result = evaluate(state.project).estimate.members.find((m) => m.memberId === member)
  if (!fieldId || !result) return null
  const groups = result.groups.filter((g) => g.inputs.some((i) => i.fieldId === fieldId) || g.unresolved.some((u) => u.fieldId === fieldId))
  if (!groups.length) return null
  return (
    <details>
      <summary>How the steel is calculated</summary>
      {memberIds.length > 1 && (
        <label className="inline">Member <select value={member} onChange={(e) => setMember(e.target.value)}>{memberIds.map((m) => <option key={m}>{m}</option>)}</select></label>
      )}
      {groups.map((g) => (
        <section key={g.groupId}>
          <h3>{g.role.replace(/^./, (c) => c.toUpperCase())}<span className="num">{g.kg === null ? 'Unknown' : `${kg(g.kg)} kg${g.estimated.length ? ', estimated' : ''}`}</span></h3>
          <Calculation result={g} activeField={fieldId} />
        </section>
      ))}
    </details>
  )
}

const LATER: Outcome[] = [
  { value: 'info-requested', text: 'Ask for information', label: 'What is needed, and from whom?', error: 'Say what you need, and from whom.' },
  { value: 'deferred', text: 'Set it aside for later', label: 'Why is it set aside?', error: 'Say why it is set aside, so it can be picked up later.' },
]

function Question({ item, list }: PanelProps) {
  const { state } = useSession()
  const advance = useAdvance(item, list)
  const task = item.tasks[0]
  const field = state.project.fields.find((f) => f.id === task.fieldId)!
  const [text, setText] = useDraft(`${item.id}:answer`)
  const [shown, setShown] = useState(!task.hideCandidates)
  const [step, setStep] = useState<'ask' | 'match' | 'correct'>('ask')
  const [error, setError] = useState<string | null>(null)
  const [later, setLater] = useState(false)
  const [note, setNote] = useDraft(`${item.id}:note`)
  const gate = useAnswer([field.id])

  const answer = (value: string) => {
    const read = readEntry(state.project, field, value)
    if (read === null) return setError(`${formOf(state.project, field).error}.`)
    const away = gate.preview()
    if (away) return setError(away)
    setError(null)
    setText(value)
    setStep(read === field.value ? 'match' : 'correct')
  }
  if (step === 'correct') return <Correction field={field} value={text} asked={[field.id]} back={() => setStep('ask')} />
  if (later) return <CannotTell outcomes={LATER} note={note} setNote={setNote} close={() => setLater(false)} submit={(kind, reason) => advance((s, who) => setAside(s, field.id, kind as 'deferred' | 'info-requested', { ...who, reason }), kind === 'deferred' ? 'Set aside. It still blocks approval.' : 'Recorded as waiting for information. It still blocks approval.')} />
  if (step === 'match') {
    const save = async (e: FormEvent) => {
      e.preventDefault()
      const mixed = gate.commit('drawing', gate.selection)
      if (mixed) return setError(mixed)
      setError(await advance((s, who) => verify(s, { fieldIds: [field.id] }, { ...who, basis: 'drawing', note: 'Read independently from the drawing; same value' }), `${withUnit(field.value, field.unit)} saved as checked.`))
    }
    return (
      <form key="match" onSubmit={save} className="answer">
        <p className="result">Your reading, <strong>{withUnit(field.value, field.unit)}</strong>, is the value the calculation already uses.</p>
        <GateLine fieldIds={[field.id]} />
        <NameField />
        <Problem>{error}</Problem>
        <div className="actions main"><button className="primary" autoFocus>Save as checked</button><button type="button" onClick={() => setStep('ask')}>Change my answer</button></div>
      </form>
    )
  }
  const readings = field.readings.filter((r) => r.method !== 'human')
  return (
    <>
      <form key="ask" className="answer" onSubmit={(e) => { e.preventDefault(); answer(text) }}>
        <GateLine fieldIds={[field.id]} />
        <label htmlFor="answer">{label(field.name)}, as you read it</label>
        <ValueInput id="answer" field={field} value={text} onChange={(t) => { setText(t); setError(null) }} invalid={!!error} />
        <Problem>{error}</Problem>
        <div className="actions main"><button className="primary">Preview change</button><button type="button" onClick={() => setLater(true)}>Cannot tell from drawing</button></div>
      </form>
      {shown ? (
        <div className="readings">
          <h2>What the software read</h2>
          <ul className="plain">
            {readings.map((r, i) => (
              <li key={i}>
                <mark>{r.raw || 'nothing'}</mark>
                <span>{r.value === null ? 'gives no value' : `gives ${withUnit(r.value, field.unit)}`}{r.value !== null && r.value === field.value ? ', used now' : ''}</span>
                {r.value !== null && <button type="button" onClick={() => answer(String(r.value))}>Use {String(r.value)}</button>}
              </li>
            ))}
            {!readings.length && <li>Nothing could be read here.</li>}
          </ul>
          {field.failedChecks.map((c) => <p key={c} className="quiet">{c}.</p>)}
        </div>
      ) : (
        <p className="reveal"><button type="button" onClick={() => setShown(true)}>Show what the software read</button> Hidden so that your reading stays independent.</p>
      )}
    </>
  )
}

function Recheck({ item, list }: PanelProps) {
  const { state } = useSession()
  const advance = useAdvance(item, list)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const field = state.project.fields.find((f) => f.id === item.tasks[0].fieldId)!
  const last = state.revisions.findLast((r) => r.action === 'correct' && r.changes.some((c) => c.after?.id === field.id))
  const assumed = field.issue === 'assumption'
  const gate = useAnswer([field.id])
  if (editing) return <EditValue fields={[field]} close={() => setEditing(false)} />
  const save = async (e: FormEvent) => {
    e.preventDefault()
    // A value without an exact place can still be compared on the sheet; the note then says so.
    const mixed = assumed || !gate.exact ? null : gate.commit('drawing', gate.selection)
    if (mixed) return setError(mixed)
    setError(await advance((s, who) => verify(s, { fieldIds: [field.id] }, { ...who, basis: assumed ? 'assumption' : 'drawing', note: assumed ? (last?.assumption ?? 'Assumption accepted') : 'Compared with the drawing after the correction' }), `${label(field.name)} ${withUnit(field.value, field.unit)} saved as checked.`))
  }
  return (
    <form className="answer" onSubmit={save}>
      <p className="result"><strong>{withUnit(field.value, field.unit)}</strong>{last && <> entered by {last.by}: {last.reason}</>}</p>
      {!assumed && <GateLine fieldIds={[field.id]} />}
      {assumed && <p>This value is an assumption, not a drawing reading: {last?.assumption}</p>}
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions main"><button className="primary">{assumed ? 'Accept the assumption' : 'It matches the drawing'}</button><button type="button" onClick={() => setEditing(true)}>Change it</button></div>
    </form>
  )
}

function Checklist({ item, list, picked, pick }: PanelProps) {
  const { state, saving } = useSession()
  const advance = useAdvance(item, list)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fields = item.tasks.map((t) => state.project.fields.find((f) => f.id === t.fieldId)!)
  const heavy = heavyReadings(state.project)
  const numberOf = new Map(item.evidence.map((b, i) => [boxKey(b), i + 1]))
  const desk = useDesk()
  const viewing = useViewing()
  const edited = fields.find((f) => f.id === editing)
  if (edited) return <EditValue key={desk.about.generation} fields={[edited]} close={() => setEditing(null)} />
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (viewing.reason) return setError(viewing.reason)
    setError(await advance((s, who) => verify(s, { fieldIds: fields.map((f) => f.id) }, { ...who, basis: 'drawing', note: '' }), `${plural(fields.length, 'value')} saved as checked.`))
  }
  return (
    <form onSubmit={save}>
      <table className="checklist">
        <caption>{item.title}</caption>
        <thead><tr><th scope="col">Value</th><th scope="col">On the drawing</th><th scope="col" className="num">Used as</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
        <tbody>
          {fields.map((f) => {
            const box = f.evidence[0]
            const key = box && boxKey(box)
            return (
              <tr key={f.id} className={desk.work.includes(f.id) ? 'active' : undefined}>
                <th scope="row">{label(f.name)}{heavy.has(f.id) && <strong className="heavy">Decides much steel</strong>}<ValueStanding fieldId={f.id} /></th>
                <td>{box ? <button type="button" className="chip" aria-pressed={picked === key} onClick={() => (f.evidence[0].role === 'value' ? desk.open([f.id]) : pick(key!))}>{item.evidence.length > 1 && <b>{numberOf.get(key)}</b>}<mark>{f.readings[0]?.raw}</mark></button> : 'Not marked'}</td>
                <td className="num">{withUnit(f.value, f.unit)}</td>
                <td><button type="button" className="link" aria-label={`Correct ${label(f.name).toLowerCase()}`} onClick={() => { desk.open([f.id]); setEditing(f.id) }}>Correct</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions main"><button className="primary" disabled={saving}>{fields.length === 1 ? 'It matches the drawing' : `All ${fields.length} match the drawing`}</button></div>
    </form>
  )
}

function LinkQuestion({ item, list }: PanelProps) {
  const { state, act } = useSession()
  const link = item.links[0]
  const [to, setTo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const kinds = link.kind === 'continues-into' ? ['beam'] : link.kind === 'supports' ? ['column'] : ['column', 'beam']
  const choices = state.project.members.filter((m) => m.id !== link.from && kinds.includes(m.kind))
  const position = list.findIndex((i) => i.id === item.id)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!to) return setError('Choose the member shown on the plan.')
    const problem = await act((s, who) => setLink(s, link.id, to, { ...who, reason: 'Read from the plan' }), `${link.from} now rests on ${to}. Check it with the other connections.`)
    setError(problem)
    if (!problem) go('evidence', `links:${link.from}`)
  }
  return (
    <form className="answer" onSubmit={save}>
      <label htmlFor="link-to">Member on the plan</label>
      <div className="entry">
        <select id="link-to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{choices.map((m) => <option key={m.id} value={m.id}>{m.id}, {m.kind} at {m.place}</option>)}</select>
        <button className="primary">Save connection</button>
      </div>
      <NameField />
      <Problem>{error}</Problem>
      {list[position + 1] && <p className="hint">Not sure? Leave it open and go to the next item. It will keep blocking approval of {link.from}.</p>}
    </form>
  )
}

/** An unusual quantity: what may cause it, and the values to compare. A person may accept the difference with a reason; that checks no value. */
function Anomaly({ item, list }: { item: Item; list: Item[] }) {
  const { items, saving } = useSession()
  const advance = useAdvance(item, list)
  const [text, setText] = useDraft(`${item.id}:why`)
  const [error, setError] = useState<string | null>(null)
  const id = item.memberIds[0]
  const checks = items.filter((i) => i !== item && i.kind !== 'members' && i.memberIds.includes(id))
  return (
    <>
      <h2>What this project shows about it</h2>
      {item.facts?.length ? <ul className="notes">{item.facts.map((f) => <li key={f}>{f}.</li>)}</ul> : <p>Nothing in the recorded values explains the difference.</p>}
      <p className="quiet">These facts can cause such a difference. They do not show that the values were read correctly, so the flag stays until a person has judged it or checked every value of {id}.</p>
      {checks.length > 0 && <><h2>Compare these with the drawing</h2><ul className="plain">{checks.map((i) => <li key={i.id}><a href={href('evidence', i.id)}>{i.title}</a><small>{i.reason}</small></li>)}</ul></>}
      <form className="answer" onSubmit={(e) => { e.preventDefault(); void advance((s, who) => acceptUnusual(s, id, { ...who, reason: text }), `The difference of ${id} is accepted. No value was changed or checked.`).then(setError) }}>
        <label htmlFor="judge">Is the difference right? Say what you saw on the drawing</label>
        <textarea id="judge" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="hint">This keeps every value and marks none as checked. If the steel of {id} changes later, the question comes back with your reason.</p>
        <NameField />
        <Problem>{error}</Problem>
        <div className="actions"><button className="primary" disabled={saving}>Accept the difference</button><a className="button" href={href('quantities', id)}>Open the calculation of {id}</a></div>
      </form>
    </>
  )
}

function LinkChecklist({ item, list }: PanelProps) {
  const advance = useAdvance(item, list)
  const { state, saving } = useSession()
  const known = new Map(connectionReport(state.project).map((c) => [c.link.id, c.class]))
  const [error, setError] = useState<string | null>(null)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError(await advance((s, who) => verify(s, { linkIds: item.links.map((l) => l.id) }, { ...who, basis: 'drawing', note: 'Compared with the plan' }), `${plural(item.links.length, 'connection')} saved as checked.`))
  }
  return (
    <form onSubmit={save}>
      <ul className="connections">{item.links.map((l) => <li key={l.id}>{linkTitle(l).replace(/^./, (c) => c.toUpperCase())}{known.has(l.id) && <small title={CONNECTION_TEXT[known.get(l.id)!]}>{CONNECTION_NAME[known.get(l.id)!]}</small>}</li>)}</ul>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions"><button className="primary" disabled={saving}>{item.links.length === 1 ? 'It matches the plan' : `All ${item.links.length} match the plan`}</button></div>
    </form>
  )
}

function MemberList({ item, list, picked, pick }: PanelProps) {
  const { state, saving } = useSession()
  const advance = useAdvance(item, list)
  const [error, setError] = useState<string | null>(null)
  const members = state.project.members.filter((m) => m.inScope)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError(await advance((s, who) => confirmMemberList(s, who, 'Counted on the drawing; none missing or repeated'), 'Member list confirmed.'))
  }
  return (
    <form onSubmit={save}>
      <table className="checklist">
        <thead><tr><th scope="col">Member</th><th scope="col">Kind</th><th scope="col">Position</th></tr></thead>
        <tbody>{members.map((m) => {
          const key = m.evidence[0] && boxKey(m.evidence[0])
          return <tr key={m.id}><th scope="row">{key ? <button type="button" className="chip" aria-pressed={picked === key} onClick={() => pick(picked === key ? null : key)}><b>{item.evidence.findIndex((b) => boxKey(b) === key) + 1}</b>{m.id}</button> : m.id}</th><td>{m.kind}</td><td>{m.place}</td></tr>
        })}</tbody>
      </table>
      <p className="hint">If a member is missing or repeated, do not confirm. The list comes from the project file and has to be corrected there.</p>
      <NameField />
      <Problem>{error}</Problem>
      <div className="actions"><button className="primary" disabled={saving}>The list is complete</button></div>
    </form>
  )
}

function Finding({ item }: { item: Item }) {
  return (
    <>
      <p>This blocks approval of {item.memberIds.join(' and ')}. It comes from the project file and has to be corrected there; this app will not remove a member or a bar on its own.</p>
      <div className="actions">{item.memberIds.map((id) => <a key={id} className="button" href={href('quantities', id)}>Open {id}</a>)}</div>
    </>
  )
}

/** A value that is already settled, opened from a calculation or the history. */
function FieldPanel({ field, picked, pick }: { field: Field; picked: string | null; pick: (k: string | null) => void }) {
  const { state } = useSession()
  const [editing, setEditing] = useState(false)
  const users = evaluate(state.project).estimate.members.filter((m) => m.groups.some((g) => g.inputs.some((i) => i.fieldId === field.id))).map((m) => m.memberId)
  const name = field.overrides ? ownerLabel(state.project, field.owner) : groupLabel(state.project, field.owner).replace(/, sizes and spacing$/, '')
  return (
    <div className="body">
      <StateMark value={markOf(field.status)} />
      <Heading>{`${label(field.name)}, ${name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}: ${withUnit(field.value, field.unit)}`}</Heading>
      {field.check && <p className="why">Checked by {field.check.by}, {when(field.check.at)}. {field.check.note}</p>}
      <EvidenceList boxes={field.evidence} gap={field.evidenceGap} picked={picked} pick={pick} />
      {editing ? <EditValue fields={[field]} close={() => setEditing(false)} /> : <div className="actions"><button type="button" className="primary" onClick={() => setEditing(true)}>Correct this value</button></div>}
      <p className="affected">Used by {users.join(', ') || 'no member'}.</p>
      <Working fieldId={field.id} memberIds={users} />
      <Help fieldIds={[field.id]} memberIds={users} />
      <details>
        <summary>All readings</summary>
        <ul className="plain">{field.readings.map((r, i) => <li key={i}><mark>{r.raw}</mark> <span>{r.method === 'human' ? 'entered by a person' : 'read by the software'}</span></li>)}</ul>
      </details>
    </div>
  )
}
