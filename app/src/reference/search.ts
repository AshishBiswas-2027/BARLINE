// Offline search in the notes and rules. Exact IDs and clause numbers first, then words. It would rather find nothing than guess.
import { REFERENCES, RULES, ruleById, type Rule } from '../engine/rules.ts'
import { CATALOGUE_VERSION, DIFFERENCES, NOTES, RULE_MEMBERS, RULE_TERMS, noteById, referenceOf, rulesCiting, type MemberKind } from './notes.ts'
import { subjects } from './words.ts'

export { CATALOGUE_VERSION }
export type Hit = { id: string; why: string }
export type Found = {
  /** found: these records speak about the question. cannot-decide: a person or the drawing has to answer. none: not in our notes. */
  outcome: 'empty' | 'found' | 'cannot-decide' | 'none'
  hits: Hit[]
  /** Close to the subject, but no answer. Never counted as support. */
  background: Hit[]
  /** What is missing, or what search cannot do. */
  message: string
  cautions: string[]
}
const LIMIT = 4

type Doc = { id: string; members: MemberKind[] | null; weight: Map<string, number> }
const docs: Doc[] = []
const add = (id: string, members: MemberKind[] | null, parts: [string, number][]) => {
  const weight = new Map<string, number>()
  for (const [text, w] of parts) for (const { key } of subjects(text).found) weight.set(key, Math.max(weight.get(key) ?? 0, w))
  docs.push({ id, members, weight })
}
for (const n of NOTES) add(n.id, n.members, [[`${n.title} ${n.terms}`, 1], [n.says.join(' '), 0.7], [`${n.when} ${n.limits.join(' ')}`, 0.35]])
for (const r of RULES) add(r.id, RULE_MEMBERS[r.id] ?? null, [[`${r.title} ${RULE_TERMS[r.id] ?? ''}`, 1], [`${r.confirm ?? ''} ${r.lengths ?? ''}`, 0.35]])
const rarity = (key: string) => { const n = docs.filter((d) => d.weight.has(key)).length; return Math.log(1 + docs.length / (n || 0.5)) }
const known = new Map([...new Set(docs.flatMap((d) => [...d.weight.keys()]))].map((k) => [k, rarity(k)]))
const UNKNOWN_WORD = rarity('')
/** Nearby subjects. They help the order a little and never count as the word itself. */
const NEAR = new Map(Object.entries({ hook: ['bend', 'tail'], bend: ['hook'], tail: ['hook'], anchorage: ['development', 'tail'], order: ['cutting'], crosslink: ['tie'] }))

export const nameOf = (id: string) => (id.startsWith('RUL') ? ruleById.get(id)?.title : noteById.get(id)?.title) ?? id

