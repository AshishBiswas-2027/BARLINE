// The demonstration projects: the tested synthetic examples, tied to drawings made for them.
import type { Box, Field, Link, Project, Value } from '../model/project.ts'
import { parseNotation } from '../model/notation.ts'
import { buildQuestions, type QuestionSpec } from '../model/questions.ts'
import { buildFromSchedules, type Multiple } from '../model/schedules.ts'
import { footingExample, frameExample } from './projects.ts'
import { Sheet, toPdf } from './sheet.ts'

export type Demo = { project: Project; files: Record<string, Uint8Array<ArrayBuffer>> }

type Written = { raw: string; box: Box }
/** Re-points every field at the place its value is written on the drawing. Throws if one was forgotten. */
function anchor(project: Project, written: Record<string, Written>, changes: Record<string, Partial<Field>> = {}): Field[] {
  return project.fields.map((f) => {
    const at = written[f.id]
    if (!at) throw new Error(`the demonstration drawing does not show ${f.id}`)
    return { ...f, evidence: [at.box], readings: [{ method: 'vector', version: '1', raw: at.raw, value: f.value }], ...changes[f.id] }
  })
}
const spacingIn = (raw: string): Value => {
  const p = parseNotation(raw)
  if (!p.ok || p.bars[0].form !== 'spacing') throw new Error(`cannot read ${raw}`)
  return p.bars[0].spacingMm[0]
}
const sources = (id: string, names: string[]): Project['sources'] =>
  [{ id, sha256: 'pending', fileName: `${id}.pdf`, sheets: names.map((sheet, i) => ({ page: i + 1, sheet, revision: 'R0' })) }]

export function footingDemo(): Demo {
  const plan = new Sheet('SYN-F', 1)
  plan.frame('FOOTING LAYOUT AND SCHEDULE', 'SYN-F1')
  plan.text(60, 780, 'FOOTING LAYOUT PLAN', 14)
  plan.line(60, 560, 800, 560, 0.5, '14 4 3 4')
  plan.text(36, 556, 'A', 13)
  const members: Record<string, Box> = {}
  for (const [i, id] of ['A1', 'A2', 'A3', 'A4'].entries()) {
    const x = 130 + i * 190
    plan.line(x, 440, x, 720, 0.5, '14 4 3 4')
    plan.text(x - 4, 728, String(i + 1), 13)
    plan.rect(x - 50, 510, 100, 100, 1.4)
    plan.rect(x - 10, 550, 20, 20, 1.2)
    members[id] = plan.text(x - 46, 618, id, 12)
  }
  plan.text(60, 392, 'SCHEDULE OF FOOTINGS', 14)
  const rows = plan.table(60, 378, [80, 100, 100, 90, 190], [
    ['TYPE', 'WIDTH', 'LENGTH', 'COVER', 'BOTTOM BARS, BOTH WAYS'],
    ['A', '2000', '2000', '50', '12@100'],
    ['A4 ONLY', '2000', '2000', '50', '12@125'],
  ])
  plan.text(60, 270, 'NOTES', 12)
  const note = plan.text(60, 250, '1. WHERE THE TYPICAL SECTION DIFFERS, THE SCHEDULE GOVERNS.', 10)
  plan.text(60, 232, '2. BARS ARE STRAIGHT. COVER IS CLEAR COVER TO THE BAR.', 10)

  const section = new Sheet('SYN-F', 2, true)
  section.frame('TYPICAL FOOTING SECTION', 'SYN-F2')
  section.text(60, 780, 'TYPICAL SECTION THROUGH FOOTING TYPE A', 14)
  section.rect(260, 330, 560, 130, 1.6)
  section.line(480, 460, 480, 690, 1.4)
  section.line(600, 460, 600, 690, 1.4)
  section.line(280, 352, 800, 352, 2)
  for (let x = 300; x <= 780; x += 40) section.dot(x, 360)
  section.line(660, 352, 740, 270, 0.6)
  const bars = section.text(744, 262, '12@150 BOTH WAYS', 12)
  section.text(500, 700, 'COLUMN', 10)
  section.line(260, 300, 820, 300, 0.5)
  section.text(520, 306, '2000', 10)

  const base = footingExample()
  const [, a, a4] = rows
  const fields = anchor(base, {
    'type:A.width': { raw: '2000', box: a[1] }, 'type:A.length': { raw: '2000', box: a[2] }, 'type:A.cover': { raw: '50', box: a[3] },
    'type:A.diameter': { raw: '12@100', box: a[4] }, 'type:A.spacing': { raw: '12@150', box: bars }, 'A4.spacing': { raw: '12@125', box: a4[4] },
  }, {
    'type:A.spacing': {
      status: 'needs-review', issue: 'conflicting-readings', failedChecks: ['The schedule and the typical section give different spacings'],
      evidence: [a[4], bars, { ...note, role: 'context' }],
      readings: [{ method: 'vector', version: '1', raw: '12@100', value: spacingIn('12@100') }, { method: 'vector', version: '1', raw: '12@150', value: spacingIn('12@150') }],
    },
  })
  return {
    project: {
      ...base, name: 'Four footings', sources: sources('SYN-F', ['SYN-F1', 'SYN-F2']), fields,
      members: base.members.map((m) => ({ ...m, evidence: [members[m.id]] })),
      groups: base.groups.map((g) => ({ ...g, evidence: [a[4]] })),
    },
    files: { 'SYN-F': toPdf([plan, section]) },
  }
}

