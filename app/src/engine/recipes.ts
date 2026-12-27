// Ready-made calculation rules for common details. They name inputs; the values always come from fields.
// Cover here means clear cover to the outside of the bar being measured.
import type { BarRule, Part } from '../model/project.ts'

const part = (input: string, times = 1, of?: string): Part => (of ? { input, times, of } : { input, times })

/*
 * Bends, measured along the bar centre line (RUL-13 to RUL-15).
 * Sides are dimensioned to the outside of the bar. A bend with inside radius r in a bar of diameter d uses up (r + d) of
 * each straight side it joins, and adds an arc of angle × (r + d/2). bendRadius is r; hookTail is the straight part after
 * the bend. Both are inputs, because the drawing or the steel decides them.
 */
export type HookAngle = 90 | 135 | 180
type Times = { bendRadius: number; diameter: number }
const CORNER: Times = { bendRadius: Math.PI / 2 - 2, diameter: Math.PI / 4 - 2 }
const hookAt = (angle: HookAngle): Times => { const arc = (angle * Math.PI) / 180; return { bendRadius: arc - 1, diameter: arc / 2 - 1 } }
const bendParts = (bends: Times[]): Part[] => [
  part('bendRadius', bends.reduce((total, b) => total + b.bendRadius, 0)),
  part('diameter', bends.reduce((total, b) => total + b.diameter, 0)),
]
const RADIUS_NOTE = 'Measured along the bar centre line. bendRadius is the inside radius of every bend'
const TAIL_NOTE = 'hookTail is the straight length after the bend, not the whole hook'

/**
 * straight: no bends. bent: endBend is the extra length at each end, whatever way the drawing measures it.
 * right-angle: endLeg is the leg at each end, dimensioned to the outside of the bar.
 */
type Ends = 'straight' | 'bent' | 'right-angle'
const ENDS: Record<Ends, { cut: Part[]; note: string; ruleIds: string[] }> = {
  'straight': { cut: [], note: 'Straight bars: no bends or hooks', ruleIds: [] },
  'bent': { cut: [part('endBend', 2)], note: 'endBend is the extra length at each end, as measured by the drawing convention', ruleIds: [] },
  'right-angle': { cut: [part('endLeg', 2), ...bendParts([CORNER, CORNER])], note: `${RADIUS_NOTE}. endLeg is measured to the outside of the bar`, ruleIds: ['RUL-15'] },
}

/** Bars running along one plan dimension and spaced across the other. */
export function footingBars(along: 'length' | 'width', end: Ends): BarRule {
  const across = along === 'length' ? 'width' : 'length'
  const { cut, note, ruleIds } = ENDS[end]
  const side = [part(along), part('cover', -2)]
  return {
    diameter: 'diameter',
    count: { by: 'spacing', zones: [{ length: [part(across), part('cover', -2), part('diameter', -1)], spacing: 'spacing' }] },
    cut: [...side, ...cut],
    sides: [side],
    ruleIds: ['RUL-02', ...ruleIds],
    assumptions: ['The end bars sit at the clear cover on both edges', note],
  }
}

/** Longitudinal bars with a stated count. Name every length that applies, for example height + lap + anchorage. */
export function countedBars(cut: Part[], assumptions: string[] = []): BarRule {
  return { diameter: 'diameter', count: { by: 'number', input: 'count' }, cut, assumptions }
}

const HOOK_NOTE = 'hook is the whole hook allowance and bendDeduction the total for bends not already in it. Both are inputs, not standard values'
const ZONE_NOTE = 'Zones are laid end to end between the first and last tie; a shared boundary tie is counted once'

export type Zone = { length: Part[]; spacing: string }
/**
 * stated: the drawing gives a hook length and a total bend deduction (RUL-06, RUL-07).
 * along-bar: the drawing gives a straight tail and a bend radius (RUL-13, RUL-14). The two hook lengths are not the same thing.
 */
type Hooks = 'stated' | 'along-bar'
/**
 * What the drawing's cover is measured to. main-bar: the tie wraps outside the main bars, so its outside is one tie
 * diameter nearer the concrete face on each side. Ask; the two readings give different ties.
 */
export type CoverTo = 'tie' | 'main-bar'
export const COVER_NOTE: Record<CoverTo, string> = { 'tie': 'Cover is the clear cover to the outside of the tie', 'main-bar': 'Cover is the clear cover to the main bars; the tie lies outside them' }
const acrossSection = (side: string, coverTo: CoverTo) => [part(side), part('cover', -2), ...(coverTo === 'main-bar' ? [part('diameter', 2)] : [])]
const STATED = [part('hook', 2), part('bendDeduction', -1)]

