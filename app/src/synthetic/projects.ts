// Invented examples for tests and demonstrations. Nothing here comes from a real drawing.
import type { Box, Field, Group, Link, Member, Project } from '../model/project.ts'
import { closedTies, countedBars, crossLinks, footingBars, part } from '../engine/recipes.ts'

const box: Box = { source: 'S', page: 1, rect: [100, 150, 300, 250], role: 'value' }

/** One machine-read value per name. Names in `nos` are counts; the rest are mm. */
function fields(owner: string, values: Record<string, number>, nos: string[] = []): Field[] {
  return Object.entries(values).map(([name, value]): Field => ({
    id: `${owner}.${name}`, owner, name, unit: nos.includes(name) ? 'nos' : 'mm', value, evidence: [box],
    readings: [{ method: 'vector', version: '1', raw: String(value), value }], failedChecks: [], blocking: true, status: 'extracted',
  }))
}
const member = (id: string, kind: Member['kind'], typeId: string, place: string): Member => ({ id, kind, typeId, place, inScope: true, evidence: [box] })
const project = (name: string, rest: Pick<Project, 'types' | 'members' | 'groups' | 'fields' | 'links'>): Project => ({
  version: 1, name, synthetic: true,
  sources: [{ id: 'S', sha256: 'synthetic', fileName: 'synthetic.pdf', sheets: [{ page: 1, sheet: 'SYN-1', revision: 'R0' }, { page: 2, sheet: 'SYN-2', revision: 'R0' }] }],
  ...rest,
})

/** P008B section 7: four equal footings, of which A4 has its own spacing. */
export function footingExample(): Project {
  const own: Field = { ...fields('A4', { spacing: 125 })[0], overrides: 'type:A.spacing' }
  return project('Synthetic footings', {
    types: [{ id: 'type:A', kind: 'footing' }],
    members: ['A1', 'A2', 'A3', 'A4'].map((id, i) => member(id, 'footing', 'type:A', `${i + 1}/A`)),
    groups: [
      { id: 'type:A/along-length', owner: 'type:A', role: 'bottom bars along length', evidence: [box], rule: footingBars('length', 'straight') },
      { id: 'type:A/along-width', owner: 'type:A', role: 'bottom bars along width', evidence: [box], rule: footingBars('width', 'straight') },
    ],
    fields: [...fields('type:A', { width: 2000, length: 2000, cover: 50, diameter: 12, spacing: 150 }), own],
    links: [],
  })
}

/** One column with two bar sizes, zoned ties and links; two beams sharing continuous top bars. */
export function frameExample(): Project {
  const groups: Group[] = []
  const all: Field[] = []
  const group = (id: string, role: string, extra: Partial<Group>, values: Record<string, number> = {}) => {
    groups.push({ id, owner: id.split('/')[0], role, evidence: [box], ...extra })
    all.push(...fields(id, values, ['count', 'rings', 'links']))
  }

  all.push(...fields('type:C', { width: 300, depth: 500, cover: 40, height: 3000, endZone: 600, endSpacing: 100, midSpacing: 200, hook: 80, bendDeduction: 60 }))
  const columnZones = [
    { length: [part('endZone')], spacing: 'endSpacing' },
    { length: [part('height'), part('endZone', -2)], spacing: 'midSpacing' },
    { length: [part('endZone')], spacing: 'endSpacing' },
  ]
  const vertical = countedBars([part('height'), part('lap')], ['One lap per bar in this storey'])
  group('type:C/main20', 'corner bars', { rule: vertical }, { count: 4, diameter: 20, lap: 800 })
  group('type:C/main16', 'face bars', { rule: vertical }, { count: 4, diameter: 16, lap: 640 })
  group('type:C/ties', 'ties', { rule: closedTies(columnZones) }, { diameter: 8 })
  group('type:C/links', 'links', { rule: crossLinks('width', columnZones, 'links') }, { diameter: 8, links: 1, bendDeduction: 40 })

  const beamZones = [
    { length: [part('endZone')], spacing: 'endSpacing' },
    { length: [part('clearSpan'), part('firstStirrup', -2), part('endZone', -2)], spacing: 'midSpacing' },
    { length: [part('endZone')], spacing: 'endSpacing' },
  ]
  for (const [id, clearSpan] of [['B1', 4000], ['B2', 3000]] as const) {
    all.push(...fields(`type:${id}`, { width: 300, depth: 450, cover: 25, clearSpan, firstStirrup: 50, endZone: 800, endSpacing: 100, midSpacing: 200, hook: 80, bendDeduction: 60 }))
    group(`type:${id}/bottom`, 'bottom through bars', { rule: countedBars([part('clearSpan'), part('anchorage', 2)]) }, { count: 2, diameter: 16, anchorage: 300 })
    group(`type:${id}/stirrups`, 'stirrups', { rule: closedTies(beamZones, { perPosition: 'rings' }) }, { diameter: 8, rings: id === 'B1' ? 2 : 1 })
  }
  // The top bars run through both spans. B1 measures them; B2 only points to them.
  const top = countedBars([part('leftAnchorage'), part('clearSpan'), part('supportWidth'), part('clearSpan', 1, 'B2'), part('rightAnchorage')], ['No lap within the two spans'])
  group('B1/top', 'top through bars', { rule: top }, { count: 2, diameter: 16, leftAnchorage: 500, supportWidth: 300, rightAnchorage: 500 })
  group('B2/top', 'top through bars', { countedIn: 'B1/top' })
  const extra = countedBars([part('leftExtension'), part('supportWidth'), part('rightExtension')])
  group('B1/top-extra', 'extra top bars at right support', { rule: extra }, { count: 2, diameter: 20, leftExtension: 1000, supportWidth: 300, rightExtension: 750 })

  const link = (id: string, kind: Link['kind'], from: string, to: string | null): Link =>
    ({ id, kind, from, to, evidence: [], status: to ? 'extracted' : 'needs-review' })
  return project('Synthetic frame', {
    types: [{ id: 'type:C', kind: 'column' }, { id: 'type:B1', kind: 'beam' }, { id: 'type:B2', kind: 'beam' }],
    members: [member('C1', 'column', 'type:C', '2/A'), member('B1', 'beam', 'type:B1', 'A/1-2'), member('B2', 'beam', 'type:B2', 'A/2-3')],
    groups, fields: all,
    links: [link('B1/right', 'right-support', 'B1', 'C1'), link('B2/left', 'left-support', 'B2', 'C1'), link('B1/next', 'continues-into', 'B1', 'B2'), link('B1/left', 'left-support', 'B1', null)],
  })
}