export function frameDemo(): Demo {
  const base = frameExample()
  const plan = new Sheet('SYN-B', 1)
  plan.frame('FRAMING PLAN AND COLUMN SCHEDULE', 'SYN-B1')
  plan.text(60, 780, 'FRAMING PLAN', 14)
  plan.line(60, 640, 780, 640, 0.5, '14 4 3 4')
  plan.text(36, 636, 'A', 13)
  const marks: Record<string, Box> = {}
  for (const [i, id] of ['C2', 'C1', 'C3'].entries()) {
    const x = 140 + [0, 320, 560][i]
    plan.line(x, 560, x, 730, 0.5, '14 4 3 4')
    plan.text(x - 4, 738, String(i + 1), 13)
    plan.rect(x - 14, 622, 28, 36, 1.4)
    marks[id] = plan.text(x + 18, 664, id, 12)
  }
  plan.line(154, 646, 446, 646, 1.2)
  plan.line(154, 634, 446, 634, 1.2)
  plan.line(474, 646, 686, 646, 1.2)
  plan.line(474, 634, 686, 634, 1.2)
  marks.B1 = plan.text(290, 614, 'B1', 12)
  marks.B2 = plan.text(572, 614, 'B2', 12)
  const written: Record<string, Written> = {}
  /** One labelled row per line. Each row may supply several fields. */
  const schedule = (sheet: Sheet, x: number, top: number, title: string, rows: [label: string, raw: string, ...fields: string[]][], widths = [210, 150]) => {
    sheet.text(x, top + 14, title, 13)
    const boxes = sheet.table(x, top, widths, [['ITEM', 'VALUE'], ...rows.map(([label, raw]) => [label, raw])])
    rows.forEach(([, raw, ...ids], i) => ids.forEach((id) => (written[id] = { raw, box: boxes[i + 1][1] })))
  }
  schedule(plan, 60, 510, 'COLUMN TYPE C - SECTION AND HEIGHT', [
    ['WIDTH', '300', 'type:C.width'], ['DEPTH', '500', 'type:C.depth'], ['CLEAR COVER TO TIE', '40', 'type:C.cover'], ['HEIGHT, PLINTH TO FIRST FLOOR', '3000', 'type:C.height'],
    ['TIE HOOK, EACH', '80', 'type:C.hook'], ['TIE BEND DEDUCTION, TOTAL', '60', 'type:C.bendDeduction'],
  ])
  schedule(plan, 470, 510, 'COLUMN TYPE C - BARS', [
    ['CORNER BARS', '4-20 TOR', 'type:C/main20.count', 'type:C/main20.diameter'], ['LAP, 20 MM BARS', '800', 'type:C/main20.lap'],
    ['FACE BARS', '4-16 TOR', 'type:C/main16.count', 'type:C/main16.diameter'], ['LAP, 16 MM BARS', '640', 'type:C/main16.lap'],
    ['TIES, END ZONES / MIDDLE', '8@100/200', 'type:C/ties.diameter', 'type:C.endSpacing', 'type:C.midSpacing'], ['END ZONE LENGTH', '600', 'type:C.endZone'],
    ['LINKS PER TIE SET', '1-8 TOR', 'type:C/links.links', 'type:C/links.diameter'], ['LINK BEND DEDUCTION, TOTAL', '40', 'type:C/links.bendDeduction'],
  ])

  const beams = new Sheet('SYN-B', 2, true)
  beams.frame('BEAM ELEVATION AND SCHEDULE', 'SYN-B2')
  beams.text(60, 790, 'ELEVATION OF BEAMS B1 AND B2', 14)
  beams.rect(130, 690, 860, 60, 1.4)
  for (const [x, id] of [[100, 'C2'], [600, 'C1'], [990, 'C3']] as const) {
    beams.line(x, 660, x, 770, 1.2)
    beams.line(x + 30, 660, x + 30, 770, 1.2)
    beams.text(x + 8, 646, id, 11)
  }
  beams.line(118, 740, 1002, 740, 2)
  beams.line(118, 700, 612, 700, 2)
  beams.line(618, 700, 1002, 700, 2)
  beams.line(480, 732, 740, 732, 2)
  beams.text(320, 716, 'B1', 12)
  beams.text(790, 716, 'B2', 12)
  const beamRows = (id: string, span: string, rings: string, anchorage: string): [string, string, ...string[]][] => [
    ['WIDTH', '300', `type:${id}.width`], ['DEPTH', '450', `type:${id}.depth`], ['CLEAR COVER TO STIRRUP', '25', `type:${id}.cover`], ['CLEAR SPAN', span, `type:${id}.clearSpan`],
    ['BOTTOM BARS', '2-16 TOR', `type:${id}/bottom.count`, `type:${id}/bottom.diameter`], ['BOTTOM ANCHORAGE, EACH END', anchorage, `type:${id}/bottom.anchorage`],
    ['STIRRUPS, ENDS / MIDDLE', '8@100/200', `type:${id}/stirrups.diameter`, `type:${id}.endSpacing`, `type:${id}.midSpacing`], ['END ZONE LENGTH', '800', `type:${id}.endZone`],
    ['FIRST STIRRUP FROM FACE', '50', `type:${id}.firstStirrup`], ['RINGS PER SET', rings, `type:${id}/stirrups.rings`], ['STIRRUP HOOK, EACH', '80', `type:${id}.hook`], ['BEND DEDUCTION, TOTAL', '60', `type:${id}.bendDeduction`],
  ]
  schedule(beams, 60, 590, 'BEAM B1', beamRows('B1', '4000', '2', '300'), [200, 120])
  schedule(beams, 420, 590, 'BEAM B2', beamRows('B2', '3000', '1', 'SEE DETAIL 5'), [200, 120])
  schedule(beams, 780, 590, 'TOP BARS', [
    ['THROUGH BARS, B1 AND B2', '2-16 TOR', 'B1/top.count', 'B1/top.diameter'], ['LEFT ANCHORAGE', '500', 'B1/top.leftAnchorage'], ['RIGHT ANCHORAGE', '500', 'B1/top.rightAnchorage'],
    ['SUPPORT WIDTH AT C1', '300', 'B1/top.supportWidth', 'B1/top-extra.supportWidth'], ['EXTRA BARS OVER C1', '2-20 TOR', 'B1/top-extra.count', 'B1/top-extra.diameter'],
    ['EXTRA, INTO B1', '1000', 'B1/top-extra.leftExtension'], ['EXTRA, INTO B2', '750', 'B1/top-extra.rightExtension'],
  ], [220, 100])

  const missing = 'type:B2/bottom.anchorage'
  const fields = anchor(base, written, {
    [missing]: { value: null, status: 'needs-review', issue: 'missing', failedChecks: ['Detail 5 is not on these sheets'], readings: [{ method: 'vector', version: '1', raw: 'SEE DETAIL 5', value: null }] },
  })
  const column = base.members[0]
  const place: Record<string, string> = { C2: '1/A', C1: '2/A', C3: '3/A' }
  const members = [...['C2', 'C1', 'C3'].map((id) => ({ ...column, id, place: place[id] })), ...base.members.slice(1)].map((m) => ({ ...m, evidence: [marks[m.id]] }))
  const at: Record<string, string[]> = { 'B1/right': ['B1', 'C1'], 'B2/left': ['B2', 'C1'], 'B1/next': ['B1', 'B2'], 'B1/left': ['B1'] }
  const links: Link[] = [...base.links.map((l) => ({ ...l, evidence: at[l.id].map((m) => marks[m]) })),
    { id: 'B2/right', kind: 'right-support', from: 'B2', to: 'C3', evidence: [marks.B2, marks.C3], status: 'extracted' }]
  return {
    project: {
      ...base, name: 'Columns and beams', sources: sources('SYN-B', ['SYN-B1', 'SYN-B2']), fields, members, links,
      groups: base.groups.map((g) => ({ ...g, evidence: [fields.find((f) => f.owner === (g.countedIn ?? g.id))!.evidence[0]] })),
    },
    files: { 'SYN-B': toPdf([plan, beams]) },
  }
}

