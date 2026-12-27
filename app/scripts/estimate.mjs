// Builds a private project from extracted schedules, calculates it with the app's own engine, and writes the results to a private folder.
// Usage: node --experimental-strip-types scripts/estimate.mjs <config.json>. The terminal shows counts and marks, never values.
import { count } from './quiet.mjs'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { calculate } from '../src/engine/calculate.ts'
import { nominalMassTable } from '../src/engine/steel.ts'
import { buildBeams, withBeams } from '../src/model/beams.ts'
import { buildFromSchedules, reconcileMembers } from '../src/model/schedules.ts'
import { issueOf, validateProject } from '../src/model/project.ts'
import { buildQuestions, unexplained } from '../src/model/questions.ts'
import { conventionScenarios } from '../src/review/conventions.ts'
import { compareScenarios } from '../src/review/scenarios.ts'
import { resultsOf } from './results.mjs'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const config = json(process.argv[2])
const shared = json(config.shared)
const parts = config.read.map(json)
const all = (key) => parts.flatMap((p) => p[key])
const wanted = (id) => !config.only || config.only.includes(id)
const uniqueTypes = [...new Map(all('types').map((t) => [t.id, t])).values()]
const read = { name: config.name, sources: shared.sources, types: uniqueTypes, members: all('members').filter((m) => wanted(m.typeId)), fields: all('fields') }
const { withoutPlace } = reconcileMembers({ ...read, types: read.types.filter((t) => wanted(t.id)) })
if (withoutPlace.length) console.log('schedule marks with no place on the plan:', withoutPlace.join(' '))
const build = (sections) => {
  let project = { ...buildFromSchedules(read, shared.fields, config.conventions, sections), massTable: nominalMassTable(config.massTableCheckedBy ?? null), supportSteel: config.supportSteel }
  if (!config.beams) return project
  // Beams are added to the finished footings and columns, which stay as they are.
  const beams = json(config.beams)
  return withBeams({ ...project, sources: project.sources.map((s) => ({ ...s, sheets: beams.sheets[s.id]?.sheets ?? s.sheets })) }, buildBeams(beams, beams.fields, config.conventions.beams))
}

const project = build(config.sections ? json(config.sections) : {})
// Notes about the values, never the values themselves: what kind of doubt it is, how well an assumption is supported, and a second printed place.
const supportFor = (text) => config.estimateClasses?.find((c) => c.starts.some((s) => text.startsWith(s)) || c.contains.some((s) => text.includes(s)))?.support ?? 'untestable'
// A text that no class names counts as untestable. A class that names no assumption is a mistake in the list (ISS-060).
const assumed = [...project.fields.flatMap((f) => (f.gapFill ? [f.gapFill] : [])), ...project.groups.flatMap((g) => (g.rule?.estimate ? [g.rule.estimate] : []))]
for (const c of config.estimateClasses ?? []) for (const [how, texts] of [['startsWith', c.starts], ['includes', c.contains]]) for (const s of texts) if (!assumed.some((t) => t[how](s))) throw new Error(`estimate class "${c.support}": no assumption matches one of its texts`)
const footings = new Set(project.types.filter((t) => t.kind === 'footing').map((t) => t.id))
project.fields = project.fields.map((f) => ({
  ...f,
  ...(f.issue ? { issue: issueOf(f) } : {}),
  ...(f.gapFill && config.estimateClasses ? { gapSupport: supportFor(f.gapFill) } : {}),
  // The reader adds the two dimensions of the plan as context only when both equal the size in the schedule.
  ...(footings.has(f.owner) && ['width', 'length'].includes(f.name) && f.status === 'extracted' && f.evidence.filter((b) => b.role === 'context').length >= 2 ? { agreesWith: 'The same size is printed beside the footing on the plan' } : {}),
}))
if (config.estimateClasses) project.groups = project.groups.map((g) => (g.rule?.estimate ? { ...g, rule: { ...g.rule, estimateSupport: supportFor(g.rule.estimate) } } : g))
// What each page looks like, so that the viewer can refuse to draw boxes on another version of it (extract/geometry.py).
const geometry = config.geometry ? json(config.geometry) : {}
project.sources = project.sources.map((s) => ({ ...s, sheets: s.sheets.map((sh) => ({ ...sh, ...(geometry[s.id]?.[sh.page] ? { geometry: geometry[s.id][sh.page] } : {}) })) }))
const problems = validateProject(project)
console.log('problems in the project file', count(problems), problems.slice(0, 5))
const estimate = calculate(project)
// Another reading of the drawn column sections, as a second section file.
const otherSections = (config.otherSections ?? []).map((s) => ({ name: s.name, change: () => build(json(s.file)) }))
const readings = [...conventionScenarios(project), ...otherSections]
const scenarios = compareScenarios(project, readings)
if (config.questions) {
  project.questions = buildQuestions(project, json(config.questions), readings)
  const wrong = validateProject(project)
  console.log('questions', count(project.questions), '| problems', count(wrong), wrong.slice(0, 5), '| groups without a mass or estimated that no question explains', count(unexplained(project)), unexplained(project).slice(0, 5))
}
// "Round down + 1" is a counting choice inside the engine, so its effect is worked out from the finished groups.
let fewer = 0
for (const m of estimate.members) for (const g of m.groups) if (g.kg !== null) {
  const extra = g.steps.filter((s) => s.quantity.startsWith('Spaces')).filter((s) => { const [a, b] = s.numbers.match(/[\d.]+/g).map(Number); return Math.abs(a / b - Math.round(a / b)) > 1e-9 }).length
  if (g.count) fewer += (g.kg / g.count) * extra
}
scenarios.push({ name: 'Spaces rounded down instead of up', knownKg: estimate.total.knownKg - fewer, differenceKg: -fewer, percent: estimate.total.knownKg ? (-fewer / estimate.total.knownKg) * 100 : null, complete: estimate.total.complete, byDiameter: {} })

