// Optional AI wording of one note. Off by default. The note itself is always shown, so nothing depends on it.
// The browser sends a note ID and nothing else. The answer is shown only if every sentence can be held against the note.
import { noteById, referenceOf, statements } from './notes.ts'
import { subjects } from './words.ts'

export type Path = 'Reference search' | 'Source summary' | 'AI explanation'
export type Explanation = { noteId: string; path: 'Source summary' | 'AI explanation'; sentences: string[]; message: string; model: string | null }

const WORD_NUMBER: Record<string, number> = { zero: 0, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, twice: 2, double: 2, half: 0.5 }
const UNIT: [RegExp, string][] = [
  [/^(mm²|mm2|sq mm)/, 'mm2'], [/^(mm|millimet(re|er)s?)\b/, 'mm'], [/^(cm|centimet(re|er)s?)\b/, 'cm'], [/^(m|met(re|er)s?)\b/, 'm'], [/^(kg|kilograms?)\b/, 'kg'], [/^(tonnes?|t)\b/, 't'],
  [/^(°|degrees?\b|deg\b)/, 'deg'], [/^(%|percent\b|per cent\b)/, '%'], [/^(bar )?(diameters?|dia|d)\b/, 'dia'], [/^(inch(es)?|in\b|ft|feet)/, 'inch'], [/^(n\/mm|mpa)/, 'mpa'],
]
/** Numbers with their units, in order. In "2, 3 or 4 diameters" each number has the unit of the last. */
export function numbersIn(text: string): string[] {
  const t = text.toLowerCase().replace(/\bhalf[- ]round\b/g, 'halfround').replace(new RegExp(`\\b(${Object.keys(WORD_NUMBER).join('|')})\\b`, 'g'), (w) => String(WORD_NUMBER[w]))
  const all = [...t.matchAll(/\d+(?:[.,]\d+)*/g)].map((m) => { const after = t.slice(m.index + m[0].length); return { value: m[0], unit: UNIT.find(([r]) => r.test(after.trimStart()))?.[1] ?? '', joins: /^\s*(,|or|and|to)\s*(or |and )?\d/.test(after) } })
  for (let i = all.length - 2; i >= 0; i--) if (!all[i].unit && all[i].joins) all[i].unit = all[i + 1].unit
  return all.map((n) => `${n.value} ${n.unit}`.trim())
}
const NEGATIVE = /\b(not|no|never|none|without|cannot|n't|except|unless|neither|nor)\b|n't\b/i
/** Words that change what a sentence claims. They must stand in the same statement of the note. */
const FORCE = /\b(must|shall|always|only|required?|requires|mandatory|minimum|least|maximum|most|exactly|optional|may|safe|compl\w+|approved?|verified|checked|correct|guarantee\w*|all|every|up|down|nearest|inside|outside|before|after|more|less)\b/gi
/** Words that limit a statement. Leaving one out changes it as much as adding one. */
const LIMITING = /\b(least|only|optional|nearest|up|may|inside|authorised|approximate)\b/gi
const PLAIN = new Set('note say state mean give provide describe explain accord refer relate concern set out simply word reader'.split(' '))
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Checks a model answer against the notes it was given. One failure rejects the whole answer.
 * Meaning cannot be checked reliably, so a sentence may only restate one statement: its words, its numbers in the same order, and its "not".
 */
export function validateExplanation(noteIds: string[], answer: unknown): { ok: true; sentences: string[] } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason })
  if (typeof answer !== 'string' || !answer.trim()) return no('the answer is empty or not text')
  if (answer.length > 1500) return no('the answer is too long')
  const allowed = new Set(noteIds.filter((id) => noteById.has(id)))
  if (!allowed.size) return no('no known note was given')
  // A citation after the full stop belongs to the sentence before it.
  const sentences = answer.trim().replace(/([.!?])\s*((?:\[[^\]]*\]\s*)+)/g, ' $2$1 ').split(/(?<=[.!?])\s+(?=\S)|\n+/).map((s) => s.replace(/\s+([.!?])/g, '$1').trim()).filter((s) => /[a-z0-9]/i.test(s))
  for (const s of sentences) {
    const cited = [...s.matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1].split(/[,;]/).map((x) => x.trim()))
    if (!cited.length) return no('a sentence has no source')
    if (cited.some((id) => !allowed.has(id))) return no('a source was cited that was not given')
    let text = s.replace(/\[[^\]]*\]/g, ' ')
    if ((text.match(/\b(?:REF|RUL)-?\s?\d+/gi) ?? []).some((id) => !allowed.has(id.toUpperCase()))) return no('a source was named that was not given')
    for (const id of cited) for (const name of [id, referenceOf(id).standard, referenceOf(id).clause, referenceOf(id).clause.replace(/^Clauses? /, '')]) text = text.replaceAll(name, ' ')
    if (/\b(IS|SP|ACI|BS|EN)[\s-]*\d/.test(text) || /\b(clause|table|fig\w*)\.? [\dIVX]/i.test(text)) return no('a standard or clause was named that is not in the note')
    const numbers = numbersIn(text), words = subjects(text).found.map((w) => w.key).filter((k) => !PLAIN.has(k)), force = (text.match(FORCE) ?? []).map((w) => w.toLowerCase())
    if (!words.length && !numbers.length) return no('a sentence says nothing that can be checked')
    // Subjects are compared through the trade synonyms, with this one statement only.
    const supported = cited.every((id) => statements(noteById.get(id)!).some((line) => {
      const held = new Set(subjects(line).found.map((w) => w.key)), members = subjects(line).members
      return (!numbers.length || same(numbers, numbersIn(line))) && NEGATIVE.test(text) === NEGATIVE.test(line) && words.every((w) => held.has(w))
        && (line.match(LIMITING) ?? []).every((w) => new RegExp(`\\b${w}\\b`, 'i').test(text))
        && force.every((w) => new RegExp(`\\b${w}\\b`, 'i').test(line)) && subjects(text).members.every((m) => members.includes(m))
    }))
    if (!supported) return no(numbers.length ? 'a number, unit or claim is not in the note' : 'a claim is not in the note')
  }
  return { ok: true, sentences }
}

