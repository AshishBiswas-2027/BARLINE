// Everything stays in this browser. One IndexedDB transaction per save, so a failed save leaves the last good revision.
import type { ReviewState, ReviewStore } from './review/state.ts'
import { ReviewError } from './review/state.ts'

export type Saved = { id: string; name: string; synthetic: boolean; savedAt: string; state: ReviewState }
const STORES = ['projects', 'files', 'prefs'] as const
type Store = (typeof STORES)[number]

/** When the browser refuses storage altogether, the work is kept in this tab only, and every screen says so. */
let tabOnly: Record<Store, Map<string, unknown>> | null = null
const watchers = new Set<() => void>()
export const keptInTabOnly = () => tabOnly !== null
export const onStorageChange = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } }
/** Asked once at the start. A failure of a later save is a different matter: it is reported, and nothing changes. */
export async function checkStorage(): Promise<boolean> {
  if (tabOnly) return false
  try { await database(); return true } catch { tabOnly = { projects: new Map(), files: new Map(), prefs: new Map() }; watchers.forEach((f) => f()); return false }
}

let opened: Promise<IDBDatabase> | null = null
function database(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('boq-review', 1)
    open.onupgradeneeded = () => STORES.forEach((s) => open.result.createObjectStore(s))
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      open.result.onversionchange = () => { open.result.close(); opened = null }
      resolve(open.result)
    }
  }).catch((e) => { opened = null; throw e })
  return opened
}

/** Runs `work` in one transaction. Resolves only after the data is committed; if `work` throws, nothing is written. */
async function transaction<T>(stores: Store[], mode: IDBTransactionMode, work: (tx: IDBTransaction, done: (value: T) => void, fail: (reason: unknown) => void) => void): Promise<T> {
  const db = await database()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result: T
    let failure: unknown
    const fail = (reason: unknown) => { failure = reason; tx.abort() }
    tx.oncomplete = () => resolve(result)
    // A failed request also ends here. Its own error event comes earlier, when tx.error is not set yet, so the reason would be lost.
    tx.onabort = () => reject(failure ?? tx.error)
    try {
      work(tx, (value) => { result = value }, fail)
    } catch (e) {
      fail(e)
    }
  })
}
const get = <T>(store: Store, key: string): Promise<T | undefined> => tabOnly ? Promise.resolve(tabOnly[store].get(key) as T | undefined) : transaction<T | undefined>([store], 'readonly', (tx, done) => {
  const r = tx.objectStore(store).get(key)
  r.onsuccess = () => done(r.result as T | undefined)
})

const newest = (list: Saved[]) => list.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))
export const listProjects = (): Promise<Saved[]> => tabOnly ? Promise.resolve(newest([...tabOnly.projects.values()] as Saved[])) : transaction<Saved[]>(['projects'], 'readonly', (tx, done) => {
  const r = tx.objectStore('projects').getAll()
  r.onsuccess = () => done(newest(r.result as Saved[]))
})

const STALE = 'This project was changed in another tab. Reload the page to see the latest version.'
export function reviewStore(id: string): ReviewStore {
  return {
    load: async () => (await get<Saved>('projects', id))?.state,
    save: (state, expectedRevision) => tabOnly ? (async () => {
      const stored = (tabOnly.projects.get(id) as Saved | undefined)?.state.revision ?? null
      if (stored !== expectedRevision) throw new ReviewError('stale', STALE)
      tabOnly.projects.set(id, { id, name: state.project.name, synthetic: state.project.synthetic, savedAt: new Date().toISOString(), state } satisfies Saved)
    })() : transaction<void>(['projects'], 'readwrite', (tx, _done, fail) => {
      const store = tx.objectStore('projects')
      const current = store.get(id)
      current.onsuccess = () => {
        const stored = (current.result as Saved | undefined)?.state.revision ?? null
        if (stored !== expectedRevision) {
          return fail(new ReviewError('stale', STALE))
        }
        // This runs later than `work`, so its try block does not cover it.
        try {
          store.put({ id, name: state.project.name, synthetic: state.project.synthetic, savedAt: new Date().toISOString(), state } satisfies Saved, id)
        } catch (e) {
          fail(e)
        }
      }
    }),
  }
}

export const saveDrawing = async (projectId: string, sourceId: string, bytes: ArrayBuffer): Promise<void> =>
  tabOnly ? void tabOnly.files.set(`${projectId}/${sourceId}`, bytes) : transaction<void>(['files'], 'readwrite', (tx) => void tx.objectStore('files').put(bytes, `${projectId}/${sourceId}`))
/** The stored file is not the one the values were read from. */
export class WrongDrawing extends Error {}
/** The PDF of a source, or undefined when it is not here. The contents are compared every time a file is opened: page size and rotation can match in a different drawing. */
export async function loadDrawing(projectId: string, source: { id: string; sha256: string }): Promise<ArrayBuffer | undefined> {
  const bytes = await get<ArrayBuffer>('files', `${projectId}/${source.id}`)
  if (bytes && (await fingerprint(bytes)) !== source.sha256) throw new WrongDrawing('the stored file is not the one the values were read from')
  return bytes
}

export type StoredDrawing = 'attached' | 'different' | 'missing'
/** Whether the right PDF of each source is here. The contents are compared, one file at a time to keep memory low. */
export async function drawingStates(projectId: string, sources: { id: string; sha256: string }[]): Promise<Record<string, StoredDrawing>> {
  const states: Record<string, StoredDrawing> = {}
  for (const s of sources) {
    try { states[s.id] = (await loadDrawing(projectId, s)) ? 'attached' : 'missing' } catch (e) { if (!(e instanceof WrongDrawing)) throw e; states[s.id] = 'different' }
  }
  return states
}

/** Removes the project, its history and its drawings together. */
export const forgetProject = async (id: string): Promise<void> => tabOnly ? (tabOnly.projects.delete(id), void [...tabOnly.files.keys()].filter((k) => k.startsWith(`${id}/`)).forEach((k) => tabOnly!.files.delete(k))) : transaction<void>(['projects', 'files'], 'readwrite', (tx) => {
  tx.objectStore('projects').delete(id)
  tx.objectStore('files').delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`))
})

export const savePref = async (key: string, value: unknown): Promise<void> => tabOnly ? void tabOnly.prefs.set(key, value) : transaction<void>(['prefs'], 'readwrite', (tx) => void tx.objectStore('prefs').put(value, key))
export const loadPref = <T>(key: string) => get<T>('prefs', key)

export async function fingerprint(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}
