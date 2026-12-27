// The bill of quantities as a workbook. It shows what the calculator returned and calculates it again with live formulas,
// so a reader can follow and test each quantity without the app. Nothing is decided here.
import type { GroupResult, MemberResult } from '../engine/calculate.ts'
import { measure } from '../engine/measurement.ts'
import { isProvisional, REFERENCES, RULES, RULESET_VERSION } from '../engine/rules.ts'
import { isClosed, type Box, type Field, type Member, type Project, type Question } from '../model/project.ts'
import { label, ownerLabel, plainFormula } from '../review/labels.ts'
import { plausibility } from '../review/plausibility.ts'
import { optionEffects, questionSteel } from '../review/questions.ts'
import { reviewQueue } from '../review/queue.ts'
import { estimatesBySupport, GAP_NAME, GAP_NEXT, GAP_TEXT, gapCause, gapsByCause, SUPPORT_NAME, SUPPORT_TEXT, supportOf } from '../review/estimates.ts'
import { STATUS_MEANS, STATUS_NAME, statusRows } from '../review/status.ts'
import { evaluate, finalBlockers, type ReviewState } from '../review/state.ts'
import { at, columnName, on, writeXlsx, type Cell, type Rich, type Sheet, type Style } from './xlsx.ts'

export type ExportOptions = {
  at: string
  /** Web address of the app. Without it the workbook shows the end part of each address as text, so no link can be broken. */
  appUrl?: string
  /** Checks done outside the app, such as a second calculation by another program. */
  outside?: { name: string; result: string; detail: string }[]
}

const INK = '15242B', MUTED = '4A5B64', ACT = '0B5563'
const TITLE: Style = { bold: true, size: 16 }
const SUB: Style = { color: MUTED }
const H2: Style = { bold: true, size: 12 }
const HEAD: Style = { bold: true, color: 'FFFFFF', fill: ACT, wrap: true }
const HEAD_NUM: Style = { ...HEAD, align: 'right' }
const KG: Style = { format: '#,##0.00' }
const INT: Style = { format: '#,##0' }
const WRAP: Style = { wrap: true }
const LINK: Style = { color: ACT, underline: true }
const TOTAL: Style = { bold: true, fill: 'E2EEF0', format: '#,##0.00' }
const RED: Style = { fill: 'F8E0E0', wrap: true }
const AMBER: Style = { fill: 'FFF1C9', wrap: true }
const GREEN: Style = { fill: 'E0F0E5', wrap: true }
const BAR = '0" mm"'
const c = (v: string | number | null, s: Style): Rich => ({ v, s })
const head = (names: string[], numeric: number[] = []): Cell[] => names.map((n, i) => c(n, numeric.includes(i) ? HEAD_NUM : HEAD))

const KIND_NAME: Record<Member['kind'], string> = { footing: 'Footing', column: 'Column', beam: 'Beam' }
const KIND_SHEET: Record<Member['kind'], string> = { footing: 'Footings', column: 'Columns', beam: 'Beams' }
const ACCEPTED = 'Accepted by a person as an assumption, not read from the drawing'
const STATUS: Record<Field['status'], string> = { extracted: 'Read by software, not checked', 'cross-checked': 'Read and cross-checked by software, not checked by a person', 'needs-review': 'Doubtful, needs review', disputed: 'Disputed', corrected: 'Corrected, not checked', verified: 'Checked by a person', deferred: 'Set aside', 'info-requested': 'Waiting for information' }
const QUESTION: Record<Question['status'], string> = { PROVISIONAL: 'Assumption in use, not confirmed', NEEDS_REVIEW: 'Needs review', CONFLICT: 'Sources disagree', MISSING_INFORMATION: 'Information missing', ENGINEER_CLARIFICATION: 'Waiting for the engineer', CONFIRMED: 'Confirmed', CORRECTED: 'Corrected', DEFERRED: 'Set aside' }
const shortId = (q: Question) => q.id.replace(/^question:/, '')

/** "round up (1900 / 100)" and "2 × 975 − 50" as Excel writes them. Every number was printed by the calculator. */
export const excelTerms = (numbers: string) => numbers.replace(/−/g, '-').replace(/×/g, '*').replace(/\s+/g, '')
const terms = (s: { numbers: string; exact?: string }) => s.exact ?? excelTerms(s.numbers)
/** Bars and cutting length as live formulas, built from the same steps the app shows. */
export function liveFormulas(g: GroupResult): { count: string | null; cut: string | null } {
  const step = (name: string) => g.steps.filter((s) => s.quantity.startsWith(name))
  const distances = step('Distance between end bars')
  const spaces = step('Spaces').map((s, i) => {
    const spacing = /\/ ([\d.]+)\)$/.exec(s.numbers)
    if (!spacing || !distances[i]) throw new Error(`Unexpected working in ${g.groupId}`)
    // The same tiny allowance as the calculator, so that 1900 / 100 is 19 spaces. MAX keeps a zero distance at zero.
    return `ROUNDUP(MAX(0,(${terms(distances[i])})/${spacing[1]}-0.000000001),0)`
  })
  const times = step('Bars')[0]?.numbers.split(' × ')
  const positions = spaces.length ? `${spaces.join('+')}+1` : times?.[0] ?? null
  const cut = step('Cutting length')[0]
  return {
    count: g.count === null ? null : positions === null ? String(g.count) : times ? `(${positions})*${times[1]}` : positions,
    cut: g.cutLengthMm === null || !cut ? null : terms(cut),
  }
}

type Places = ReturnType<typeof placeNames>
function placeNames(project: Project) {
  const sheets = new Map(project.sources.flatMap((s) => s.sheets.map((x) => [`${s.id}|${x.page}`, x.sheet] as const)))
  const one = (source: string, page: number) => `${sheets.get(`${source}|${page}`) || 'sheet not named'} (${source} p.${page})`
  const list = (boxes: Pick<Box, 'source' | 'page'>[]) => [...new Set(boxes.map((b) => one(b.source, b.page)))].join('; ')
  return { list }
}