/** The frame again, with the questions a real set of drawings leaves open: a gap, a conflict, an estimate and an engineer's decision. */
export function questionDemo(): Demo {
  const { project, files } = frameDemo()
  const fields = project.fields.map((f): Field => {
    const second = (value: number, raw: string): Partial<Field> => ({ status: 'needs-review', issue: 'conflicting-readings', failedChecks: ['A general note gives another value'], readings: [...f.readings, { method: 'text', version: '1', raw, value }] })
    if (f.id === 'type:C/main20.lap') return { ...f, ...second(1000, '50 D') }
    if (f.id === 'type:C/main16.lap') return { ...f, ...second(800, '50 D') }
    if (f.id === 'type:B1.clearSpan') return { ...f, ...second(4130, '4130') }
    if (f.id === 'type:B2.endZone') return {
      ...f, value: 800, status: 'needs-review', issue: 'assumption', evidence: f.evidence.map((b) => ({ ...b, role: 'context' })), evidenceGap: 'The end zone of B2 is not readable',
      gapFill: 'The end zone of B2 is not readable. The end zone of B1, the next span of the same size, is used', gapSupport: 'weak', failedChecks: ['Taken from B1'], readings: [{ method: 'derived', version: '1', raw: 'as B1', value: 800 }],
    }
    return f
  })
  const base: Project = { ...project, name: 'Questions on a frame', fields }
  const common = { confidence: { level: 'low', why: 'Two places read differently, and no rule on the sheets says which one governs' } } as const
  const specs: QuestionSpec[] = [
    { ...common, id: 'question:lap', origin: null, title: 'Lap length of the column bars', category: 'column laps', nature: 'engineer decision', question: 'Which lap applies to the columns?', interpretation: 'The lap of the column schedule is used.', assumption: 'One lap for each bar in the storey.', needsEngineer: true, status: 'CONFLICT',
      fields: [{ match: '^type:C/main.*lap$' }], pages: [{ source: 'SYN-B', page: 2, note: 'general note on laps' }], options: [{ label: 'The lap of the general note', reading: { match: '^type:C/main.*lap$', index: 1 } }, { label: 'No lap in this storey', scenario: 'no lap' }] },
    { ...common, id: 'question:anchorage', origin: null, title: 'Bottom anchorage of B2', category: 'anchorage', nature: 'missing information', question: 'How far do the bottom bars of B2 go into the supports?', interpretation: 'These bars are not counted.', assumption: null, confidence: { level: 'low', why: 'The schedule points to a detail that is not on these sheets' }, needsEngineer: false, status: 'MISSING_INFORMATION',
      fields: [{ match: '^type:B2/bottom\\.anchorage$' }], groups: [{ match: '^type:B2/bottom$', only: 'missing' }] },
    { ...common, id: 'question:zone', origin: null, title: 'End zone of the stirrups in B2', category: 'beam stirrups', nature: 'estimating assumption', question: 'How long is the end zone in B2?', interpretation: 'The end zone of B1 is used.', assumption: 'Both spans have the same size.', confidence: { level: 'medium', why: 'The spans are equal in size and stand side by side' }, needsEngineer: false, status: 'PROVISIONAL', fields: [{ match: 'endZone$', only: 'gap' }] },
    { ...common, id: 'question:span', origin: null, title: 'Two lengths for B1', category: 'beam spans', nature: 'drawing fact', question: 'Which clear span of B1 is right?', interpretation: 'The length in the beam schedule is used.', assumption: null, needsEngineer: false, status: 'CONFLICT', fields: [{ match: '^type:B1\\.clearSpan$' }], options: [{ label: 'Use the other printed length', reading: { match: '^type:B1\\.clearSpan$', index: 1 } }] },
  ]
  const noLap = (p: Project): Project => ({ ...p, groups: p.groups.map((g) => (g.id.startsWith('type:C/main') ? { ...g, rule: { ...g.rule!, cut: g.rule!.cut.filter((x) => x.input !== 'lap') } } : g)) })
  return { project: { ...base, questions: buildQuestions(base, specs, [{ name: 'no lap', change: noLap }]) }, files }
}

