// The open project: its state, saving, and the preferences that bring the estimator back to the same place.
import { createContext, use, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ReviewError, type ReviewState, type Who } from '../review/state.ts'
import { DEFAULT_VIEW, exceptionsOf, reviewQueue, viewQueue, type Item, type QueueView } from '../review/queue.ts'
import { narrowed, reviewGroups, type Group } from '../review/groups.ts'
import { drawingStates, reviewStore, savePref } from '../storage.ts'

export type Session = {
  id: string
  state: ReviewState
  /** Every open item, recommended order. */
  items: Item[]
  /** Open items that need a person. Routine readings are left out. */
  exceptions: Item[]
  /** What the queue shows, in the order it shows it. */
  groups: Group[]
  visible: Item[]
  /** Drawings that are not in this browser. null: not looked yet. */
  missingDrawings: number | null
  refreshDrawings: () => void
  view: QueueView
  setView: (v: QueueView) => void
  reviewer: string
  setReviewer: (name: string) => void
  saving: boolean
  /** Applies a change and saves it. Returns null, or what went wrong; on failure nothing changes. */
  act: (change: (state: ReviewState, who: Who) => ReviewState, done: string) => Promise<string | null>
  notice: string
  close: () => void
}
const Context = createContext<Session | null>(null)
export const useSession = () => use(Context)!

export function SessionProvider({ id, initial, reviewer, setReviewer, initialView, close, children }: {
  id: string; initial: ReviewState; reviewer: string; setReviewer: (n: string) => void; initialView: QueueView; close: () => void; children: ReactNode
}) {
  const [state, setState] = useState(initial)
  const [view, setViewState] = useState(initialView)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const busy = useRef(false)
  const store = useMemo(() => reviewStore(id), [id])
  const items = useMemo(() => reviewQueue(state), [state])
  const exceptions = useMemo(() => exceptionsOf(state.project, items), [state.project, items])
  const groups = useMemo(() => {
    const shown = viewQueue(state.project, items, view)
    const list = narrowed(reviewGroups(state.project, items), shown)
    if (view.sort === 'recommended') return list
    const at = new Map(shown.map((i, n) => [i.id, n]))
    const first = (g: Group) => Math.min(...g.items.map((i) => at.get(i.id)!))
    return [...list].sort((a, b) => first(a) - first(b))
  }, [state.project, items, view])
  const visible = useMemo(() => groups.flatMap((g) => g.items), [groups])
  const [missingDrawings, setMissing] = useState<number | null>(null)
  const { sources } = state.project
  const known = useRef(sources)
  // A change of a value makes a new project object, but the drawings stay the same.
  if (JSON.stringify(known.current) !== JSON.stringify(sources)) known.current = sources
  const refreshDrawings = useCallback(() => { void drawingStates(id, known.current).then((s) => setMissing(Object.values(s).filter((x) => x !== 'attached').length)).catch(() => setMissing(null)) }, [id])
  useEffect(refreshDrawings, [refreshDrawings])

  const setView = useCallback((v: QueueView) => { setViewState(v); void savePref(`view:${id}`, v).catch(() => {}) }, [id])
  const act = useCallback<Session['act']>(async (change, done) => {
    if (busy.current) return 'Still saving the last change. Try again in a moment.'
    if (!reviewer.trim()) {
      document.getElementById('reviewer-name')?.focus()
      return 'Enter your name first. It is recorded with each check.'
    }
    busy.current = true
    setSaving(true)
    try {
      const next = change(state, { by: reviewer.trim(), at: new Date().toISOString() })
      await store.save(next, state.revision)
      setState(next)
      const at = /^#\/evidence\/(.+)$/.exec(window.location.hash)
      if (at) dropDrafts(id, decodeURIComponent(at[1]))
      setNotice(done)
      return null
    } catch (e) {
      if (e instanceof ReviewError) return e.message
      return `Not saved: ${e instanceof Error ? e.message.replace(/\.$/, '') : 'this browser refused the write'}. Your last saved version is unchanged.`
    } finally {
      busy.current = false
      setSaving(false)
    }
  }, [id, state, reviewer, store])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(t)
  }, [notice])

  return <Context value={{ id, state, items, exceptions, groups, visible, missingDrawings, refreshDrawings, view, setView, reviewer, setReviewer, saving, act, notice, close }}>{children}</Context>
}