export function boqSheets(state: ReviewState, options: ExportOptions): Sheet[] {
  const { project } = state
  const { estimate } = evaluate(project)
  const places = placeNames(project)
  const fields = new Map(project.fields.map((f) => [f.id, f]))
  const members = new Map(project.members.map((m) => [m.id, m]))
  const questions = project.questions ?? []
  const diameters = Object.keys(estimate.total.byDiameter).map(Number).sort((a, b) => a - b)
  const kinds = (['footing', 'column', 'beam'] as const).filter((k) => estimate.members.some((m) => m.kind === k))
  const approved = new Set(state.approvals.map((a) => a.memberId))
  /** Approved with values that nobody compared with the drawing, by name. */
  const accepted = new Set(state.approvals.filter((a) => a.unchecked).map((a) => a.memberId))
  const blockers = finalBlockers(state)
  const groups = estimate.members.flatMap((m) => m.groups.map((g) => ({ g, m })))
  const missing = groups.filter(({ g }) => g.kg === null)
  const estimated = groups.filter(({ g }) => g.kg !== null && g.estimated.length)
  const base = options.appUrl && /^https:\/\//.test(options.appUrl) ? options.appUrl.replace(/#.*$/, '') : null
  /** An address inside the app: a real link when the app has a web address, otherwise only the text. */
  const open = (screen: 'evidence' | 'quantities', id: string): Rich => {
    const hash = `#/${screen}/${encodeURIComponent(id)}`
    return base ? { v: 'Open in the app', url: `${base}${hash}`, s: LINK } : { v: hash, s: SUB }
  }

  // Which open question stands behind a line.
  const asks = new Map<string, Set<string>>()
  const note = (key: string, q: Question) => { const s = asks.get(key) ?? new Set(); s.add(shortId(q)); asks.set(key, s) }
  for (const q of questions) if (!isClosed(q)) { for (const id of q.groupIds) note(`g:${id}`, q); for (const id of q.fieldIds) note(`f:${id}`, q); for (const id of q.memberIds) note(`m:${id}`, q) }
  const questionsOf = (g: GroupResult) => [...new Set([...(asks.get(`g:${g.groupId}`) ?? []), ...[...g.inputs.map((i) => i.fieldId), ...g.unresolved.map((u) => u.fieldId)].flatMap((id) => [...(asks.get(`f:${id}`) ?? [])])])].sort().join(', ')
  const refOf = (g: GroupResult) => {
    const boxes = [...g.inputs.flatMap((i) => i.evidence), ...g.unresolved.flatMap((u) => fields.get(u.fieldId ?? '')?.evidence ?? [])]
    return places.list([...boxes.filter((b) => b.role === 'value'), ...g.evidence, ...boxes.filter((b) => b.role !== 'value')]) || 'No place recorded'
  }

  // Calculations: one row for each bar group of each member. Everything else adds these rows up.
  const CALC = 'Calculations', CALC_HEAD = 3, FIRST = CALC_HEAD + 1
  const last = FIRST + groups.length - 1
  const range = (column: number) => on(CALC, `${at(FIRST, column, true)}:${at(last, column, true)}`)
  /** The last column: added at the end, so that addresses in older workbooks keep their meaning. */
const SUPPORT_COLUMN = 20, LAST_COLUMN = 23
const COL = { category: 1, member: 2, bar: 5, count: 6, cut: 7, metres: 8, mass: 9, kg: 10, basis: 11 }
  const massRow = new Map(diameters.map((d, i) => [d, 5 + i]))
  const seen = new Set<string>()
  const lineOf = new Map<string, number>()
  const lineId = (m: MemberResult, g: GroupResult) => {
    const short = `${m.memberId}/${g.groupId.split('/').pop()}`
    let id = short
    for (let n = 2; seen.has(id); n++) id = `${short} (${n})`
    seen.add(id)
    return id
  }
  const basisOf = (g: GroupResult) => (g.countedIn ? c('Counted elsewhere', SUB) : g.kg === null ? c('Unknown', RED) : g.estimated.length ? c('Estimated', AMBER) : c('Calculated', {}))
  const CHECKED = { unresolved: 'Not possible yet', unverified: 'Not checked by a person', verified: 'Inputs checked' }
  const calculations: Sheet = {
    name: CALC, tab: ACT, widths: [26, 10, 10, 11, 38, 8, 9, 11, 11, 9, 11, 13, 14, 52, 46, 60, 44, 30, 60, 30, 24, 11, 22, 34],
    freeze: { rows: FIRST, columns: 3 }, filter: `${at(CALC_HEAD, 0)}:${at(last, LAST_COLUMN)}`, repeat: [FIRST, FIRST],
    rows: [
      [c('Detailed reinforcement calculations', TITLE)],
      [c('One line for each bar group of each member. Bars, cutting length, total length and kg are live formulas. “Unknown” lines have no kg and are not in any total.', SUB)],
      [],
      head(['Line', 'Category', 'Member', 'Type', 'Bars', 'Bar', 'Number of bars', 'Cutting length, mm', 'Total length, m', 'kg per m', 'kg', 'Basis', 'Open questions', 'How the bars are counted', 'How the cutting length is built', 'Values used', 'Drawing reference (PDF page)', 'Measuring rules', 'Assumed, or missing', 'Address in the app', 'Support of the estimate', 'kg per bar', 'Values checked', 'Why there is no quantity'], [5, 6, 7, 8, 9, 10, 21]),
      ...groups.map(({ g, m }, i): Cell[] => {
        const r = FIRST + i
        const live = liveFormulas(g)
        if (!lineOf.has(m.memberId)) lineOf.set(m.memberId, r)
        const known = g.kg !== null && !g.countedIn
        const words = (name: string) => g.steps.filter((s) => s.quantity.startsWith(name)).map((s) => plainFormula(s.formula))
        const stated = g.inputs.find((x) => x.unit === 'nos')
        const counting = [...words('Distance').map((d, n, all) => `${all.length > 1 ? `zone ${n + 1}: ` : ''}(${d}) / spacing, round up`), ...(words('Spaces').length ? ['plus 1'] : stated ? ['number stated on the drawing'] : []), ...words('Bars')]
        return [
          c(lineId(m, g), {}), KIND_NAME[m.kind], c(m.memberId, { bold: true }), members.get(m.memberId)!.typeId.replace(/^type:/, ''), g.role,
          c(g.diameterMm, { format: BAR }),
          live.count === null ? null : { f: live.count, v: g.count, s: INT }, live.cut === null ? null : { f: live.cut, v: g.cutLengthMm, s: { format: '#,##0.0' } },
          known ? { f: `${at(r, COL.count)}*${at(r, COL.cut)}/1000`, v: g.totalLengthM, s: KG } : null,
          known ? { f: on('By diameter', at(massRow.get(g.diameterMm!)!, 1, true)), v: g.kgPerM, s: { format: '0.000' } } : null,
          known ? { f: `${at(r, COL.metres)}*${at(r, COL.mass)}`, v: g.kg, s: { ...KG, bold: true } } : null,
          basisOf(g), questionsOf(g), counting.join('; '), words('Cutting length')[0] ?? null,
          g.inputs.map((x) => `${label(x.name)} ${x.value}${x.unit === 'mm' ? ' mm' : ''}`).join('; '), refOf(g), g.ruleIds.join(', '),
          [...g.unresolved.map((u) => `MISSING ${label(u.input).toLowerCase()}: ${u.reason}`), ...g.estimated.map((t) => `ESTIMATED ${plainFormula(t)}`), ...g.assumptions.map(plainFormula)].join('. '), open('quantities', m.memberId),
          ((s) => (s ? SUPPORT_NAME[s] : null))(supportOf(project, g)),
          known && g.cutLengthMm !== null ? { f: `${at(r, COL.cut)}*${at(r, COL.mass)}/1000`, v: (g.cutLengthMm * g.kgPerM!) / 1000, s: { format: '0.000' } } : c('Not applicable', SUB),
          CHECKED[g.verification], g.kg === null ? GAP_NAME[gapCause(g)] : c('Not applicable', SUB),
        ]
      }),
    ],
  }
  const support = estimatesBySupport(project)
  const sumIfs = (...pairs: [number, string][]) => `SUMIFS(${range(COL.kg)},${pairs.map(([column, want]) => `${range(column)},${want}`).join(',')})`

  // One row for each member.
  const DIA_AT = 3
  const memberSheet = (kind: Member['kind']): Sheet => {
    const list = estimate.members.filter((m) => m.kind === kind)
    const totalAt = DIA_AT + diameters.length
    const from = 5, to = from + list.length - 1
    return {
      name: KIND_SHEET[kind], widths: [13, 13, 26, ...diameters.map(() => 11), 12, 12, 10, 10, 26, 26, 24, 46, 30],
      freeze: { rows: 5, columns: 2 }, filter: `${at(4, 0)}:${at(to, totalAt + 8)}`, repeat: [4, 5],
      rows: [
        [c({ footing: 'Isolated footings', column: 'Ground-floor columns, plinth to first floor', beam: 'Beams at the slab over the ground floor' }[kind], TITLE)],
        [c('kg of reinforcement by bar diameter, added up from the Calculations sheet. A member marked “Incomplete” has bars that could not be calculated; they are not in its kg.', SUB)],
        [],
        [c('Total', TOTAL), c(null, TOTAL), c(null, TOTAL), ...[...diameters.map((d) => estimate.byKind[kind].byDiameter[d] ?? 0), estimate.byKind[kind].knownKg, estimate.byKind[kind].estimatedKg].map((v, i): Rich => ({ f: `SUM(${at(from, DIA_AT + i)}:${at(to, DIA_AT + i)})`, v, s: TOTAL }))],
        [...head(['Member', 'Type', 'Place']), ...diameters.map((d): Rich => ({ v: d, s: { ...HEAD_NUM, format: BAR } })), ...head(['Total kg', 'Of which estimated kg', 'Bar groups', 'Unknown groups', 'Quantity', 'Review', 'Open questions', 'Drawing reference (PDF page)', 'Address in the app'], [0, 1, 2, 3])],
        ...list.map((m, i): Cell[] => {
          const r = from + i
          const who = at(r, 0, false).replace(/^/, '$')
          const none = m.groups.filter((g) => g.kg === null).length
          return [
            { v: m.memberId, link: on(CALC, at(lineOf.get(m.memberId) ?? CALC_HEAD, 0)), s: { ...LINK, bold: true } }, members.get(m.memberId)!.typeId.replace(/^type:/, ''), members.get(m.memberId)!.place,
            ...diameters.map((d, n): Rich => ({ f: sumIfs([COL.member, who], [COL.bar, `${columnName(DIA_AT + n)}$5`]), v: m.byDiameter[d] ?? 0, s: { format: '#,##0.00;-#,##0.00;"–"' } })),
            { f: `SUM(${at(r, DIA_AT)}:${at(r, totalAt - 1)})`, v: m.knownKg, s: { ...KG, bold: true } },
            { f: sumIfs([COL.member, who], [COL.basis, '"Estimated"']), v: m.estimatedKg, s: { format: '#,##0.00;-#,##0.00;"–"' } },
            c(m.groups.length, INT), c(none, INT),
            none ? c('Incomplete', RED) : m.estimatedKg > 0 ? c('Calculated, partly estimated', AMBER) : c('Calculated', {}),
            approved.has(m.memberId) ? accepted.has(m.memberId) ? c('Approved, some values not compared', AMBER) : c('Approved', GREEN) : m.verification === 'verified' ? 'Inputs checked, not approved' : 'Not checked by a person',
            [...(asks.get(`m:${m.memberId}`) ?? [])].sort().join(', '), places.list([...members.get(m.memberId)!.evidence, ...m.groups.flatMap((g) => g.inputs.flatMap((x) => x.evidence.filter((b) => b.role === 'value')))]), open('quantities', m.memberId),
          ]
        }),
      ],
    }
  }
  const memberSheets = kinds.map(memberSheet)

  // By diameter.
  const measured = measure(estimate)
  const D0 = 5, DN = D0 + diameters.length - 1
  const kindAt = (i: number) => 2 + i
  const totalCol = 2 + kinds.length
  const kgPerM = (d: number) => groups.find(({ g }) => g.diameterMm === d && g.kgPerM !== null)?.g.kgPerM ?? null
  const byDiameter: Sheet = {
    name: 'By diameter', widths: [14, 12, ...kinds.map(() => 14), 14, 16, 16, 18], freeze: { rows: D0, columns: 1 },
    rows: [
      [c('Reinforcement by bar diameter', TITLE)],
      [c(`Mass per metre: ${estimate.massBasis.name}${project.massTable?.checkedBy ? `. Compared with the standard by ${project.massTable.checkedBy}` : ''}. The kg per m in column B drives every line of the Calculations sheet.`, SUB)],
      [c('The last column takes each cutting length to 5 mm and each category to 1 kg, as IS 1200 (Part 8):1993, clauses 3.5.1 and 3.7.1 word it. How that rounding applies here is our reading, so it is shown beside the exact sum and not in place of it.', SUB)],
      [],
      head(['Bar', 'kg per m', ...kinds.map((k) => `${KIND_SHEET[k]}, kg`), 'Total, kg', 'Of which estimated, kg', 'Total length, m', 'Rounded for a bill, kg'], [0, 1, 2, 3, 4, 5, 6, 7, 8]),
      ...diameters.map((d, i): Cell[] => {
        const r = D0 + i
        const bar = `$A${r + 1}`
        const own = groups.filter(({ g }) => g.diameterMm === d && g.kg !== null)
        return [
          c(d, { format: BAR, bold: true }), c(kgPerM(d), { format: '0.000' }),
          ...kinds.map((k): Rich => ({ f: sumIfs([COL.category, `"${KIND_NAME[k]}"`], [COL.bar, bar]), v: estimate.byKind[k].byDiameter[d] ?? 0, s: KG })),
          { f: `SUM(${at(r, 2)}:${at(r, totalCol - 1)})`, v: estimate.total.byDiameter[d], s: { ...KG, bold: true } },
          { f: sumIfs([COL.bar, bar], [COL.basis, '"Estimated"']), v: own.reduce((n, { g }) => n + (g.estimated.length ? g.kg! : 0), 0), s: KG },
          { f: `SUMIFS(${range(COL.metres)},${range(COL.bar)},${bar})`, v: own.reduce((n, { g }) => n + (g.totalLengthM ?? 0), 0), s: KG },
          c(measured.rows.filter((x) => x.diameterMm === d).reduce((n, x) => n + x.reportKg, 0), INT),
        ]
      }),
      [c('Total', TOTAL), c(null, TOTAL), ...[...kinds.map((k) => estimate.byKind[k].knownKg), estimate.total.knownKg, estimate.total.estimatedKg, groups.reduce((n, { g }) => n + (g.totalLengthM ?? 0), 0), measured.reportKg].map((v, i): Rich => ({ f: `SUM(${at(D0, 2 + i)}:${at(DN, 2 + i)})`, v, s: i === kinds.length + 3 ? { ...TOTAL, format: '#,##0' } : TOTAL }))],
    ],
  }

  // The same table for the number of bar groups. Groups whose bar size is not known have a row of their own, so that none disappears.
  const G0 = DN + 6, sizes = [...new Set([...diameters, ...groups.flatMap(({ g }) => (g.diameterMm === null ? [] : [g.diameterMm]))])].sort((a, b) => a - b), GN = G0 + sizes.length - 1
  const lines = `${on(CALC, `${at(FIRST, 0, true)}:${at(last, 0, true)}`)}`
  const tally = (list: typeof groups) => [list.length, list.filter(({ g }) => g.kg !== null).length, list.filter(({ g }) => g.kg === null).length]
  byDiameter.rows.push([], [c('Bar groups by diameter', H2)], [c('Counts, not kg. A group without a quantity adds nothing to the table above; its weight is unknown, not zero.', SUB)], head(['Bar', 'All bar groups', 'With a quantity', 'Without a quantity'], [0, 1, 2, 3]),
    ...sizes.map((d, i): Cell[] => {
      const r = G0 + i, [all, have, none] = tally(groups.filter(({ g }) => g.diameterMm === d))
      return [c(d, { format: BAR, bold: true }), { f: `COUNTIF(${range(COL.bar)},$A${r + 1})`, v: all, s: INT }, { f: `${at(r, 1)}-${at(r, 3)}`, v: have, s: INT }, { f: `COUNTIFS(${range(COL.bar)},$A${r + 1},${range(COL.basis)},"Unknown")`, v: none, s: INT }]
    }),
    ((r, [all, have, none]): Cell[] => [c('Unknown diameter', { bold: true }), { f: `COUNTA(${lines})-SUM(${at(G0, 1)}:${at(GN, 1)})`, v: all, s: INT }, { f: `${at(r, 1)}-${at(r, 3)}`, v: have, s: INT }, { f: `COUNTIF(${range(COL.basis)},"Unknown")-SUM(${at(G0, 3)}:${at(GN, 3)})`, v: none, s: none ? { ...RED, ...INT, wrap: false } : INT }])(GN + 1, tally(groups.filter(({ g }) => g.diameterMm === null))),
    [c('Total', TOTAL), ...tally(groups).map((v, i): Rich => ({ f: `SUM(${at(G0, 1 + i)}:${at(GN + 1, 1 + i)})`, v, s: { ...TOTAL, format: '#,##0' } }))])

  // Every value with its place on the drawings.
  const values: Sheet = {
    name: 'Drawing references', widths: [34, 30, 32, 12, 7, 11, 10, 9, 30, 38, 16, 44, 30], freeze: { rows: 4, columns: 1 }, filter: `${at(3, 0)}:${at(3 + project.fields.length, 12)}`, repeat: [4, 4],
    rows: [
      [c('Drawing references', TITLE)],
      [c('Every value the calculation can use, with its evidence ID, sheet and PDF page. “Exact place” means the app can highlight it; other values open the page only.', SUB)],
      [],
      head(['Evidence ID', 'Belongs to', 'Value', 'Reading', 'Unit', 'Sheet', 'File', 'PDF page', 'Place on the page', 'Check', 'Basis', 'Doubts', 'Address in the app'], [3, 7]),
      ...project.fields.map((f): Cell[] => {
        const exact = f.evidence.find((b) => b.role === 'value')
        const box = exact ?? f.evidence[0]
        const sheet = box && project.sources.find((s) => s.id === box.source)?.sheets.find((s) => s.page === box.page)
        const more = new Set(f.evidence.map((b) => `${b.source}|${b.page}`)).size - 1
        return [
          f.id, ownerLabel(project, f.owner), label(f.name), f.value === null ? c('Unknown', RED) : c(f.value, { align: 'right', format: '#,##0.##' }), f.unit === 'text' ? '' : f.unit,
          sheet?.sheet ?? '', box?.source ?? '', box?.page ?? null, (exact ? 'Exact place' : box ? 'Nearby context only' : 'No place recorded') + (more > 0 ? `, and ${more} more ${more === 1 ? 'page' : 'pages'}` : ''),
          f.status === 'verified' && f.check?.basis === 'assumption' ? ACCEPTED : STATUS[f.status], f.gapFill ? c('Assumed for a gap', AMBER) : f.value === null ? 'Missing' : 'Read from the drawing', [...f.failedChecks, ...(exact ? [] : [f.evidenceGap ?? ''])].filter(Boolean).join('. '), open('evidence', f.id),
        ]
      }),
    ],
  }
  const drawings: Sheet = {
    name: 'Drawings', widths: [9, 46, 10, 14, 14, 24, 68], freeze: { rows: 4, columns: 0 }, repeat: [4, 4],
    rows: [
      [c('Drawing register', TITLE)], [c('The files are not part of this workbook. The SHA-256 fingerprint shows whether a file is the same one that was read.', SUB)], [],
      head(['File', 'File name', 'PDF page', 'Sheet', 'Revision', 'Values read from it', 'SHA-256 of the file'], [2, 5]),
      ...project.sources.flatMap((s) => s.sheets.map((x): Cell[] => [s.id, s.fileName, x.page, x.sheet || 'Not named', x.revision || 'Not recorded', project.fields.filter((f) => f.evidence.some((b) => b.source === s.id && b.page === x.page)).length, c(s.sha256, SUB)])),
    ],
  }

  // Assumptions: conventions, filled gaps, answers in use, exclusions.
  const reach = (texts: (g: GroupResult) => string[]) => {
    const list = new Map<string, { lines: number; kg: number; members: Set<string> }>()
    for (const { g, m } of groups) for (const t of new Set(texts(g))) { const x = list.get(t) ?? { lines: 0, kg: 0, members: new Set<string>() }; x.lines++; x.kg += g.kg ?? 0; x.members.add(m.memberId); list.set(t, x) }
    return [...list].sort((a, b) => b[1].kg - a[1].kg)
  }
  const few = (ids: Iterable<string>) => { const l = [...ids]; return l.length > 12 ? `${l.slice(0, 10).join(', ')} and ${l.length - 10} more` : l.join(', ') }
  const assumed: Cell[][] = []
  const assume = (kind: string, text: string, x: { lines: number; kg: number; members: Iterable<string> } | null, id = '') => assumed.push([`A${String(assumed.length + 1).padStart(2, '0')}`, c(kind, kind === 'Gap filled by an assumption' ? AMBER : WRAP), c(text, WRAP), x ? c(x.lines, INT) : null, x ? c(x.kg, KG) : null, c(x ? few(x.members) : '', WRAP), id])
  for (const [t, x] of reach((g) => (g.countedIn ? [] : g.estimated.map((e) => plainFormula(e.replace(/^[^:]+ (?=\S+: )/, '')))))) assume('Gap filled by an assumption', t, x)
  for (const q of questions) if (q.assumption && !isClosed(q)) assume('Provisional answer in use', `${q.title}: ${q.assumption}`, { lines: q.groupIds.length, kg: groups.filter(({ g }) => q.groupIds.includes(g.groupId)).reduce((n, { g }) => n + (g.kg ?? 0), 0), members: q.memberIds }, shortId(q))
  for (const [t, x] of reach((g) => (g.countedIn ? [] : g.assumptions.map(plainFormula)))) assume('Measuring convention', t, x)
  for (const t of estimate.exclusions) assume('Left out by a decision', t, null)
  for (const t of estimate.open) assume('Not settled, not in the total', t, null)
  const assumptions: Sheet = {
    name: 'Assumptions', widths: [7, 24, 84, 9, 13, 44, 12], freeze: { rows: 4, columns: 0 }, filter: `${at(3, 0)}:${at(3 + assumed.length, 6)}`, repeat: [4, 4],
    rows: [[c('Assumptions', TITLE)], [c('Steel that uses each assumption. One line can use several, so do not add this column. The effect of another choice is in the Review sheet.', SUB)], [], head(['No.', 'Kind', 'Assumption', 'Lines', 'kg that uses it', 'Members', 'Question'], [3, 4]), ...assumed],
  }

  const missingSheet: Sheet = {
    name: 'Missing quantities', tab: '9F1C1C', widths: [10, 10, 11, 38, 60, 34, 44, 12, 40, 44, 30], freeze: { rows: 4, columns: 1 }, filter: `${at(3, 0)}:${at(3 + Math.max(missing.length, 1), 10)}`, repeat: [4, 4],
    rows: [
      [c('Missing quantities', TITLE)], [c('Bar groups that could not be calculated. Their weight is unknown, not zero, and it is in no total, so no percentage is given. “Not found by the software” is not proof that a drawing leaves the value out.', SUB)], [],
      head(['Member', 'Category', 'Type', 'Bars', 'What is missing', 'Why', 'What would settle it', 'Question', 'Question title', 'Drawing reference (PDF page)', 'Address in the app']),
      ...missing.map(({ g, m }): Cell[] => {
        const ids = questionsOf(g)
        const q = questions.find((x) => shortId(x) === ids.split(', ')[0])
        return [c(m.memberId, { bold: true }), KIND_NAME[m.kind], members.get(m.memberId)!.typeId.replace(/^type:/, ''), c(g.role, WRAP), c(g.unresolved.map((u) => `${label(u.input)}: ${u.reason}`).join('. '), WRAP), c(GAP_NAME[gapCause(g)], WRAP), c(GAP_NEXT[gapCause(g)], WRAP), ids, c(q?.title ?? '', WRAP), c(refOf(g), WRAP), open('evidence', q?.id ?? g.unresolved.find((u) => u.fieldId)?.fieldId ?? m.memberId)]
      }),
      ...(missing.length ? [] : [['None']]),
    ],
  }

  // Questions first, then the single values and connections that are still in doubt.
  const items = reviewQueue(state)
  const others = items.filter((i) => ['question', 'link', 'finding', 'recheck', 'members', 'anomaly'].includes(i.kind))
  const effectText = (n: number | null) => (n === null ? 'cannot be calculated from what is known' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)} kg`)
  const order = new Map(items.map((i, n) => [i.id, n]))
  const PRIORITY = (id: string) => { const p = items.find((i) => i.id === id)?.priority; return p ? p[0].toUpperCase() + p.slice(1) : 'Answered' }
  const review: Sheet = {
    name: 'Conflicts and review', tab: 'A8430A', widths: [9, 11, 34, 24, 20, 46, 46, 52, 14, 28, 9, 30, 12, 40, 40, 30], freeze: { rows: 4, columns: 3 }, filter: `${at(3, 0)}:${at(3 + questions.length + others.length, 15)}`, repeat: [4, 4],
    rows: [
      [c('Conflicts and review requirements', TITLE)], [c('Effects are calculated from this revision, one change at a time. Do not add them together.', SUB)], [],
      head(['ID', 'Priority', 'Subject', 'Status', 'Nature', 'Question', 'Reading in use', 'Other readings and their effect on the total', 'Largest known effect, kg', 'Members', 'Unknown groups', 'Confidence', 'Engineer needed', 'Drawing reference (PDF page)', 'Answer', 'Address in the app'], [8, 10]),
      ...[...questions].sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6)).map((q): Cell[] => {
        const effects = optionEffects(project, q)
        const known = effects.flatMap((e) => (e.differenceKg === null ? [] : [Math.abs(e.differenceKg)]))
        return [
          c(shortId(q), { bold: true }), PRIORITY(q.id), c(q.title, { bold: true, wrap: true }), c(QUESTION[q.status], isClosed(q) ? GREEN : q.status === 'CONFLICT' || q.status === 'MISSING_INFORMATION' ? RED : AMBER), c(q.nature, WRAP), c(q.question, WRAP), c(q.interpretation, WRAP),
          c(effects.map((e) => `${e.option.label}: ${effectText(e.differenceKg)}`).join('\n') || 'No other reading is on record', WRAP), known.length ? c(Math.max(...known), KG) : c('Not known', { align: 'right' }), c(few(q.memberIds), WRAP), c(questionSteel(project, q).missing.length, INT), c(`${q.confidence.level}: ${q.confidence.why}`, WRAP),
          q.needsEngineer ? 'Yes' : 'No', c(places.list([...q.evidence, ...q.pages]), WRAP), c(q.resolution ? `${q.resolution.by} (${q.resolution.role}), ${q.resolution.basis}: ${q.resolution.note}` : 'Not answered', WRAP), open('evidence', q.id),
        ]
      }),
      ...others.map((i): Cell[] => ['', i.priority[0].toUpperCase() + i.priority.slice(1), c(i.title, { bold: true, wrap: true }), i.status === 'open' ? 'Open' : 'Set aside', i.issue ?? '', c(i.question, WRAP), '', '', i.differenceKg === null ? c('Not known', { align: 'right' }) : c(i.differenceKg, KG), c(few(i.memberIds), WRAP), null, c(i.reason, WRAP), '', c(places.list(i.evidence), WRAP), 'Not answered', open('evidence', i.id)]),
    ],
  }

  const rules: Sheet = {
    name: 'Rules and standards', widths: [9, 62, 24, 52, 40, 48, 12], freeze: { rows: 4, columns: 0 }, repeat: [4, 4],
    rows: [
      [c('Measuring rules and the standards behind them', TITLE)], [c(`Rule set ${RULESET_VERSION}, calculator ${estimate.engineVersion}. A standard never replaces a drawing value. Rules without a standard are arithmetic or our own convention, and say so.`, SUB)], [],
      head(['Rule', 'What it does', 'Kind', 'Standard and clause', 'Standard checked by a person', 'Still to confirm on the drawing', 'Lines that use it'], [6]),
      ...RULES.map((r): Cell[] => [r.id, c(r.title, WRAP), r.category, c(r.references.map((id) => { const x = REFERENCES.find((y) => y.id === id)!; return `${x.standard}, ${x.clause}` }).join('; ') || 'None claimed', WRAP), c(!r.references.length ? 'Not applicable' : isProvisional(r) ? 'Not all of it' : r.references.map((id) => REFERENCES.find((x) => x.id === id)!.checkedBy).join('; '), WRAP), c(r.confirm ?? '', WRAP), c(groups.filter(({ g }) => g.ruleIds.includes(r.id)).length, INT)]),
    ],
  }

  // Verification: what a person has checked, what software has checked, and what nobody has.
  const RESULT = { pass: c('Agrees', GREEN), attention: c('Needs attention', AMBER), info: c('For judgement', {}), 'not-evaluated': c('Not evaluated', SUB) }
  const used = new Set(groups.flatMap(({ g }) => g.inputs.map((i) => i.fieldId)))
  const count = (test: (f: Field) => boolean) => project.fields.filter((f) => used.has(f.id) && test(f)).length
  const verification: Sheet = {
    name: 'Verification', widths: [50, 20, 100],
    rows: [
      [c('Verification status', TITLE)], [c('“Checked” is used only for what a named person compared. Agreement between two programs shows that the arithmetic is right, not that the drawing was read correctly.', SUB)], [],
      head(['Values used in the calculation', 'Number', 'Meaning'], [1]),
      ['Compared with the drawing by a person', c(count((f) => f.status === 'verified' && f.check?.basis !== 'assumption'), INT), 'A named person compared the value with the drawing'],
      ['Accepted by a person as an assumption', c(count((f) => f.status === 'verified' && f.check?.basis === 'assumption'), INT), 'A named person accepted a stated assumption. The drawing was not the basis'],
      ['Corrected, not checked', c(count((f) => f.status === 'corrected'), INT), 'Changed in the app and waiting for its own check'],
      ['Read by software only', c(count((f) => (f.status === 'extracted' || f.status === 'cross-checked') && !f.gapFill), INT), 'Read from the drawing file and tested by software'],
      ['In doubt', c(count((f) => !['verified', 'corrected', 'extracted', 'cross-checked'].includes(f.status) && !f.gapFill), INT), 'Two readings differ, or the association is not certain'],
      ['Assumed for a gap, not checked', c(count((f) => !!f.gapFill && f.status !== 'verified' && f.status !== 'corrected'), INT), 'The drawings do not give the value'],
      [],
      head(['Quantities', 'Number', 'Meaning'], [1]),
      ['Members in the estimate', c(estimate.members.length, INT), state.memberList ? `Member list confirmed by ${state.memberList.by}` : 'Nobody has yet compared the member list with the plan in the app'],
      ['Members approved', c(approved.size, INT), 'Approval is a quantity review, not structural design certification'],
      ['Approved with values not compared', c(accepted.size, INT), 'The person accepted these values without an individual check. They are not verified'],
      ['Questions open', c(questions.filter((q) => !isClosed(q)).length, INT), 'See the sheet Conflicts and review'],
      ['Reasons that stop final approval', c(blockers.length, INT), blockers.length ? 'This workbook is a draft' : 'None'],
      [],
      head(['Status of every value on record', 'Number', 'Meaning'], [1]),
      ...statusRows(state).map((r): Cell[] => [STATUS_NAME[r.status], c(r.values, INT), c(STATUS_MEANS[r.status], WRAP)]),
      [],
      head(['Checks inside the app', 'Result', 'Detail']),
      ...plausibility(state).map((k): Cell[] => [k.name, RESULT[k.result], c(k.detail, WRAP)]),
      ...(options.outside?.length ? [[], head(['Checks outside the app', 'Result', 'Detail']), ...options.outside.map((k): Cell[] => [c(k.name, WRAP), c(k.result, WRAP), c(k.detail, WRAP)])] : []),
    ],
  }

  // Reconciliation: this workbook, added up in several ways, against the app's own totals.
  const checks: Cell[][] = []
  const R0 = 4
  const compare = (name: string, f: string, v: number, app: number) => {
    const r = R0 + checks.length
    checks.push([name, { f, v, s: KG }, c(app, KG), { f: `${at(r, 1)}-${at(r, 2)}`, v: v - app, s: { format: '0.0000' } }, { f: `IF(ABS(${at(r, 3)})<0.005,"OK","CHECK")`, v: Math.abs(v - app) < 0.005 ? 'OK' : 'CHECK', s: { bold: true } }])
  }
  const total = estimate.total.knownKg
  compare('Total of all calculation lines', `SUM(${range(COL.kg)})`, total, total)
  compare('Total of the member sheets', kinds.map((k) => on(KIND_SHEET[k], at(3, DIA_AT + diameters.length, true))).join('+'), total, total)
  compare('Total by diameter', on('By diameter', at(DN + 1, totalCol, true)), total, total)
  compare('Calculated lines plus estimated lines', `${sumIfs([COL.basis, '"Calculated"'])}+${sumIfs([COL.basis, '"Estimated"'])}`, total, total)
  for (const k of kinds) compare(`${KIND_SHEET[k]}, from the calculation lines`, sumIfs([COL.category, `"${KIND_NAME[k]}"`]), estimate.byKind[k].knownKg, estimate.byKind[k].knownKg)
  for (const d of diameters) compare(`${d} mm bars, from the member sheets`, kinds.map((k) => on(KIND_SHEET[k], at(3, DIA_AT + diameters.indexOf(d), true))).join('+'), estimate.total.byDiameter[d], estimate.total.byDiameter[d])
  compare('Of which estimated', on('By diameter', at(DN + 1, totalCol + 1, true)), estimate.total.estimatedKg, estimate.total.estimatedKg)
  if (support.length) compare('Estimated lines, added up by how well they are supported', support.map((r) => sumIfs([SUPPORT_COLUMN, `"${SUPPORT_NAME[r.support]}"`])).join('+'), support.reduce((n, r) => n + r.kg, 0), estimate.total.estimatedKg)
  compare('Lines marked Unknown (number)', `COUNTIF(${range(COL.basis)},"Unknown")`, missing.length, missing.length)
  compare('Bar groups by diameter, with those of unknown diameter (number)', on('By diameter', at(GN + 2, 1, true)), groups.length, groups.length)
  compare('Bar groups without a quantity, by diameter (number)', on('By diameter', at(GN + 2, 3, true)), missing.length, missing.length)
  compare('kg on lines marked Unknown', sumIfs([COL.basis, '"Unknown"']), 0, 0)
  compare('Members listed (number)', kinds.map((k) => `COUNTA(${on(KIND_SHEET[k], `$A$6:$A$${5 + estimate.members.filter((m) => m.kind === k).length}`)})`).join('+'), estimate.members.length, estimate.members.length)
  const reconciliation: Sheet = {
    name: 'Reconciliation', widths: [48, 18, 18, 14, 12], freeze: { rows: 4, columns: 0 },
    rows: [[c('Reconciliation', TITLE)], [c('Left: worked out by this workbook. Right: fixed values from the app at the time of export. If a cell is edited here, the difference shows.', SUB)], [], head(['Check', 'This workbook', 'The app', 'Difference', 'Result'], [1, 2, 3]), ...checks],
  }

  const ACTION: Record<string, string> = { correct: 'Correction', verify: 'Check', 'cross-check': 'Automatic cross-check', 'set-aside': 'Set aside', link: 'Connection', approve: 'Approval', 'member-list': 'Member list', recheck: 'New calculator', question: 'Review question', undo: 'Undo', judge: 'Unusual quantity judged' }
  const history: Sheet = {
    name: 'Revision history', widths: [9, 22, 22, 22, 70, 14, 14], freeze: { rows: 4, columns: 0 },
    rows: [
      [c('Revision history', TITLE)], [c(`This workbook is a copy of revision ${state.revision}. Later changes in the app need a new export.`, SUB)], [],
      head(['Revision', 'Date (UTC)', 'By', 'Action', 'Reason', 'kg before', 'kg after'], [0, 5, 6]),
      ...(state.revisions.length ? state.revisions.map((r): Cell[] => [r.id, r.at.slice(0, 16).replace('T', ' '), r.by, ACTION[r.action] ?? r.action, c(r.about ? `${r.about}: ${r.reason}` : r.reason, WRAP), c(r.before.knownKg, KG), c(r.after.knownKg, KG)]) : [['No corrections or checks are recorded yet.']]),
    ],
  }

  // Summary: what a reader needs in the first minute.
  const S_HEAD = 12
  const final = !blockers.length && estimate.total.complete
  const guide: [string, string][] = [
    ...kinds.map((k): [string, string] => [KIND_SHEET[k], 'kg by diameter for each member, with what is incomplete']),
    ['By diameter', 'Totals for ordering, and the kg per metre used'], [CALC, 'The working of every quantity, as live formulas'], ['Drawing references', 'Sheet and PDF page of every value'], ['Drawings', 'The files that were read'],
    ['Assumptions', 'What we assumed, and how much steel uses it'], ['Missing quantities', 'Bar groups without a quantity, why, and what would settle each'], ['Conflicts and review', 'Open questions, other readings and their effect in kg'], ['Rules and standards', 'How bars are measured, and which clauses support it'],
    ['Verification', 'What has been checked, by whom or by what'], ['Reconciliation', 'The totals added up in several ways'], ['Revision history', 'Changes made in the app'],
  ]
  const fact = (name: string, value: Cell, text: string): Cell[] => [name, value, text]
  const fact2 = (name: Cell, value: Cell, text: string): Cell[] => [name, value, text]
  const summary: Sheet = {
    name: 'Summary', tab: INK, widths: [32, 14, ...diameters.map(() => 12), 14, 14, 14],
    rows: [
      [c('Reinforcement bill of quantities', TITLE)],
      [c(project.name, H2)],
      [c(`${project.synthetic ? 'Invented example data. ' : ''}Revision ${state.revision}, exported ${options.at.slice(0, 16).replace('T', ' ')} UTC. Calculator ${estimate.engineVersion}, rules ${RULESET_VERSION}.`, SUB)],
      [c(`Scope: ${kinds.map((k) => ({ footing: 'isolated footings', column: 'ground-floor columns from plinth to first floor', beam: 'beams at the slab over the ground floor' })[k]).join('; ')}. Reinforcement only, in kg; bar sizes in mm.`, SUB)],
      [c(final ? 'APPROVED' : `DRAFT, NOT APPROVED${estimate.total.complete ? '' : '. INCOMPLETE TOTAL'}`, { bold: true, size: 12, color: final ? '1C6A3C' : '9F1C1C' })],
      [c(final ? `All members and questions are settled in the app.${accepted.size ? ` ${accepted.size} of ${estimate.members.length} members hold values that were accepted without comparing them with the drawing.` : ''}${estimated.length ? ` ${estimated.length} bar ${estimated.length === 1 ? 'group rests' : 'groups rest'} on accepted assumptions and stay marked Estimated.` : ''}` : `${missing.length ? `${missing.length} of ${groups.length} bar groups ${missing.length === 1 ? 'has' : 'have'} no quantity. ` : ''}${((n) => `${n} ${n === 1 ? 'question is' : 'questions are'}`)(questions.filter((q) => !isClosed(q)).length)} open. The kg below is a provisional subtotal: the part that could be calculated.`, {})],
      [],
      fact('Bar groups calculated', c(groups.length - missing.length - estimated.length, INT), 'from values on the drawings'),
      fact2({ v: 'Bar groups estimated', link: on('Assumptions', 'A1'), s: LINK }, c(estimated.length, estimated.length ? { ...AMBER, ...INT, wrap: false } : INT), 'a stated assumption fills a gap; already inside the kg below'),
      fact2({ v: 'Bar groups unknown', link: on('Missing quantities', 'A1'), s: LINK }, c(missing.length, missing.length ? { ...RED, ...INT, wrap: false } : INT), 'not in any total, and not zero'),
      fact('Values compared by a person', c(count((f) => f.status === 'verified' && f.check?.basis !== 'assumption'), INT), `of ${used.size} values used; the others were read by software, corrected or assumed (see Verification)`),
      [],
      [...head(['kg by bar diameter', 'Members'], [1]), ...diameters.map((d): Rich => ({ v: d, s: { ...HEAD_NUM, format: BAR } })), ...head(['Total kg', 'Of which estimated', 'Unknown groups'], [0, 1, 2])],
      ...kinds.map((k, i): Cell[] => {
        const r = S_HEAD + 1 + i
        const own = missing.filter(({ m }) => m.kind === k).length
        return [
          { v: { footing: 'Isolated footings', column: 'Ground-floor columns', beam: 'Beams, slab over ground floor' }[k], link: on(KIND_SHEET[k], 'A1'), s: LINK }, c(estimate.members.filter((m) => m.kind === k).length, INT),
          ...diameters.map((d, n): Rich => ({ f: on(KIND_SHEET[k], at(3, DIA_AT + n, true)), v: estimate.byKind[k].byDiameter[d] ?? 0, s: { format: '#,##0.00;-#,##0.00;"–"' } })),
          { f: `SUM(${at(r, 2)}:${at(r, 1 + diameters.length)})`, v: estimate.byKind[k].knownKg, s: { ...KG, bold: true } }, { f: on(KIND_SHEET[k], at(3, DIA_AT + diameters.length + 1, true)), v: estimate.byKind[k].estimatedKg, s: KG }, c(own, own ? { ...RED, ...INT, wrap: false } : INT),
        ]
      }),
      [c(estimate.total.complete ? 'Total' : 'Provisional subtotal', TOTAL), ...[estimate.members.length, ...diameters.map((d) => estimate.total.byDiameter[d]), total, estimate.total.estimatedKg, missing.length].map((v, i, all): Rich => ({ f: `SUM(${at(S_HEAD + 1, 1 + i)}:${at(S_HEAD + kinds.length, 1 + i)})`, v, s: i === 0 || i === all.length - 1 ? { ...TOTAL, format: '#,##0' } : TOTAL }))],
      [{ f: `IF(COUNTIF(${on('Reconciliation', `$E$${R0 + 1}:$E$${R0 + checks.length}`)},"OK")=${checks.length},"Reconciliation: all ${checks.length} checks agree","Reconciliation: a check does not agree")`, v: `Reconciliation: all ${checks.length} checks agree`, s: SUB }],
      [],
      ...(support.length ? [
        [c('Estimated part, by how well it is supported', H2)],
        head(['Support', 'Bar groups', 'kg'], [1, 2]),
        ...support.map((r): Cell[] => [SUPPORT_NAME[r.support], c(r.groups, INT), { f: sumIfs([SUPPORT_COLUMN, `"${SUPPORT_NAME[r.support]}"`]), v: r.kg, s: KG }, SUPPORT_TEXT[r.support]]),
        [c('Already inside the total. Groups without a quantity are not here: their weight is unknown.', SUB)],
        [],
      ] : []),
      [c('Not in these totals', H2)],
      ...[...estimate.open, ...estimate.exclusions, ...gapsByCause(project).map((x) => `${x.groups} bar ${x.groups === 1 ? 'group' : 'groups'} without a quantity. ${GAP_NAME[x.cause]}: ${GAP_TEXT[x.cause].replace(/^The bars/, 'the bars').replace(/^The /, 'the ')}`), 'Concrete, formwork, binding wire, wastage and rolling margin'].map((t): Cell[] => [t]),
      [],
      [c('Sheets', H2)],
      ...guide.map(([name, text]): Cell[] => [{ v: name, link: on(name, 'A1'), s: LINK }, text]),
      [],
      [c(base ? 'Each “Open in the app” link opens the drawing place in the review app, in the browser that holds this project.' : 'To open an address such as #/evidence/… put it after the web address of the review app, in the browser that holds this project.', SUB)],
    ],
  }
  return [summary, ...memberSheets, byDiameter, calculations, values, drawings, assumptions, missingSheet, review, rules, verification, reconciliation, history]
}

export const boqFileName = (state: ReviewState) => `${state.project.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'BOQ'}-r${state.revision}-${finalBlockers(state).length ? 'draft' : 'approved'}.xlsx`
export const boqWorkbook = (state: ReviewState, options: ExportOptions) => writeXlsx(boqSheets(state, options), { title: `Reinforcement BOQ, ${state.project.name}` })
