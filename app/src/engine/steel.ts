// Nominal mass per metre for real projects. Public facts only; nothing here comes from a project drawing.
import type { MassTable } from '../model/project.ts'

/** Mass of 1 mm² of steel over 1 m, in kg. The value IS 1786:2008 clause 7.2.1 uses. */
export const STEEL_KG_PER_MM2_M = 0.00785

/** REF-01, read from the page image and compared with SP 34 Table C-2 and with diameter × density. */
const IS1786_TABLE1: Record<string, number> = {
  4: 0.099, 5: 0.154, 6: 0.222, 8: 0.395, 10: 0.617, 12: 0.888, 16: 1.58, 20: 2.47, 25: 3.85, 28: 4.83, 32: 6.31, 36: 7.99, 40: 9.86,
}

/** `checkedBy` stays null until a named person has compared the table with the standard; until then it blocks approval. */
export const nominalMassTable = (checkedBy: string | null = null): MassTable => ({ source: 'IS 1786:2008, Table 1', checkedBy, kgPerM: { ...IS1786_TABLE1 } })

/** Three-figure rounding moves a true value by under 0.6 percent, so more than 2 percent is a typing or reading error. */
const MASS_TOLERANCE = 0.02
export const plausibleMass = (diameterMm: number, kgPerM: number) => {
  const expected = (Math.PI / 4) * diameterMm ** 2 * STEEL_KG_PER_MM2_M
  return Math.abs(kgPerM / expected - 1) <= MASS_TOLERANCE
}