/** What the notes are known not to hold. Named, so the answer says what is missing instead of offering something close. */
const GAPS: { when: RegExp; missing: string; near: string[] }[] = [
  { when: /\b(min\w*|max\w*|least|percent\w*|ratio)\b.*\b(steel|reinforcement|rebar)\b|\b(steel|reinforcement|rebar)\b.*\b(percent\w*|ratio)\b/, missing: 'No note holds a least or greatest amount of steel for a member. That is a design check.', near: [] },
  { when: /\b(min\w*|max\w*|least|how much|required|amount of|exposure|fire)\b.*\bcover\b|\bcover\b.*\b(exposure|fire|durability)\b/, missing: 'No note holds an amount of cover. REF-08 only says what cover means. The amount comes from the drawing.', near: ['REF-08'] },
  { when: /\b(seismic|earthquake)\b.*\b(design|loads?|forces?|analysis)\b/, missing: 'No note covers seismic design. REF-13 only says where IS 13920 applies, and REF-11 describes one hook for beams.', near: ['REF-13', 'REF-11'] },
  { when: /\b(loads?|moments?|shear|stress|strength|deflection|crack\w*|grade)\b/, missing: 'No note covers structural design, loads or concrete strength. This app measures steel as drawn.', near: [] },
  { when: /\b(prices?|costs?|rates?|rupees|labour)\b/, missing: 'No note holds prices or rates. This app measures steel only.', near: [] },
  { when: /\b(max\w*|min\w*)\b.*\bspacing\b.*\b(of|for|in)\b.*\b(ties?|stirrups?|links?)\b/, missing: 'No note holds a limit on spacing. The spacing comes from the drawing.', near: ['RUL-01'] },
  { when: /\b(where|position|location)\b.*\b(laps?|splices?)\b|\b(laps?|splices?)\b.*\b(position|location)\b/, missing: 'No note says where along a bar a lap may be placed.', near: ['REF-10'] },
  { when: /\b(calculate|formula|value|table|how long|how is)\b.*\bdevelopment length\b|\bdevelopment length (of|for)\b/, missing: 'No note holds a value or a formula for development length. This app never calculates it.', near: ['REF-10', 'RUL-22'] },
]
const DECISIONS: { when: RegExp; message: string }[] = [
  { when: /\b(compl(y|ies|iance|iant)|certif\w*|approv\w*|allowed|permitted|acceptable|adequate|safe|legal|ok|okay|sufficient)\b|\b(pass|meet|satisf\w*)\b.*\b(code|standard|is \d+)|\bsatisfied\b/, message: 'Search cannot decide whether something complies, is safe or can be approved. A qualified person decides that from the design and the drawings.' },
  { when: /\b(governs?|prevails?|conflict\w*|disagree\w*|contradict\w*|takes? precedence|which (one )?is (right|correct))\b/, message: 'Search cannot decide which of two sources governs. Keep both, and ask the engineer.' },
  { when: /\b(what|which)\b.*\bzone\b.*\b(site|building|project)\b|\b(site|building|project)\b.*\b(seismic|zone)\b/, message: 'The seismic zone of the project is not determined. It needs the design basis or the drawing notes.' },
]
const PEOPLE = 'footings?|foundations?|columns?|beams?|building|project|floor'
/** A result or a size of this project, asked without naming a member. The notes hold methods, not project values. */
const PROJECT_VALUE = new RegExp(`\\btotal (kg|kilos?|weight|mass|steel|tonnage)\\b|\\b(total|number|count|how many|how much|weight|mass)\\b.*\\b(${PEOPLE})\\b|\\b(diameter|size|spacing|position|height|width|depth|length) of (the |a |an |all )?(\\w+ ){0,3}((in|for) (the |a |all )?)?(${PEOPLE})\\b`)
const METHOD = /\bhow (is|are|do|does)\b|\bper met(re|er)\b|\bmeasured?\b|\bwhy\b/
const MEASURE = /\b(cover|laps?|splices?|hooks?|tails?|radius|anchorage|spacing|length|size|sizes|diameter|legs?|height|width|depth|development|number|value|dimension)\b/
const HERE = /\b(this|these|my|our|here)\b|\b(should|shall|do|can|must) (i|we) (use|take|assume|provide|put|give)\b|\b(drawing|sheet|detail|plan)s? (does|do|did|is|are|has|have)( not|n't)\b|\bnot (given|shown|stated|on the drawing)\b/
const ASKS = /\b(what|which|how|required|need\w*|give|find|should)\b/
/** A member mark such as F3, C12 or B2A. */
const MARK = /\b[bcfg]\d{1,3}[a-z]?\b/
const DIMENSION = 'Search cannot supply a dimension for one member. It has to come from the drawing or from the engineer. If the drawing does not give it, it stays unknown.'

const clausesOf = (text: string) => [...text.matchAll(/\b\d+(?:\.\d+)+(?:\([a-z]\))?/g)].map((m) => m[0])
const tablesOf = (text: string) => [...text.matchAll(/\btable\s+(c-?\d+|[ivx]+|\d+)\b/gi)].map((m) => m[1].toLowerCase().replace(/^c-?/, 'c-'))
const PLACES = REFERENCES.map((r) => ({ id: r.id, clauses: clausesOf(r.clause), tables: tablesOf(r.clause) }))
const STANDARDS = [...new Set(REFERENCES.map((r) => r.standard))].map((name) => ({ name, number: /\d+/.exec(name)![0], year: name.slice(-4), family: name.slice(0, 2).toLowerCase() }))
/** "26.2.2.4" finds "26.2.2.4(b)", but "26.2.5.2" never finds "26.2.5.1". */
const sameClause = (asked: string, held: string) => asked === held || (!asked.includes('(') && held.startsWith(`${asked}(`))

const hit = (id: string, why: string): Hit => ({ id, why })
const result = (outcome: Found['outcome'], hits: Hit[], message = '', background: Hit[] = []): Found =>
  ({ outcome, hits, background: background.filter((b) => !hits.some((h) => h.id === b.id)), message, cautions: hits.length ? DIFFERENCES.filter((d) => d.ids.some((id) => id === hits[0].id) || d.ids.every((id) => hits.some((h) => h.id === id))).map((d) => d.text) : [] })
const near = (ids: string[]) => ids.map((id) => hit(id, 'Close to the subject, but it does not answer this'))
const list = (words: string[]) => words.map((w) => `“${w}”`).join(', ')

function ranked(query: string, kinds: MemberKind[], only: Set<string> | null) {
  // "Is it included" asks whether it is measured.
  const asked = subjects(query.replace(/\bincluded?s?\b/g, 'measured'))
  const wanted = asked.members.length ? asked.members : kinds
  const total = asked.found.reduce((n, s) => n + (known.get(s.key) ?? UNKNOWN_WORD), 0)
  const scored = docs.filter((d) => !only || only.has(d.id)).map((d) => {
    let score = 0, covered = 0
    const words: string[] = []
    for (const s of asked.found) {
      const rare = known.get(s.key) ?? UNKNOWN_WORD
      const w = d.weight.get(s.key) ?? 0
      score += rare * (w || 0.25 * Math.max(0, ...(NEAR.get(s.key) ?? []).map((k) => d.weight.get(k) ?? 0)))
      if (w >= 0.35) { covered += rare; words.push(s.word) }
    }
    const fits = !d.members || !wanted.length || wanted.some((k) => d.members!.includes(k))
    // The clause is written for the member asked about, so it comes before a general one.
    if (score && d.members && asked.members.some((k) => d.members!.includes(k))) score *= 1.25
    if (score && METHOD_ASKED.test(query) && d.id.startsWith('RUL')) score *= 1.3
    return { id: d.id, score, share: total ? covered / total : 0, words, fits, members: d.members }
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return { scored, asked, wanted, missing: asked.found.filter((s) => !known.has(s.key)).map((s) => s.word) }
}

/** "How is it worked out" asks for a rule of the calculator. */
const METHOD_ASKED = /\bhow\b.*\b(worked out|calculated?|computed?)\b/
const SHARE = 0.6
const cache = new Map<string, Found>()
/** `memberKind` is where the person is working. A member named in the question comes before it. */
export function search(question: string, memberKind?: MemberKind): Found {
  const key = `${memberKind ?? ''}|${question}`
  const kept = cache.get(key)
  if (kept) return kept
  const answer = run(question, memberKind)
  if (cache.size > 100) cache.clear()
  cache.set(key, answer)
  return answer
}

function run(question: string, memberKind?: MemberKind): Found {
  const q = question.toLowerCase().normalize('NFKC').replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!q) return result('empty', [])
  const kinds = memberKind ? [memberKind] : []
  const ids = [...new Set([...q.matchAll(/\b(ref|rul)[\s-]*0*(\d{1,3})\b/g)].map((m) => `${m[1].toUpperCase()}-${m[2].padStart(2, '0')}`))]
  const held = ids.filter((id) => noteById.has(id) || ruleById.has(id))
  const words = () => { const r = ranked(q, kinds, null); return near(r.scored.filter((s) => s.fits && s.share >= 0.3).slice(0, 2).map((s) => s.id)) }

  for (const d of DECISIONS) if (d.when.test(q)) return result('cannot-decide', [], d.message, held.length ? near(held) : words())
  if (MEASURE.test(q) && ASKS.test(q) && (HERE.test(q) || MARK.test(q))) return result('cannot-decide', [], DIMENSION, held.length ? near(held) : words())

  if (PROJECT_VALUE.test(q) && !METHOD.test(q)) return result('cannot-decide', [], 'The notes hold methods, not the values of this project. Weights and counts are in the Reinforcement BOQ, sizes on the drawings.', words())

  // Standards and editions. A year we do not hold is never answered from the year we do.
  const foreign = /\b(?:(?:aci|bs|eurocode|astm|aisc|csa|nzs|irc)[\s-]*\d+|(?:as|en)[\s-]*\d{3,5}(?!\d|\s*(?:mm|cm|m|kg|bars?|nos)\b))/.exec(q)
  if (foreign || /\beurocode\b/.test(q)) return result('none', [], `Not in our notes: ${foreign?.[0].toUpperCase() ?? 'Eurocode'}. The notes hold Indian Standards only.`)
  const named = [...q.matchAll(/\b(is|sp)[\s:-]*(\d{3,5}(?!\d|\s*(?:mm|cm|m|kg|bars?|nos|%)\b)|(?<=sp[\s:-]*)\d\d\b)(?:\s*\(part \d+\))?(?:\s*[:-]\s*(\d{4}))?/g)]
  let standards: Set<string> | null = null
  for (const [, family, number, year] of named) {
    const s = STANDARDS.find((x) => x.number === number && x.family === family)
    if (!s) return result('none', [], `Not in our notes: ${family.toUpperCase()} ${number}.`)
    if (year && year !== s.year) return result('none', [], `Not in our notes: the ${year} edition of ${family.toUpperCase()} ${number}. The notes were made from ${s.name}. Another edition can say something else.`)
    standards ??= new Set()
    for (const r of REFERENCES) if (r.standard === s.name) standards.add(r.id)
  }
  if (/\bamendments?\b|\brevision of is\b/.test(q)) {
    const about = standards ? [...standards] : words().map((h) => h.id).filter((id) => id.startsWith('REF'))
    const later = [...new Map(about.map((id) => [referenceOf(id).standard, `${referenceOf(id).standard}: ${referenceOf(id).copy}. ${noteById.get(id)!.later}`])).values()]
    return result('cannot-decide', [], `The notes cannot say what a later amendment changes. ${later.join(' ') || 'Amendment status is not confirmed for any standard here.'}`, near(about.slice(0, 3)))
  }

  if (ids.length) {
    if (held.length) return result('found', held.map((id) => hit(id, 'You asked for this record')))
    return result('none', [], `There is no record ${ids.join(', ')}.`)
  }

  const plain = named.reduce((t, m) => t.replace(m[0], ' '), q)
  const clauses = clausesOf(plain.replace(/\b\d+\.\d+\s*(mm|m|kg|%)/g, ' ')).filter((c) => !c.startsWith('0'))
  const tables = tablesOf(plain).concat([...plain.matchAll(/\bc-\d\b/g)].map((m) => m[0]))
  if (clauses.length || tables.length) {
    const hits = PLACES.filter((p) => !standards || standards.has(p.id)).flatMap((p) => {
      const at = clauses.find((c) => p.clauses.some((h) => sameClause(c, h))) ?? tables.find((t) => p.tables.includes(t))
      return at ? [hit(p.id, `${referenceOf(p.id).standard}, ${referenceOf(p.id).clause}`)] : []
    })
    if (hits.length) return result('found', hits.slice(0, LIMIT))
    const parent = clauses[0]?.replace(/[.(][^.(]+$/, '')
    const beside = parent?.includes('.') ? PLACES.filter((p) => (!standards || standards.has(p.id)) && p.clauses.some((h) => h.startsWith(parent))).map((p) => p.id) : []
    return result('none', [], `Not in our notes: ${clauses[0] ? `clause ${clauses[0]}` : `table ${tables[0].toUpperCase()}`}${named.length ? ` of ${named[0][0].toUpperCase()}` : ''}. A neighbouring clause can say something else.`, near(beside.slice(0, 2)))
  }

  for (const g of GAPS) if (g.when.test(q)) return result('none', [], `Not in our notes. ${g.missing}`, near(g.near))

  const { scored, asked, wanted, missing } = ranked(plain, kinds, standards)
  if (!asked.found.length) return standards ? result('found', [...standards].slice(0, LIMIT).map((id) => hit(id, `From ${referenceOf(id).standard}`))) : result('none', [], 'Not in our notes. Name a subject, for example cover, lap, hook or mass per metre.')
  // A short question has to be covered in full: "mass of concrete" is not a question about mass.
  const share = asked.found.length <= 2 ? 1 : SHARE
  const best = scored[0]
  if (best && !best.fits && best.share >= share) return result('none', [], `Not in our notes for a ${wanted.join(' or ')}. ${best.id} is about ${best.members!.join(' and ')}s only.`, near([best.id]))
  const good = scored.filter((s) => s.fits && s.share >= share - 1e-9 && s.score >= scored[0].score * 0.5).slice(0, LIMIT)
  if (!good.length) return result('none', [], `Not in our notes.${missing.length ? ` No note uses ${list(missing)}.` : ' No note covers all of this question.'}`, near(scored.filter((s) => s.fits && s.share >= 0.3).slice(0, 2).map((s) => s.id)))
  const open = asked.found.filter((s) => !good.some((g) => g.words.includes(s.word))).map((s) => s.word)
  return result('found', good.map((s) => hit(s.id, `About ${list(s.words)}${s.members ? `, for ${s.members.join(' and ')}s` : ''}`)), open.length ? `These records say nothing about ${list(open)}.` : '')
}

/** Rules and notes that belong to a record, for its card. */
export const linked = (id: string): Hit[] =>
  id.startsWith('RUL') ? (ruleById.get(id) as Rule).references.map((r) => hit(r, 'Supports this rule')) : rulesCiting(id).map((r) => hit(r.id, 'Uses this note'))
