// Units at the input boundary. Inside the engine every length is in mm and every mass in kg.

const MM_PER: Record<string, number> = { '': 1, mm: 1, cm: 10, m: 1000 }

/** "2000", "2000 mm", "200 cm" and "2 m" all give 2000. A bare number is mm, as on the drawings. Anything else gives null. */
export function parseMm(text: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*(mm|cm|m|)$/.exec(text.trim().toLowerCase())
  if (!m) return null
  // Clears binary noise such as 1.1 x 1000 = 1100.0000000000002.
  return Number((Number(m[1]) * MM_PER[m[2]]).toFixed(6))
}

/** Whole numbers only. */
export function parseCount(text: string): number | null {
  return /^\d+$/.test(text.trim()) ? Number(text) : null
}

/** Round for display or export only, never before adding. */
export function roundKg(kg: number, places = 2): number {
  const scale = 10 ** places
  return Math.round(kg * scale * (1 + Number.EPSILON)) / scale
}
