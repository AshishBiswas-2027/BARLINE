// Blocks private numbers from the terminal, where an AI service can read them. Import this first in every script that opens private files.
// Default is to hide: any number is masked unless count() did the counting. Marks such as F9 stay readable.
const OPEN = '\u0002', CLOSE = '\u0003'
/** How many things there are: members, tests, problems. Takes the things (array, Set or Map), never a number: a number handed over stays hidden, so a size or weight cannot be shown by mistake (ISS-035). */
export const count = (items) => { const n = Array.isArray(items) ? items.length : items instanceof Set || items instanceof Map ? items.size : null; return n === null ? '#' : `${OPEN}${n}${CLOSE}` }
export const mask = (text) => String(text).split(/(\u0002[^\u0003]*\u0003)/).map((part) => (part.startsWith(OPEN) ? part.slice(1, -1) : part.replace(/(?<![A-Za-z\d.-])\d[\d.,]*/g, '#').replace(/(?<=[@x×+/=-])\d[\d.,]*/g, '#'))).join('')
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream)
  stream.write = (chunk, ...rest) => write(mask(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')), ...rest)
}
process.on('uncaughtException', (e) => { process.stderr.write(`${e?.stack ?? e}\n`); process.exit(1) })
