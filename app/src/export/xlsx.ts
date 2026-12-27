// A small .xlsx writer: text, numbers, live formulas with their last value, styles, links, frozen headings and filters.
// An .xlsx file is a zip of XML parts, so no library is needed. Text is always written as text and can never become a formula.

export type Style = {
  bold?: boolean; size?: number; color?: string; fill?: string
  /** Excel number format, such as #,##0.00 */
  format?: string
  align?: 'left' | 'center' | 'right'; wrap?: boolean; underline?: boolean; border?: boolean
}
export type Rich = {
  v?: string | number | null
  /** Formula without the equals sign. `v` is its value now, for viewers that do not calculate. */
  f?: string
  s?: Style
  /** A place in this workbook, such as 'Rules'!A4. */
  link?: string
  /** A web address. Only http and https are written. */
  url?: string
}
export type Cell = string | number | null | Rich
export type Sheet = {
  name: string
  widths: number[]
  rows: Cell[][]
  /** Rows and columns that stay in view. */
  freeze?: { rows: number; columns: number }
  /** Range with a filter on its first row. */
  filter?: string
  /** Rows printed again on each page, 1-based. */
  repeat?: [first: number, last: number]
  tab?: string
}

export const columnName = (index: number): string => (index < 26 ? '' : columnName(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26))
/** Address of a cell, from zero-based row and column. */
export const at = (row: number, column: number, fixed = false) => (fixed ? `$${columnName(column)}$${row + 1}` : `${columnName(column)}${row + 1}`)
export const on = (sheet: string, address: string) => `'${sheet.replace(/'/g, "''")}'!${address}`

