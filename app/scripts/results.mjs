// The calculator's result as plain data, for the separate checks in tests/. One format for every caller.
// Usage: node --experimental-strip-types scripts/results.mjs <project.json or saved review state> <out.json>
import { count } from './quiet.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { calculate } from '../src/engine/calculate.ts'

export const resultsOf = (project, estimate = calculate(project)) => ({
  engineVersion: estimate.engineVersion, massBasis: estimate.massBasis, total: estimate.total, byKind: estimate.byKind, open: estimate.open,
  members: estimate.members.map((m) => ({ id: m.memberId, type: project.members.find((x) => x.id === m.memberId).typeId, kg: m.knownKg, complete: m.complete, unresolved: m.unresolved,
    groups: m.groups.map(({ groupId, role, diameterMm, count: bars, cutLengthMm, totalLengthM, kgPerM, kg, estimated, steps }) => ({ groupId, role, diameterMm, bars, cutLengthMm, totalLengthM, kgPerM, kg, estimated, steps })) })),
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  // A saved review also gives its revision, so that a workbook of another revision is noticed.
  const result = { ...resultsOf(data.project ?? data), ...(data.project ? { revision: data.revision } : {}) }
  writeFileSync(process.argv[3], JSON.stringify(result))
  console.log('members', count(result.members))
}