/**
 * Closed rectangular ties or stirrups, measured on their outside dimensions. Along-bar hooks are both 135°.
 * size 'section': member width and depth less cover all round. size 'ring': the inputs ringWidth and ringDepth, outside
 * dimensions of an inner ring. size 'ring-inside': ringInsideWidth and ringInsideDepth, converted by adding two bar diameters.
 * perPosition: equal rings side by side, for example 2 for a 4-legged set.
 */
export function closedTies(zones: Zone[], options: { size?: 'section' | 'ring' | 'ring-inside'; perPosition?: string; hooks?: Hooks; coverTo?: CoverTo } = {}): BarRule {
  const { size = 'section', perPosition, hooks = 'stated', coverTo = 'tie' } = options
  const section = size === 'section'
  const inside = size === 'ring-inside'
  const ring = inside ? ['ringInsideWidth', 'ringInsideDepth'] : ['ringWidth', 'ringDepth']
  // Each outside side of an inside-dimensioned ring is one bar diameter longer at both ends: 2 diameters x 4 sides.
  const outline = section ? [part('width', 2), part('depth', 2), part('cover', -8), ...(coverTo === 'main-bar' ? [part('diameter', 8)] : [])] : [...ring.map((name) => part(name, 2)), ...(inside ? [part('diameter', 8)] : [])]
  const alongBar = [part('hookTail', 2), ...bendParts([CORNER, CORNER, CORNER, hookAt(135), hookAt(135)])]
  return {
    diameter: 'diameter',
    count: { by: 'spacing', zones },
    ...(perPosition ? { perPosition } : {}),
    cut: [...outline, ...(hooks === 'stated' ? STATED : alongBar)],
    sides: section ? [acrossSection('width', coverTo), acrossSection('depth', coverTo)] : ring.map((name) => [part(name)]),
    ruleIds: [hooks === 'stated' ? 'RUL-06' : 'RUL-13'],
    assumptions: [
      section ? COVER_NOTE[coverTo] : inside ? 'ringInsideWidth and ringInsideDepth are inside dimensions' : 'ringWidth and ringDepth are outside dimensions',
      ...(hooks === 'stated' ? [HOOK_NOTE] : [`${RADIUS_NOTE}. ${TAIL_NOTE}`, 'Both hooks are bent through 135°']), ZONE_NOTE,
    ],
  }
}

/** Ties of a round column: one full circle on the bar centre line, plus two 135° hooks. sectionDiameter is the size of the column. */
export function roundTies(zones: Zone[], options: { coverTo?: CoverTo } = {}): BarRule {
  const { coverTo = 'tie' } = options
  const across = acrossSection('sectionDiameter', coverTo)
  const hook: Times = { bendRadius: (135 * Math.PI) / 180, diameter: (135 * Math.PI) / 360 }
  return {
    diameter: 'diameter',
    count: { by: 'spacing', zones },
    cut: [...across.map((p) => ({ ...p, times: p.times * Math.PI })), part('diameter', -Math.PI), part('hookTail', 2), ...bendParts([hook, hook])],
    sides: [across],
    ruleIds: ['RUL-23'],
    assumptions: [COVER_NOTE[coverTo], `${RADIUS_NOTE}. ${TAIL_NOTE}`, 'The circle closes without an overlap, and both hooks are bent through 135°', ZONE_NOTE],
  }
}

/**
 * Supplementary links: one leg across the section. `angles` applies to along-bar hooks only.
 * sectionDiameter: a link through the centre of a round column, round two opposite main bars, so its leg is the diameter less the covers.
 */
export function crossLinks(across: 'width' | 'depth' | 'sectionDiameter', zones: Zone[], perPosition: string, angles?: [HookAngle, HookAngle], coverTo: CoverTo = 'tie'): BarRule {
  const side = acrossSection(across, coverTo)
  return {
    diameter: 'diameter',
    count: { by: 'spacing', zones },
    perPosition,
    cut: [...side, ...(angles ? [part('hookTail', 2), ...bendParts(angles.map(hookAt))] : STATED)],
    sides: [side],
    ruleIds: [angles ? 'RUL-14' : 'RUL-07'],
    assumptions: [
      coverTo === 'tie' ? 'Links reach the clear cover on both faces' : COVER_NOTE['main-bar'],
      ...(angles ? [`${RADIUS_NOTE}. ${TAIL_NOTE}`, `Hooks are bent through ${angles[0]}° and ${angles[1]}°`] : [HOOK_NOTE]), ZONE_NOTE,
    ],
  }
}

export { part }