mkdirSync(config.out, { recursive: true })
const save = (name, text) => writeFileSync(join(config.out, name), text)
save('project.json', JSON.stringify(project))
save('results.json', JSON.stringify({ ...resultsOf(project, estimate), scenarios }, null, 1))

const typeOf = new Map(project.members.map((m) => [m.id, m.typeId]))
const firsts = [...new Map(estimate.members.map((m) => [typeOf.get(m.memberId), m])).entries()]
const md = [`# ${config.name}: calculation breakdown`, '', 'PRIVATE. Provisional: no input has been checked by a person. One member of each type is shown; members of a type are equal.', '',
  `Engine ${estimate.engineVersion}. Mass: ${estimate.massBasis.name}, ${estimate.massBasis.verified ? 'checked' : 'not yet checked'}.`, '',
  `**Steel calculated so far: ${estimate.total.knownKg.toFixed(2)} kg** (${estimate.total.complete ? 'complete' : 'incomplete'})`, '', '| Bar mm | kg |', '|---:|---:|', ...Object.entries(estimate.total.byDiameter).map(([d, kg]) => `| ${d} | ${kg.toFixed(2)} |`), '',
  '## Other readings of the same drawings', '', 'Each row changes one thing. Do not add the rows together.', '', '| Change | kg | Difference kg | % |', '|---|---:|---:|---:|', ...scenarios.map((s) => `| ${s.name} | ${s.knownKg.toFixed(2)} | ${s.differenceKg.toFixed(2)} | ${s.percent?.toFixed(2) ?? ''} |`), '']
for (const [type, m] of firsts) {
  const n = estimate.members.filter((x) => typeOf.get(x.memberId) === type).length
  md.push(`## ${type.replace('type:', '')}: ${m.knownKg.toFixed(2)} kg each, ${n} ${n === 1 ? 'member' : 'members'}${m.complete ? '' : ' (incomplete)'}`, '')
  for (const g of m.groups) {
    md.push(`**${g.role}**${g.kg === null ? ': not calculated' : `: ${g.kg.toFixed(3)} kg`}`, '')
    if (g.steps.length) md.push('| Step | Formula | Numbers | Result |', '|---|---|---|---:|', ...g.steps.map((s) => `| ${s.quantity} | ${s.formula} | ${s.numbers} | ${Number(s.value.toFixed(4))} ${s.unit} |`), '')
    if (g.unresolved.length) md.push(...g.unresolved.map((u) => `- Missing: ${u.input}, ${u.reason}`), '')
  }
}
save('calculation_breakdown.md', md.join('\n'))

const unresolved = {}
for (const m of estimate.members) for (const g of m.groups) if (g.kg === null) (unresolved[g.role] ??= new Set()).add(typeOf.get(m.memberId).slice(5))
console.log('members', count(estimate.members), 'complete', count(estimate.members.filter((m) => m.complete)), 'groups', count(estimate.members.flatMap((m) => m.groups)), 'calculated', count(estimate.members.flatMap((m) => m.groups).filter((g) => g.kg !== null)), 'of these estimated', count(estimate.members.flatMap((m) => m.groups).filter((g) => g.kg !== null && g.estimated.length)))
for (const [role, types] of Object.entries(unresolved)) console.log('not calculated:', role, [...types].join(' '))
console.log('scenarios', count(scenarios), 'open project questions', count(estimate.open))