const drafts = new Map<string, string>()
/** Text typed but not saved yet. It is still there after a look at another question; a saved answer clears it. Kept in memory only. */
export function useDraft(name: string): [string, (text: string) => void] {
  const { id } = useSession()
  const key = `${id}|${name}`
  const [text, setText] = useState(() => drafts.get(key) ?? '')
  return [text, useCallback((t: string) => { setText(t); if (t) drafts.set(key, t); else drafts.delete(key) }, [key])]
}
const dropDrafts = (project: string, target: string) => { for (const k of drafts.keys()) if (k.startsWith(`${project}|${target}:`)) drafts.delete(k) }

/** Where a screen was left: search, filters, open rows. Kept for this tab, also after a reload. Never put in the address, because it can name members. */
const keptKey = (project: string, name: string) => `kept|${project}|${name}`
export function readKept<T>(project: string, name: string, initial: T): T {
  try { const text = window.sessionStorage.getItem(keptKey(project, name)); return text ? JSON.parse(text) as T : initial } catch { return initial }
}
/** For a link that opens another screen already filtered: set the place first, then go there. */
export function setKept(project: string, name: string, value: unknown) {
  try { window.sessionStorage.setItem(keptKey(project, name), JSON.stringify(value)) } catch { /* a full or blocked store only loses the place */ }
}
export function useKept<T>(name: string, initial: T): [T, (value: T) => void] {
  const { id } = useSession()
  const [value, setValue] = useState<T>(() => readKept(id, name, initial))
  return [value, useCallback((v: T) => { setValue(v); setKept(id, name, v) }, [id, name])]
}

// Address: #/screen/argument. It survives a reload and works with the browser's Back button.
const subscribe = (f: () => void) => { window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f) }
export function useRoute(): { screen: string; arg: string } {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '')
  const [, screen = '', arg = ''] = /^#\/([^/]*)\/?(.*)$/.exec(hash) ?? []
  try { return { screen, arg: decodeURIComponent(arg) } } catch { return { screen, arg: '' } }
}
export const href = (screen: string, arg?: string) => `#/${screen}${arg ? `/${encodeURIComponent(arg)}` : ''}`
export const go = (screen: string, arg?: string) => { window.location.hash = href(screen, arg) }

export const PLACE_NAME: Record<string, string> = {
  overview: 'Project overview', quantities: 'Reinforcement BOQ', checks: 'Engineering checks', review: 'Risk queue', evidence: 'Evidence review',
  corrections: 'Corrections and approval', history: 'Activity history', export: 'Export', drawings: 'Drawings', references: 'References',
}
/** The screen before this one, so that a drawing opened from a table leads back to that table. */
let before: { screen: string; arg: string } | null = null
let current: { screen: string; arg: string } | null = null
export function noteRoute(screen: string, arg: string) {
  // References are looked up in between; the way back leads to the work, not to them.
  if (screen === 'references') return
  if (current && current.screen !== screen) before = current
  current = { screen, arg }
}
export const cameFrom = () => before

/** The next open item after `id` in the list the estimator is working through, else the first open one. */
export function nextItem(before: Item[], id: string, now: Item[]): Item | undefined {
  const open = new Map(now.filter((i) => i.status === 'open').map((i) => [i.id, i]))
  open.delete(id)
  const at = before.findIndex((i) => i.id === id)
  for (const i of before.slice(at + 1)) if (open.has(i.id)) return open.get(i.id)
  return [...open.values()][0]
}

/** Where the long lists were scrolled to, so that coming back from a drawing does not start at the top. */
const scrolled = new Map<string, { arg: string; y: number }>()
/** Every screen opens at its top. A list that one comes back to opens where it was left, for the same member. */
export function useKeptScroll(id: string, screen: string, arg = '') {
  const key = `${id}:${screen}`, now = useRef(arg)
  useLayoutEffect(() => { now.current = arg }, [arg])
  useLayoutEffect(() => { const last = scrolled.get(key); window.scrollTo(0, last && last.arg === now.current ? last.y : 0) }, [key])
  useEffect(() => {
    const keep = () => { if (window.location.hash.startsWith(`#/${screen}`)) scrolled.set(key, { arg: now.current, y: window.scrollY }) }
    window.addEventListener('scroll', keep, { passive: true })
    return () => window.removeEventListener('scroll', keep)
  }, [key, screen])
}