/** One question about several beams: each note is answered beside its own place. One length has no exact place on record. */
export function groupDemo(): Demo {
  const { project, files } = frameDemo()
  const open = (f: Field, raw: string): Field => ({ ...f, value: null, status: 'needs-review', issue: 'missing', failedChecks: ['The number of bars is not clear in this note'], readings: [{ method: 'vector', version: '1', raw, value: null }] })
  const fields = project.fields.map((f): Field => {
    if (f.id === 'type:B1/bottom.count' || f.id === 'type:B2/bottom.count') return open(f, '?-16 TOR')
    if (f.id === 'type:B2/bottom.anchorage') return { ...f, evidence: f.evidence.map((b) => ({ ...b, role: 'context' })), evidenceGap: 'The note points to a detail that is not on these sheets' }
    return f
  })
  const base: Project = { ...project, name: 'Bottom bars of two beams', fields }
  const specs: QuestionSpec[] = [{
    id: 'question:bottom', origin: null, title: 'Bottom bars of beams B1 and B2', category: 'beam bars', nature: 'missing information', question: 'How many bottom bars do beams B1 and B2 have?', interpretation: 'These bars are not counted.', assumption: null,
    confidence: { level: 'low', why: 'The size was read, but not the number of bars' }, needsEngineer: false, status: 'MISSING_INFORMATION', fields: [{ match: '^type:B[12]/bottom\\.(count|anchorage)$', only: 'unknown' }], groups: [{ match: '^type:B[12]/bottom$', only: 'missing' }],
  }]
  return { project: { ...base, questions: buildQuestions(base, specs, []) }, files }
}

