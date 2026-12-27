// Draws invented sheets as a real PDF and remembers where each value was written, so evidence boxes are always true.
import type { Box } from '../model/project.ts'

// Helvetica advance widths for ASCII 32 to 126, in thousandths of the font size.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const textWidth = (text: string, size: number) => ([...text].reduce((w, c) => w + (WIDTHS[c.charCodeAt(0) - 32] ?? 556), 0) * size) / 1000

export const SHEET = { width: 1190, height: 842 }

export class Sheet {
  ops: string[] = []
  source: string
  page: number
  /** Turned sheets are stored sideways with /Rotate 270, like many CAD exports. Drawing code stays upright. */
  turned: boolean
  constructor(source: string, page: number, turned = false) {
    this.source = source
    this.page = page
    this.turned = turned
  }
  line(x0: number, y0: number, x1: number, y1: number, w = 0.8, dash = '') {
    this.ops.push(`${w} w [${dash}] 0 d ${x0} ${y0} m ${x1} ${y1} l S`)
  }
  rect(x: number, y: number, w: number, h: number, line = 0.8) {
    this.ops.push(`${line} w [] 0 d ${x} ${y} ${w} ${h} re S`)
  }
  dot(x: number, y: number, r = 2.4) {
    this.ops.push(`${x - r} ${y - r} ${2 * r} ${2 * r} re f`)
  }
  text(x: number, y: number, text: string, size = 10) {
    this.ops.push(`BT /F1 ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`)
    return this.box(x - 2, y - size * 0.3, x + textWidth(text, size) + 2, y + size * 0.95)
  }
  box(x0: number, y0: number, x1: number, y1: number, role: Box['role'] = 'value'): Box {
    // Upright (X, Y) is stored at (Y, width - X) on a turned sheet.
    const rect: Box['rect'] = this.turned ? [y0, SHEET.width - x1, y1, SHEET.width - x0] : [x0, y0, x1, y1]
    return { source: this.source, page: this.page, rect, role }
  }
  /** Ruled table. Returns the box of each cell's text. */
  table(x: number, top: number, widths: number[], rows: string[][], rowHeight = 22): Box[][] {
    const total = widths.reduce((a, b) => a + b, 0)
    const bottom = top - rows.length * rowHeight
    for (let i = 0; i <= rows.length; i++) this.line(x, top - i * rowHeight, x + total, top - i * rowHeight, i < 2 ? 1.2 : 0.5)
    let edge = x
    for (const w of [0, ...widths]) this.line((edge += w), top, edge, bottom, 0.5)
    return rows.map((row, r) => {
      let cx = x
      return row.map((cell, c) => {
        const b = this.text(cx + 7, top - (r + 1) * rowHeight + 7, cell, 10)
        cx += widths[c]
        return b
      })
    })
  }
  frame(title: string, sheet: string) {
    this.rect(20, 20, 1150, 802, 1.6)
    this.rect(860, 20, 310, 74, 1.2)
    this.text(872, 72, title, 12)
    this.text(872, 52, 'INVENTED EXAMPLE - NOT A REAL PROJECT', 9)
    this.text(872, 32, `SHEET ${sheet}   REV R0   DIMENSIONS IN MM`, 9)
  }
}

export function toPdf(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
  const first = 4
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${sheets.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] /Count ${sheets.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...sheets.flatMap((s, i) => {
      const { width, height } = SHEET
      const stream = s.turned ? `0 -1 1 0 0 ${width} cm\n${s.ops.join('\n')}` : s.ops.join('\n')
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${s.turned ? `${height} ${width}` : `${width} ${height}`}] /Rotate ${s.turned ? 270 : 0} /Resources << /Font << /F1 3 0 R >> >> /Contents ${first + i * 2 + 1} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ]
    }),
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = objects.map((body, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