const MAX_TEXT = 32767
// Characters that XML 1.0 does not allow would make the file unreadable.
const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').slice(0, MAX_TEXT)
const escape = (text: string) => clean(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

function styleBook() {
  const fonts = ['<font><sz val="10"/><color rgb="FF15242B"/><name val="Calibri"/><family val="2"/></font>']
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
  const formats: string[] = []
  const cells = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="top"/></xf>']
  const known = new Map<string, number>([['{}', 0]])
  const place = (list: string[], xml: string) => { const i = list.indexOf(xml); return i >= 0 ? i : list.push(xml) - 1 }
  const id = (s: Style = {}): number => {
    const key = JSON.stringify(s)
    const had = known.get(key)
    if (had !== undefined) return had
    const font = place(fonts, `<font>${s.bold ? '<b/>' : ''}${s.underline ? '<u/>' : ''}<sz val="${s.size ?? 10}"/><color rgb="FF${s.color ?? '15242B'}"/><name val="Calibri"/><family val="2"/></font>`)
    const fill = s.fill ? place(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0
    const format = s.format ? 164 + place(formats, s.format) : 0
    const align = `<alignment vertical="top"${s.align ? ` horizontal="${s.align}"` : ''}${s.wrap ? ' wrapText="1"' : ''}/>`
    const index = cells.push(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${s.border ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`) - 1
    known.set(key, index)
    return index
  }
  const line = '<color rgb="FFD2DADD"/>'
  const xml = () => `${HEAD}<styleSheet xmlns="${MAIN}">${formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escape(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin">${line}</bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${cells.length}">${cells.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  return { id, xml }
}

function sheetXml(sheet: Sheet, style: (s?: Style) => number, first: boolean) {
  const links: string[] = []
  const web: string[] = []
  const rows = sheet.rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (cell === null) return ''
      const x: Rich = typeof cell === 'object' ? cell : { v: cell }
      const ref = at(r, c)
      if (x.link) links.push(`<hyperlink ref="${ref}" location="${escape(x.link)}"/>`)
      if (x.url && /^https?:\/\//.test(x.url)) { web.push(x.url); links.push(`<hyperlink ref="${ref}" r:id="rId${web.length}"/>`) }
      const s = style(x.s)
      const open = `<c r="${ref}"${s ? ` s="${s}"` : ''}`
      if (typeof x.v === 'number' && !Number.isFinite(x.v)) throw new Error(`${sheet.name} ${ref} is not a number`)
      if (x.f !== undefined) return `${open}${typeof x.v === 'string' ? ' t="str"' : ''}><f>${escape(x.f)}</f>${x.v == null ? '' : `<v>${typeof x.v === 'string' ? escape(x.v) : x.v}</v>`}</c>`
      if (x.v == null || x.v === '') return s ? `${open}/>` : ''
      return typeof x.v === 'number' ? `${open}><v>${x.v}</v></c>` : `${open} t="inlineStr"><is><t xml:space="preserve">${escape(x.v)}</t></is></c>`
    }).join('')
    return cells ? `<row r="${r + 1}">${cells}</row>` : ''
  }).join('')
  const { rows: down, columns: across } = sheet.freeze ?? { rows: 0, columns: 0 }
  const pane = down || across ? `<pane${across ? ` xSplit="${across}"` : ''}${down ? ` ySplit="${down}"` : ''} topLeftCell="${at(down, across)}" activePane="${down && across ? 'bottomRight' : down ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : ''
  const xml = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr>${sheet.tab ? `<tabColor rgb="FF${sheet.tab}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView${first ? ' tabSelected="1"' : ''} showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="13.8"/><cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>${sheet.filter ? `<autoFilter ref="${sheet.filter}"/>` : ''}${links.length ? `<hyperlinks>${links.join('')}</hyperlinks>` : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;A&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter></worksheet>`
  const relations = web.length ? `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${web.map((url, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/hyperlink" Target="${escape(url)}" TargetMode="External"/>`).join('')}</Relationships>` : null
  return { xml, relations }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of data) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const deflate = async (data: Uint8Array<ArrayBuffer>) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())

async function zip(parts: [name: string, text: string][]): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder()
  const files: Uint8Array[] = []
  const index: Uint8Array[] = []
  let offset = 0
  for (const [name, text] of parts) {
    const raw = encoder.encode(text)
    const body = await deflate(raw)
    const label = encoder.encode(name)
    // Shared by both headers: version 2.0, UTF-8 names, deflate, a fixed date (1 January 2026), checksum and sizes.
    const common = new DataView(new ArrayBuffer(26))
    const put = [[0, 20], [2, 0x0800], [4, 8], [6, 0], [8, ((2026 - 1980) << 9) | (1 << 5) | 1]] as const
    for (const [i, v] of put) common.setUint16(i, v, true)
    common.setUint32(10, crc32(raw), true); common.setUint32(14, body.length, true); common.setUint32(18, raw.length, true); common.setUint16(22, label.length, true)
    const local = new Uint8Array(30 + label.length)
    local.set([0x50, 0x4b, 3, 4]); local.set(new Uint8Array(common.buffer), 4); local.set(label, 30)
    const entry = new Uint8Array(46 + label.length)
    entry.set([0x50, 0x4b, 1, 2, 20, 0]); entry.set(new Uint8Array(common.buffer), 6); entry.set(label, 46)
    new DataView(entry.buffer).setUint32(42, offset, true)
    files.push(local, body); index.push(entry)
    offset += local.length + body.length
  }
  const size = index.reduce((n, e) => n + e.length, 0)
  const end = new Uint8Array(22)
  const view = new DataView(end.buffer)
  end.set([0x50, 0x4b, 5, 6])
  view.setUint16(8, parts.length, true); view.setUint16(10, parts.length, true); view.setUint32(12, size, true); view.setUint32(16, offset, true)
  const out = new Uint8Array(offset + size + end.length)
  let p = 0
  for (const part of [...files, ...index, end]) { out.set(part, p); p += part.length }
  return out
}

export async function writeXlsx(sheets: Sheet[], about: { title: string }): Promise<Uint8Array<ArrayBuffer>> {
  for (const s of sheets) if (!s.name || s.name.length > 31 || /[\\/?*[\]:]/.test(s.name)) throw new Error(`Not a sheet name: ${s.name}`)
  const style = styleBook()
  const made = sheets.map((s, i) => sheetXml(s, style.id, i === 0))
  const names = sheets.flatMap((s, i) => [
    ...(s.filter ? [`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${escape(on(s.name, s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')))}</definedName>`] : []),
    ...(s.repeat ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${escape(on(s.name, `$${s.repeat[0]}:$${s.repeat[1]}`))}</definedName>`] : []),
  ])
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(about.title)}</dc:title></cp:coreProperties>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names.length ? `<definedNames>${names.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', style.xml()],
    ...made.flatMap(({ xml, relations }, i): [string, string][] => [[`xl/worksheets/sheet${i + 1}.xml`, xml], ...(relations ? [[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, relations] as [string, string]] : [])]),
  ])
}