/** Footings, columns and beams of one small invented building, on two drawings, with every kind of doubt the review handles. */
export function buildingDemo(): Demo {
  const a = footingDemo(), b = questionDemo(), group = groupDemo()
  const counts = new Map(group.project.fields.filter((f) => /bottom\.count$/.test(f.id)).map((f) => [f.id, f]))
  const base: Project = {
    ...b.project, name: 'Sample building', sources: [...a.project.sources, ...b.project.sources], types: [...a.project.types, ...b.project.types], members: [...a.project.members, ...b.project.members],
    groups: [...a.project.groups, ...b.project.groups], links: [...a.project.links, ...b.project.links], fields: [...a.project.fields, ...b.project.fields.map((f) => counts.get(f.id) ?? f)], questions: [],
  }
  const spec: QuestionSpec = {
    id: 'question:bottom', origin: null, title: 'Bottom bars of beams B1 and B2', category: 'beam bars', nature: 'missing information', question: 'How many bottom bars do beams B1 and B2 have?', interpretation: 'These bars are not counted.', assumption: null,
    confidence: { level: 'low', why: 'The size was read, but not the number of bars' }, needsEngineer: false, status: 'MISSING_INFORMATION', fields: [{ match: '^type:B[12]/bottom\\.count$', only: 'unknown' }], groups: [{ match: '^type:B[12]/bottom$', only: 'missing' }],
  }
  return { project: { ...base, questions: [...buildQuestions(base, [spec], []), ...b.project.questions!] }, files: { ...a.files, ...b.files } }
}

