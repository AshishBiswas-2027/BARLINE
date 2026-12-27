// Reads bar notation from schedules, such as 12@150 or 4-20 TOR. It never guesses: anything unclear is returned as a reason.
import type { Field, Reading } from './project.ts'

export type Bars =
  | { form: 'spacing'; diameterMm: number; spacingMm: number[] }
  | { form: 'count'; diameterMm: number; count: number }
export type Parsed =
  | { ok: true; bars: Bars[]; /** What the notation does not say but a calculation needs. */ missing: string[] }
  | { ok: false; kind: 'ambiguous' | 'unsupported'; reason: string }

const STEEL = String.raw`(?:\s*(?:MM|DIA|TOR|Ø))*`
const SPACED = new RegExp(String.raw`^[TYØ#]?\s*(\d+)${STEEL}\s*@\s*(\d+(?:\s*/\s*\d+)*)(?:\s*MM)?(?:\s*C\s*/\s*C)?$`)
const COUNTED = new RegExp(String.raw`^(\d+)\s*(?:-|NOS?\.?|X|(?=[TYØ#]))\s*[TYØ#]?\s*(\d+)${STEEL}$`)
/** The same typing guard as the calculator. */
const isDiameter = (d: number) => d >= 4 && d <= 50
const MIN_SPACING_MM = 40

export function parseNotation(text: string): Parsed {
  const clean = text.toUpperCase().replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim()
  const no = (kind: 'ambiguous' | 'unsupported', reason: string): Parsed => ({ ok: false, kind, reason })
  if (!clean) return no('unsupported', 'nothing to read')
  const bars: Bars[] = []
  const missing: string[] = []
  for (const part of clean.split(/\s*[+&,]\s*/)) {
    const spaced = SPACED.exec(part)
    const counted = COUNTED.exec(part)
    if (spaced) {
      const diameterMm = Number(spaced[1])
      const spacingMm = spaced[2].split('/').map(Number)
      if (!isDiameter(diameterMm)) return no('ambiguous', `${diameterMm} mm is not a possible bar diameter in “${part}”`)
      if (spacingMm.some((s) => s < MIN_SPACING_MM)) return no('ambiguous', `${spacingMm.join('/')} mm is too close for a spacing in “${part}”`)
      bars.push({ form: 'spacing', diameterMm, spacingMm })
      if (spacingMm.length > 1) missing.push('length of each spacing zone')
    } else if (counted) {
      const [count, diameterMm] = [Number(counted[1]), Number(counted[2])]
      if (!isDiameter(diameterMm)) return no('ambiguous', `“${part}” could be a number of bars or a spacing`)
      if (count === 0) return no('ambiguous', `“${part}” states no bars`)
      bars.push({ form: 'count', diameterMm, count })
    } else return no('unsupported', `“${part}” is not a supported notation`)
  }
  return { ok: true, bars, missing }
}

/** Where the numbers of one bar set go: the owner (type, member or group) and the input name for each number. */
export type Target = { owner: string; diameter: string; count?: string; spacing?: string[] }

/**
 * Turns one text reading into number fields, one target per bar set. The original notation, evidence and method travel
 * with every field, and none of them is verified. S3 uses this to map extracted schedules to bar groups.
 */
export function mapNotation(source: Field, targets: Target[]): { ok: true; fields: Field[]; missing: string[] } | { ok: false; kind: string; reason: string } {
  if (typeof source.value !== 'string') return { ok: false, kind: 'unsupported', reason: 'no notation was read' }
  const parsed = parseNotation(source.value)
  if (!parsed.ok) return parsed
  if (parsed.bars.length !== targets.length) return { ok: false, kind: 'ambiguous', reason: `${parsed.bars.length} bar sets written, ${targets.length} expected` }
  const from = source.readings.at(-1)
  const fields: Field[] = []
  for (const [i, bars] of parsed.bars.entries()) {
    const target = targets[i]
    const add = (name: string, unit: 'mm' | 'nos', value: number) => {
      const reading: Reading = { method: from?.method ?? 'derived', version: from?.version ?? '1', raw: from?.raw ?? String(source.value), value }
      fields.push({
        id: `${target.owner}.${name}`, owner: target.owner, name, unit, value, evidence: source.evidence, readings: [reading],
        failedChecks: source.failedChecks, blocking: true,
        status: source.status === 'extracted' || source.status === 'cross-checked' ? 'extracted' : 'needs-review',
        ...(source.issue ? { issue: source.issue } : {}), ...(source.evidenceGap ? { evidenceGap: source.evidenceGap } : {}),
      })
    }
    add(target.diameter, 'mm', bars.diameterMm)
    if (bars.form === 'count') {
      if (!target.count) return { ok: false, kind: 'ambiguous', reason: 'a number of bars is written where a spacing is expected' }
      add(target.count, 'nos', bars.count)
    } else {
      if (target.spacing?.length !== bars.spacingMm.length) return { ok: false, kind: 'ambiguous', reason: `${bars.spacingMm.length} spacings written, ${target.spacing?.length ?? 0} expected` }
      bars.spacingMm.forEach((s, z) => add(target.spacing![z], 'mm', s))
    }
  }
  return { ok: true, fields, missing: parsed.missing }
}

/** Turns a written size such as 2000x1500 into two length fields, in the order the schedule heading gives. */
export function mapSize(source: Field, owner: string, names: [string, string]): { ok: true; fields: Field[] } | { ok: false; reason: string } {
  const m = typeof source.value === 'string' ? /^(\d+)\s*[x×]\s*(\d+)$/i.exec(source.value.trim()) : null
  if (!m) return { ok: false, reason: source.value === null ? 'the size was not read' : 'the size is not two lengths' }
  return {
    ok: true,
    fields: names.map((name, i): Field => {
      const value = Number(m[i + 1])
      return { ...source, id: `${owner}.${name}`, owner, name, unit: 'mm', value, readings: source.readings.map((r) => ({ ...r, value })) }
    }),
  }
}

/** A round column is written with one size, for example 450 DIA. */
export function mapRoundSize(source: Field, owner: string): Field | null {
  const m = typeof source.value === 'string' ? /^(\d+)\s*(?:MM\s*)?DIA\.?$/i.exec(source.value.trim()) : null
  if (!m) return null
  const value = Number(m[1])
  return { ...source, id: `${owner}.sectionDiameter`, owner, name: 'sectionDiameter', unit: 'mm', value, readings: source.readings.map((r) => ({ ...r, value })) }
}
