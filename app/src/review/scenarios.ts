// What would the steel be under another reading or convention? Foundation for IMP-205. Works on copies; saves nothing.
import { calculate } from '../engine/calculate.ts'
import type { Field, Group, Project } from '../model/project.ts'

export type Scenario = { name: string; change: (project: Project) => Project }
export type Outcome = { name: string; knownKg: number; differenceKg: number; percent: number | null; complete: boolean; byDiameter: Record<string, number> }

export const changeFields = (test: (f: Field) => boolean, value: (f: Field) => number) => (p: Project): Project =>
  ({ ...p, fields: p.fields.map((f) => (test(f) && f.value !== null ? { ...f, value: value(f) } : f)) })
export const changeGroups = (test: (g: Group) => boolean, change: (g: Group) => Group) => (p: Project): Project =>
  ({ ...p, groups: p.groups.map((g) => (test(g) ? change(g) : g)) })

/** Each scenario alone against the present project. Effects overlap, so the differences must not be added together. */
export function compareScenarios(project: Project, scenarios: Scenario[]): Outcome[] {
  const base = calculate(project).total.knownKg
  return scenarios.map(({ name, change }) => {
    const { knownKg, complete, byDiameter } = calculate(change(project)).total
    return { name, knownKg, differenceKg: knownKg - base, percent: base > 0 ? ((knownKg - base) / base) * 100 : null, complete, byDiameter }
  })
}