/** Columns whose inner ties are only drawn: the schedule gives how many there are, the cross-section shows where they run. */
export function tiesDemo(): Demo {
  const plan = new Sheet('SYN-T', 1)
  plan.frame('COLUMN LAYOUT AND SCHEDULE', 'SYN-T1')
  plan.text(60, 780, 'COLUMN LAYOUT PLAN', 14)
  plan.line(60, 660, 800, 660, 0.5, '14 4 3 4')
  const members = (['K1', 'K2', 'K3'] as const).map((id, i): Project['members'][number] => {
    const x = 160 + i * 240, typeId = i < 2 ? 'type:D' : 'type:E'
    plan.line(x, 590, x, 730, 0.5, '14 4 3 4')
    plan.text(x - 4, 738, String(i + 1), 13)
    plan.rect(x - 30, 648, 60, 24, 1.4)
    return { id, kind: 'column', typeId, place: `${i + 1}/A`, inScope: true, evidence: [plan.text(x + 36, 676, `${id} (${typeId.slice(5)})`, 12)] }
  })
  plan.text(60, 540, 'SCHEDULE OF COLUMNS', 14)
  const rows = plan.table(60, 526, [60, 110, 130, 190, 130], [
    ['TYPE', 'SIZE', 'MAIN BARS', 'TIES', 'SETS + LINKS'],
    ['D', '300x750', '4-20+10-16', '8 5@100+@200+5@100', '3+1'],
    ['E', '500 DIA', '8-16', '8@150', '2+1'],
  ])
  plan.text(60, 400, 'NOTES', 12)
  const note = (n: number, text: string) => plan.text(60, 400 - n * 20, `${n}. ${text}`, 10)
  const [cover, height, lap, hook, bend, sets] = [note(1, 'CLEAR COVER TO TIES 40'), note(2, 'PLINTH TO FIRST FLOOR 3200'), note(3, 'LAP 50 BAR DIAMETERS'), note(4, 'HOOK TAIL 10 BAR DIAMETERS, 75 MINIMUM'), note(5, 'INSIDE BEND RADIUS 2 BAR DIAMETERS'), note(6, 'ONE SET OF INNER TIES AT EVERY OUTER TIE')]

  const section = new Sheet('SYN-T', 2, true)
  section.frame('COLUMN CROSS-SECTIONS', 'SYN-T2')
  section.text(150, 700, 'CROSS-SECTION, COLUMN D', 14)
  section.rect(150, 440, 500, 200, 1.6)
  const [x, y] = [(i: number) => 180 + i * 88, (i: number) => 470 + i * 70]
  const ring = (x0: number, x1: number) => section.rect(x0 - 9, y(0) - 9, x1 - x0 + 18, y(2) - y(0) + 18, 1)
  section.rect(x(0) - 13, y(0) - 13, x(5) - x(0) + 26, y(2) - y(0) + 26, 1.2)
  ring(x(0), x(1)); ring(x(4), x(5))
  section.line(x(2), y(0) - 9, x(2), y(2) + 9, 1)
  for (let i = 0; i < 6; i++) for (const j of [0, 2]) section.dot(x(i), y(j), 4)
  for (const i of [0, 5]) section.dot(x(i), y(1), 4)
  section.text(360, 650, '750', 10)
  section.text(120, 535, '300', 10)
  const drawn: Box = { ...section.box(146, 436, 654, 644), purpose: 'Cross-section of column D' }

  const read = (id: string, box: Box, value: Value, raw = String(value)): Field => {
    const [owner, name] = id.split('.')
    return { id, owner, name, unit: name === 'innerTies' ? 'nos' : typeof value === 'number' ? 'mm' : 'text', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw, value }], failedChecks: [], blocking: true, status: 'extracted' }
  }
  const names = ['size', 'bars', 'rings', 'ringSets']
  const every = 'type:every column'
  const rule = (times: number, box: Box, atLeastMm?: number): Multiple => ({ choices: [{ times, source: 'general notes', ...(atLeastMm ? { atLeastMm } : {}) }], issue: 'assumption', evidence: [box], note: 'general notes' })
  const built = buildFromSchedules({
    name: 'Ties inside columns', sources: sources('SYN-T', ['SYN-T1', 'SYN-T2']), types: [{ id: 'type:D', kind: 'column' }, { id: 'type:E', kind: 'column' }], members,
    fields: ['D', 'E'].flatMap((t, r) => names.map((n, c) => read(`type:${t}.${n}`, rows[r + 1][c + 1], ['300x750', '4-20+10-16', '8 5@100+@200+5@100', '3+1', '500 DIA', '8-16', '8@150', '2+1'][r * 4 + c]))),
  }, [read(`${every}.cover`, cover, 40), read(`${every}.height`, height, 3200), read(`${every}.innerTies`, sets, 1)],
  { footingEnds: 'straight', columnCoverTo: 'tie', endZoneCounts: 'spaces', columnLap: rule(50, lap), hookTail: rule(10, hook, 75), bendRadius: rule(2, bend) })
  // The notes of this sheet settle laps, hooks and bends, so they are readings here and not assumptions.
  const fields = built.fields.map((f): Field => { if (f.owner !== every || f.issue !== 'assumption') return f; const { issue: _issue, evidenceGap: _gap, ...rest } = f; return { ...rest, status: 'extracted', failedChecks: [] } })
  const base: Project = { ...built, synthetic: true, fields }
  const common = { category: 'column ties', nature: 'missing information', assumption: null, needsEngineer: false, status: 'MISSING_INFORMATION', origin: null } as const
  const specs: QuestionSpec[] = [
    { ...common, id: 'question:ties-d', title: 'Inner ties of column D', question: 'How do the ties inside column D run?', interpretation: 'The schedule asks for 3 closed sets, outer tie included, and 1 link. Only the outer tie is counted so far.',
      confidence: { level: 'low', why: 'A number of ties gives no lengths. The cross-section shows which bars each tie goes round' }, fields: [{ match: '^type:D\\.ringSets$' }], groups: [{ match: '^type:D/', only: 'missing' }], boxes: [drawn] },
    { ...common, id: 'question:ties-e', title: 'Inner ties of the round column E', question: 'What do the inner ties of the round column E look like?', interpretation: 'The schedule asks for 2 closed sets, outer tie included, and 1 link. Only the round outer tie is counted.',
      confidence: { level: 'low', why: 'No cross-section of column E is on these sheets' }, fields: [{ match: '^type:E\\.ringSets$' }], groups: [{ match: '^type:E/', only: 'missing' }], pages: [{ source: 'SYN-T', page: 2, note: 'The cross-sections. Column E is not among them' }] },
  ]
  return { project: { ...base, questions: buildQuestions(base, specs, []) }, files: { 'SYN-T': toPdf([plan, section]) } }
}

export const DEMOS = {
  'demo-building': { title: 'Sample building', about: 'Footings, columns and beams on two drawings, with a conflict, missing notes, an estimate and a decision for the engineer.', make: buildingDemo },
  'demo-footings': { title: 'Four footings', about: 'Start here. Two sheets disagree about a bar spacing that three footings share.', make: footingDemo },
  'demo-frame': { title: 'Columns and beams', about: 'Three columns and two beams. One bar length and one support are missing.', make: frameDemo },
  'demo-questions': { title: 'Questions on a frame', about: 'The same frame with a conflict, a gap, an estimate and a decision for the engineer, each asked once with its effect.', make: questionDemo },
  'demo-group': { title: 'Bottom bars of two beams', about: 'One question about two beams. Each note is answered beside its own place on the drawing.', make: groupDemo },
  'demo-ties': { title: 'Ties inside columns', about: 'The schedule counts the ties, the cross-section shows how they run. One case can be measured, one cannot.', make: tiesDemo },
} as const
