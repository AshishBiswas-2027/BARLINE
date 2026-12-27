// Project file validator checks. Usage: node --experimental-strip-types scripts/test-project.mjs
import { readFileSync } from 'node:fs'
import { validateProject } from '../src/model/project.ts'
import { approvalBlockers } from '../src/review/state.ts'

const load = () => JSON.parse(readFileSync(new URL('../tests/fixtures/synthetic-project.json', import.meta.url), 'utf8'))
const field = (p, id) => p.fields.find((f) => f.id === id)

const cases = [
  ['fixture is valid', () => {}, null],
  ['wrong version', (p) => (p.version = 2), /version/],
  ['extracted value without a box', (p) => (field(p, 'type:A.width').evidence = []), /no evidence box/],
  ['zero standing in for unknown', (p) => (field(p, 'type:A.endBend').value = 0), /zero needs an explicit reading/],
  ['zero stated on the drawing', (p) => Object.assign(field(p, 'type:A.width'), { value: 0, readings: [{ method: 'vector', version: '1', raw: '0', value: 0 }] }), null],
  ['missing evidence without a reason', (p) => delete field(p, 'type:A.endBend').evidenceGap, /no reason given/],
  ['human value with a stated evidence gap', (p) => Object.assign(field(p, 'type:A.endBend'), { value: 75, status: 'corrected' }), null],
  ['unknown marked verified', (p) => (field(p, 'type:A.endBend').status = 'verified'), /cannot be verified/],
  ['unknown without an issue', (p) => delete field(p, 'type:A.endBend').issue, /needs an issue/],
  ['failed check accepted silently', (p) => (field(p, 'type:A.spacing').status = 'extracted'), /need review/],
  ['verified without a named check', (p) => (field(p, 'type:A.width').status = 'verified'), /named check/],
  ['old status name', (p) => (field(p, 'type:A.width').status = 'confirmed'), /unknown status/],
  ['repeated field name', (p) => p.fields.push({ ...field(p, 'type:A.width'), id: 'x' }), /already has a field/],
  ['malformed calculation rule', (p) => (p.groups[0].rule = { diameter: 'diameter' }), /invalid calculation rule/],
  ['dangling link', (p) => (p.links[0].to = 'C99'), /unknown member C99/],
  ['unknown link marked verified', (p) => (p.links[0].status = 'verified'), /cannot be verified/],
  ['duplicate ID', (p) => p.members.push({ ...p.members[0] }), /duplicate ID/],
  ['box on a missing page', (p) => (field(p, 'type:A.width').evidence[0].page = 9), /unknown page/],
  ['inverted box', (p) => field(p, 'type:A.width').evidence[0].rect.reverse(), /invalid evidence box/],
  ['override of a different field', (p) => (field(p, 'A4.spacing').overrides = 'type:A.width'), /invalid override/],
  ['not an object', () => 'replace', /not a project/],
]
let failures = 0
for (const [name, change, expected] of cases) {
  const project = load()
  const problems = validateProject(change(project) === 'replace' ? [] : project)
  const ok = expected ? problems.some((x) => expected.test(x)) : problems.length === 0
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : problems.join('; '))
}
// LIM-007: the machine-read width must block approval, as well as the doubtful and unknown fields.
const blockers = (id) => approvalBlockers(load(), id).map((b) => b.fieldId).filter(Boolean).join()
for (const [id, expected] of [['A1', 'type:A.width,type:A.spacing,type:A.endBend'], ['A4', 'type:A.width,type:A.endBend']]) {
  const ok = blockers(id) === expected
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', `approval blockers for ${id}`, ok ? '' : blockers(id))
}
process.exit(failures ? 1 : 0)
