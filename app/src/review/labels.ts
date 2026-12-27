// Plain names for the inputs and owners the project file stores by ID.
import type { Project } from '../model/project.ts'

const NAMES: Record<string, string> = {
  diameter: 'Bar diameter', spacing: 'Bar spacing', count: 'Number of bars', cover: 'Clear cover', lap: 'Lap length', links: 'Links per set', rings: 'Rings per set', hook: 'Whole hook allowance, each', ringWidth: 'Inner tie width, outside', ringDepth: 'Inner tie depth, outside', ringInsideWidth: 'Inner tie width, inside', ringInsideDepth: 'Inner tie depth, inside',
  hookTail: 'Straight hook tail, each', bendRadius: 'Inside bend radius', endLeg: 'End leg, outside', height: 'Storey height', ringSets: 'Tie sets and links', bendDeduction: 'Bend deduction, total', endZone: 'End zone length', endSpacing: 'Spacing in end zones', midSpacing: 'Spacing in middle zone', firstStirrup: 'First stirrup from face', stirrupsDiameter: 'Stirrup diameter', stirrupsInnerLegs: 'Inner stirrup legs, each position',
  anchorage: 'Anchorage beyond the support face', clearSpan: 'Clear span', sectionDiameter: 'Column diameter', startCutoff: 'Start of the bar, from the support centre', endCutoff: 'End of the bar, from the support centre', secondZone: 'Second zone length', secondSpacing: 'Spacing in second zones', leftSupportWidth: 'Width of the left support', rightSupportWidth: 'Width of the right support',
}
export const spaced = (name: string) => name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
/** Values that depend on the bar size carry it in the name, for example lap16. */
const SIZED = /^(bendRadius|hookTail|lap|anchorage)(\d+)$/
export const label = (name: string): string => {
  const sized = SIZED.exec(name)
  return sized ? `${label(sized[1])}, ${sized[2]} mm bars` : NAMES[name] ?? spaced(name).replace(/^./, (c) => c.toUpperCase())
}
/** Formulas name inputs as stored, such as clearSpan. */
export const plainFormula = (text: string) => text.replace(/\b[a-z]+(?:[A-Z][a-z]+)+(?=\d*\b)/g, spaced)

const bare = (typeId: string) => typeId.replace(/^type:/, '')
export function ownerLabel(project: Project, owner: string): string {
  const type = project.types.find((t) => t.id === owner)
  if (type && project.types.some((t) => t.common === owner)) return `every ${type.kind} type`
  if (type) return type.kind === 'grid' ? `grid ${bare(owner)}` : `${type.kind} type ${bare(owner)}`
  const group = project.groups.find((g) => g.id === owner)
  return group ? `${group.role} of ${ownerLabel(project, group.owner)}` : owner
}
export function groupLabel(project: Project, owner: string): string {
  const type = project.types.find((t) => t.id === owner)
  const text = type ? `${ownerLabel(project, owner)}, sizes and spacing` : ownerLabel(project, owner)
  return text.replace(/^./, (c) => c.toUpperCase())
}
