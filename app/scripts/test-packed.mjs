// The private review file, opened as a file, from another folder, without a connection, in a fresh browser.
// Usage, from app/: node --experimental-strip-types scripts/test-packed.mjs                      synthetic: builds its own file
//                   node --experimental-strip-types scripts/test-packed.mjs <review.html> <a.pdf> <b.pdf> <project.json> [out.xlsx]   private: prints counts and yes/no only
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { browse } from './browser.mjs'
import { startReview } from '../src/review/state.ts'
import { reviewQueue } from '../src/review/queue.ts'
import { buildingDemo } from '../src/synthetic/demos.ts'

const python = '../.venv/Scripts/python.exe'
const args = process.argv.slice(2).map((a) => resolve(a)), real = args.length >= 4
const dir = mkdtempSync(join(tmpdir(), 'review elsewhere ')), at = (n) => join(dir, n)
let project, made = null
if (real) { copyFileSync(args[0], at('Review.html')); copyFileSync(args[1], at('a.pdf')); copyFileSync(args[2], at('b.pdf')); project = JSON.parse(readFileSync(args[3], 'utf8')) } else {
  const demo = buildingDemo(); project = demo.project
  project.sources.forEach((s, i) => { const bytes = demo.files[s.id]; s.sha256 = createHash('sha256').update(bytes).digest('hex'); writeFileSync(at(i ? 'a.pdf' : 'b.pdf'), bytes) })
  writeFileSync(at('project.json'), JSON.stringify(project))
  made = resolve(`../output/private-release/test-${process.pid}.html`)
  execFileSync(python, ['scripts/pack-review.py', at('project.json'), 'synthetic test', made]); copyFileSync(made, at('Review.html')); rmSync(made)
}
const b = await browse(null, { quiet: real, shots: real ? null : '../output/screens-p011h2', flags: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
const { check, until, has, run } = b
try {
  await b.open(pathToFileURL(at('Review.html')).href)
  await until(`!!document.querySelector('.welcome')`, 'the opening page')
  check('the file asks for both drawings in one step, and needs no other file', await run(`[...document.querySelectorAll('.pitch button.primary')].some((x) => x.innerText.trim() === 'Choose both PDFs')`))
  check('the estimate stays out of the page title and address', await run(`!location.search && document.title.startsWith('Barline')`)); await b.shot('70-packed-start')
  await b.pick('#file-all', at('b.pdf'), at('a.pdf'))
  await until(has('Recommended next'), 'the overview', 200)
  check('both drawings match and the review opens by itself', true)
  check('the figure on the opening page and the overview are drawn', await run(`document.querySelectorAll('.matrix tbody tr').length`) === new Set(project.members.map((m) => m.kind)).size); await b.shot('71-packed-overview')
  /** Which generic state the drawing is in: no page text, only known words of the app. */
  const state = () => run(`JSON.stringify({ regions: document.querySelectorAll('.region').length > 0, value: document.querySelectorAll('.region.value').length > 0, gate: document.querySelector('[data-gate]')?.dataset.gate ?? 'none', waiting: ['Loading', 'Drawing the', 'Opening', 'not available', 'not attached', 'could not', 'not the file'].filter((w) => [...document.querySelectorAll('.drawing .overlay')].some((o) => o.innerText.includes(w))) })`)
  // One marked question from each drawing: the value answered, the mark, and ink under it.
  const items = reviewQueue(startReview(project))
  const shown = []
  for (const s of project.sources) {
    const here = items.filter((i) => ['task', 'question', 'check', 'recheck'].includes(i.kind) && i.evidence.some((e) => e.role === 'value' && e.source === s.id))
    const first = [...here.filter((i) => i.evidence.every((e) => e.source === s.id)), ...here].slice(0, real ? 4 : 1)
    let good = 0
    for (const i of first) {
      await b.goTo(`#/evidence/${encodeURIComponent(i.id)}`)
      const mark = i.evidence.findIndex((e) => e.role === 'value' && e.source === s.id)
      await until(`!!document.querySelector('.panel h1')`, 'the question')
      // Choose the place on this drawing, if the question opened on the other one.
      await run(`(() => { document.querySelectorAll('details.places').forEach((d) => { d.open = true }); const c = document.querySelectorAll('.evidence .chip')[${mark}]; if (c && c.getAttribute('aria-pressed') !== 'true') c.click() })()`)
      await until(`document.querySelectorAll('.region.value').length > 0 && !document.querySelector('.drawing .overlay')`, 'the marked place', 250).catch(async (e) => { console.log('     state:', await state(), '| kind of item:', i.kind, '| marks:', i.evidence.length, '| console:', b.problems.length); throw e })
      // A large sheet is drawn in steps; look until the marked place has its ink.
      for (let n = 0; n < 60; n++) { if ((await b.ink()).some((x) => x > 0.01)) { good++; break } await b.sleep(100) }
    }
    shown.push([s.id, good, first.length])
  }
  check(`marks sit on printed ink on each drawing (${shown.map(([, g, n]) => `${g} of ${n}`).join(', ')})`, shown.length === project.sources.length && shown.every(([, g, n]) => n > 0 && g === n))
  // Zoom and keyboard on the drawing
  const zoom = () => run(`document.querySelector('.toolbar output')?.innerText`)
  const z0 = await zoom(); await run(`document.querySelector('.canvas').focus()`); await b.key('+'); await b.sleep(150)
  check('the drawing can be zoomed with the keyboard', (await zoom()) !== z0)
  await b.shot('72-packed-evidence')
  // Forms: a preview opens and is cancelled
  const inChecks = new Set(items.filter((i) => i.kind === 'check').flatMap((i) => i.tasks.map((t) => t.fieldId)))
  const editable = project.fields.find((f) => inChecks.has(f.id) && f.unit === 'mm' && typeof f.value === 'number' && f.name !== 'diameter' && f.evidence.some((e) => e.role === 'value'))
  await b.goTo(`#/evidence/${encodeURIComponent(editable.id)}`); await until(`!!document.querySelector('.panel h1')`)
  await run(`[...document.querySelectorAll('.panel button')].find((x) => /^Correct/.test(x.getAttribute('aria-label') ?? x.innerText))?.click()`)
  await until(`!!document.querySelector('#new-value') && !document.querySelector('[data-gate="loading"]')`, 'the correction form', 200).catch(async (e) => { console.log('     state:', await state(), '| in the queue as:', items.find((i) => i.id === editable.id || i.tasks.some((t) => t.fieldId === editable.id))?.kind ?? 'not', '| form open:', await run(`!!document.querySelector('#new-value')`), '| correct buttons:', await run(`[...document.querySelectorAll('.panel button')].filter((x) => /^Correct/.test(x.getAttribute('aria-label') ?? x.innerText)).length`)); throw e })
  if (await run(`document.querySelector('#new-value').tagName === 'INPUT'`)) {
    await b.type('#new-value', String(editable.value + 25)); await b.click('Preview change', '.panel'); await until(has('Preview of the correction'), 'the preview')
    const before = await run(`document.querySelector('[data-total]').innerText`); await b.click('Cancel', '.panel')
    check('a correction can be previewed and cancelled without a change', (await run(`document.querySelector('[data-total]').innerText`)) === before)
  }
  // Excel, made without a connection, against the project outside the browser
  await b.goTo('#/overview'); await until(has('Recommended next'))
  const file = await b.download(() => b.click('Download Excel', '#content'))
  const out = real && args[4] ? args[4] : at('out.xlsx'); if (real && args[4] && existsSync(out)) throw new Error('the workbook name is taken')
  writeFileSync(out, file.bytes); writeFileSync(at('p.json'), JSON.stringify({ project, revision: 0 }))
  execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/results.mjs', at('p.json'), at('r.json')])
  let text = ''; try { text = execFileSync(python, ['tests/check_workbook.py', out, at('r.json')], { encoding: 'utf8' }) } catch (e) { text = String(e.stdout) }
  check(`the workbook saved from the file equals the project (${text.split('\n').filter((l) => l.startsWith('PASS')).length} checks)`, /PASS/.test(text) && !/FAIL/.test(text))
  // Kept, or truthfully not kept
  const tabOnly = await run(`!!document.querySelector('.tab-only')`)
  await b.send('Page.reload'); await b.sleep(400); await until(tabOnly ? `!!document.querySelector('.welcome')` : has('Recommended next'), 'the review after a reload', 200)
  check(tabOnly ? 'the browser keeps nothing for a file, and the page says so' : 'the review is still there after a reload', true)
  await b.goTo(`#/evidence/${encodeURIComponent(items.find((i) => i.kind === 'check' && i.evidence.some((e) => e.role === 'value')).id)}`)
  if (!tabOnly) { await until(`document.querySelectorAll('.region').length > 0`, 'the drawing after a reload', 200); check('its drawings are still attached', true) }
  const outside = b.requests.filter((u) => !/^(file:|blob:|data:)/.test(u))
  check('no request left this computer', outside.length === 0, outside.slice(0, 3).join(' '))
  check('no page errors', b.problems.length === 0, b.problems.slice(0, 3).join(' | '))
  if (real) console.log('     messages in the console:', b.problems.length)
} catch (e) { check('the walk through the file finished', false, `${e.message} | console: ${b.problems.slice(0, 3).join(' | ')}`); if (real) console.log('     stopped at line', /test-packed\.mjs:(\d+)/.exec(e.stack ?? '')?.[1] ?? 'unknown') }
const r = await b.close()
rmSync(dir, { recursive: true, force: true })
console.log(`${r.passed} passed, ${r.failures} failed`)
process.exit(r.failures ? 1 : 0)