export const sourceSummary = (noteId: string, message = ''): Explanation => {
  const n = noteById.get(noteId)
  return { noteId, path: 'Source summary', model: null, message, sentences: n ? [...n.says, `Applies when: ${n.when}.`, ...n.limits] : [] }
}

/** Build-time switch. Node has no import.meta.env. */
export const EXPLAIN_ON = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_EXPLAIN === 'on'
/** Only an invented example project may call out, and only when the build allows it. */
export const mayExplain = (synthetic: boolean, on = EXPLAIN_ON) => on === true && synthetic === true

const SAID: Record<number, string> = { 401: 'AI explanation is not open to this browser.', 403: 'AI explanation is not open to this browser.', 429: 'The free AI allowance is used up for now. Try again later.' }
/**
 * Never throws for a failure: the note's own text comes back with the reason.
 * A caller that moves on aborts `signal`; the result also names its note, so a late one can be told apart.
 */
export async function explainNote(noteId: string, { synthetic, on = EXPLAIN_ON, fetcher = fetch, signal, timeoutMs = 12000 }: { synthetic: boolean; on?: boolean; fetcher?: typeof fetch; signal?: AbortSignal; timeoutMs?: number }): Promise<Explanation> {
  if (!mayExplain(synthetic, on) || !noteById.has(noteId)) return sourceSummary(noteId)
  const timeout = new AbortController()
  const stop = () => timeout.abort()
  const timer = setTimeout(stop, timeoutMs)
  signal?.addEventListener('abort', stop)
  if (signal?.aborted) stop()
  try {
    const response = await fetcher('/api/explain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ noteId }), signal: timeout.signal, credentials: 'omit' })
    if (!response.ok) return sourceSummary(noteId, SAID[response.status] ?? 'AI explanation is not available.')
    const body = await response.json() as { noteId?: unknown; answer?: unknown; model?: unknown } | null
    if (body?.noteId !== noteId) return sourceSummary(noteId, 'The AI answer was for another note, so it is not shown.')
    const checked = validateExplanation([noteId], body.answer)
    if (!checked.ok) return sourceSummary(noteId, `The AI answer is not shown: ${checked.reason}.`)
    return { noteId, path: 'AI explanation', sentences: checked.sentences, message: '', model: typeof body.model === 'string' ? body.model : null }
  } catch {
    return sourceSummary(noteId, timeout.signal.aborted && !signal?.aborted ? 'The AI took too long.' : 'The AI could not be reached.')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}
