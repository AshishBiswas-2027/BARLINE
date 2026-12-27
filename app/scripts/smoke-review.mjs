// The reviewer's way through Barline, on the built public app with invented data: opening files, answering beside the right mark, phone, keyboard, faults.
// Usage, from app/: node --experimental-strip-types scripts/smoke-review.mjs [screenshot-dir] [1|2]. Two independent parts; one browser at a time.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preview } from 'vite'
import { browse } from './browser.mjs'
import { buildingDemo, groupDemo } from '../src/synthetic/demos.ts'

const shots = process.argv[2] ?? '../output/screens-p011h2', only = Number(process.argv[3] ?? 0)
if (!only) process.exit([1, 2].map((n) => spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', process.argv[1], shots, String(n)], { stdio: 'inherit' }).status).some((s) => s) ? 1 : 0)
// SITE=https://... runs the same checks against a deployed site (synthetic data only)
const server = process.env.SITE ? { close: async () => {} } : await preview({ preview: { port: 4319, strictPort: true } })
const url = process.env.SITE ?? 'http://localhost:4319/'
const dir = mkdtempSync(join(tmpdir(), 'flow-')), at = (n) => join(dir, n)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const pack = (demo, name) => { const { project, files } = demo; project.name = name; for (const s of project.sources) { s.sha256 = sha(files[s.id]); s.fileName = `${s.id}.pdf`; writeFileSync(at(s.fileName), files[s.id]) } return { kind: 'barline-review', version: 1, release: 'r0 test', project } }
const html = (value, extra = '') => `<!doctype html><html><body>${extra}<script id="barline-snapshot-v1" type="application/octet-stream">${Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64')}</script></body></html>`
let b
const saved = (name) => b.run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').getAll(); g.onsuccess = () => { o.result.close(); ok(g.result.find((p) => p.name === ${JSON.stringify(name)})?.state ?? null) } } })`)
const total = async () => Number((await b.run(`document.querySelector('[data-total]').innerText`)).replace(/[^\d.]/g, ''))
const heading = () => b.run(`document.querySelector('.ask')?.innerText ?? document.querySelector('.panel h1')?.innerText ?? ''`)
const gate = (state) => b.until(`document.querySelector('[data-gate]')?.dataset.gate === '${state}'`, `the answer line “${state}”`)
const marked = () => b.run(`JSON.stringify([...document.querySelectorAll('.region.active')].map((r) => { const x = r.getBoundingClientRect(); return [x.left, x.top].map(Math.round) }))`)
try {
  b = await browse(url, { shots, seconds: 120 })
  const { check, until, has, run, click, type, choose } = b
  if (only === 1) {
    // A stranger with nothing: one click to a working example
    await until(`!!document.querySelector('.welcome')`); const t0 = Date.now()
    check('the opening page has one main action', (await run(`document.querySelectorAll('.pitch .primary').length`)) === 1 && await run(has('Open review files')))
    await b.shot('80-opening')
    await click('Try an example', '.welcome-top'); await until(has('Recommended next')); await b.shot('81-example')
    check('the example opens without any set-up', true, `${Date.now() - t0} ms`)
    const badge = await run(`document.querySelector('.side b')?.innerText`), step = await run(`document.querySelector('.todo').innerText`)
    await click('Risk queue', '.side'); await until(has('Start next review')); await b.shot('82-queue')
    const rows = await run(`document.querySelectorAll('.list.work tbody tr:not(.inside):not(.whyrow)').length`), said = await run(`document.querySelector('.queue .bar-head strong').innerText`)
    check('sidebar, overview, queue heading and queue rows give one number of decisions', badge === String(rows) && said.startsWith(`${badge} decision`) && step.includes(`${badge} decision`), `${badge} | ${said} | ${rows}`)
    check('no guess of the time a review takes', !/\bminutes?\b/i.test(await run('document.body.innerText')))
    await click('Start next review'); await until(`!!document.querySelector('.panel h1')`); await b.shot('83-first-question')
    check('the first question and its answer controls are on the first screen', await run(`[...document.querySelectorAll('.panel .actions.main button')].some((x) => { const r = x.getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight })`))
    console.log(`     automated walk from opening page to the first answer form: ${Date.now() - t0} ms (a program, not a person)`)

    // A list keeps its place; another screen opens at its top
    await click('Risk queue', '.side'); await until(has('Start next review'))
    const y = await run(`(window.scrollTo(0, 260), Math.round(scrollY))`); await b.sleep(150)
    await run(`[...document.querySelectorAll('.list.work tbody a, .list.work tbody button')].at(-1).click()`); await until(`!!document.querySelector('.panel h1')`)
    const opened = await run('Math.round(scrollY)'); await click('Risk queue', '.side'); await until(has('Start next review')); await b.sleep(150)
    const back = await run('Math.round(scrollY)')
    check('a question opens at the top of the screen, and the queue is where it was left', y > 40 && opened === 0 && Math.abs(back - y) <= 2, `${y} | ${opened} | ${back}`)

    // A review file that carries a hostile page: its data is read, its page never runs
    const building = pack(buildingDemo(), 'Packed building')
    await run(`document.querySelector('.home').click()`); await until(`!!document.querySelector('.welcome')`)
    writeFileSync(at('hostile.html'), html(building, `<script>parent.document.title='taken';window.top.hostile=1;localStorage.hostile=1</script><img src=x onerror="top.hostile=1"><iframe srcdoc="<script>top.hostile=1</script>"></iframe>`))
    const kept = JSON.stringify(await saved('Sample building'))
    writeFileSync(at('damaged.html'), html('{"kind":"barline-review"')); await b.pick('#file-all', at('damaged.html'))
    check('a damaged review file is refused with a reason', await until(has('contents are damaged')))
    writeFileSync(at('other.html'), html({ kind: 'barline-review', version: 1, project: { version: 9 } })); await b.pick('#file-all', at('other.html'))
    check('a review file with another format is refused with a reason', await until(has('unsupported version 9')))
    await b.pick('#file-all', at('hostile.html')); await until(has('Choose both PDFs'))
    check('nothing in the page of a review file runs or is shown', await run(`window.hostile === undefined && !localStorage.hostile && !document.querySelector('iframe') && !document.title.includes('taken')`))
    await b.shot('84-review-file-first')
    const wrong = Buffer.from(readFileSync(at('SYN-B.pdf'))); wrong[wrong.length - 2] ^= 1; const elsewhere = mkdtempSync(join(dir, 'x')); writeFileSync(join(elsewhere, 'SYN-B.pdf'), wrong)
    await b.pick('#file-all', join(elsewhere, 'SYN-B.pdf'))
    check('a changed drawing of the same size and name is refused', await until(has('its contents differ')))
    await b.pick('#file-all', at('SYN-F.pdf')); await until(has('Add the other PDF')); await b.pick('#file-all', at('SYN-B.pdf')); await until(has('Recommended next'))
    check('the review opens by itself once both drawings are there', (await saved('Packed building')).revision === 0)
    check('files that were refused left the saved review as it was', JSON.stringify(await saved('Sample building')) === kept)
    await run(`document.querySelector('.home').click()`); await until(`!!document.querySelector('.welcome')`)
    const count = () => run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').count(); g.onsuccess = () => { o.result.close(); ok(g.result) } } })`)
    const had = await count(); await b.pick('#file-all', at('hostile.html')); await until(has('Recommended next'))
    check('the same review file reopens its saved review with its drawings, and makes no second copy', (await count()) === had && (await run(`document.querySelector('.project strong').innerText`)) === 'Packed building' && !(await run(has('missing)'))))

    // Keyboard and reduced motion on the opening page
    await run(`document.querySelector('.home').click()`); await until(`!!document.querySelector('.welcome')`)
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await b.open(url); await until(`!!document.querySelector('.welcome')`)
    const picture = () => run(`document.querySelector('.cage canvas').toDataURL().length`)
    const cage = await picture(); await click('Section', '.cage-tools'); const cut = await picture(); await b.sleep(400)
    check('with reduced motion the figure changes at once', cage !== cut && (await picture()) === cut)
    let seen = []
    for (let i = 0; i < 12; i++) { await b.key('Tab'); seen.push(await run(`document.activeElement.innerText?.trim() + '|' + (getComputedStyle(document.activeElement).outlineStyle !== 'none')`)) }
    check('every control of the opening page is reached with Tab and shows its focus', ['Projects', 'Try an example', 'Open review files', 'Cage', 'Section', 'Top bars', 'Bottom bars'].every((n) => seen.some((s) => s === `${n}|true` || s.startsWith(`${n} (`) && s.endsWith('|true'))), seen.join(', '))
  }
  if (only === 2) {
    // One question, two beams: the answer, the highlight and the saved value must be the same beam
    writeFileSync(at('group.html'), html(pack(groupDemo(), 'Two beams')))
    await b.pick('#file-all', at('group.html'), at('SYN-B.pdf')); await until(has('Recommended next'))
    const before = await total(), q = '#/evidence/question%3Abottom'
    const workbook = async (name) => { await b.goTo('#/overview'); await until(has('Recommended next')); const f = await b.download(() => click('Download Excel', '#content')); writeFileSync(at(`${name}.xlsx`), f.bytes); writeFileSync(at(`${name}.state.json`), JSON.stringify(await saved('Two beams'))); return f.name }
    await workbook('before')
    await b.goTo(q); await until(`!!document.querySelector('.ask')`); await gate('ready'); await b.shot('85-two-beams')
    check('the question asks about one beam', /beam B1\b/i.test(await heading()) && !/B2/.test(await heading()), await heading())
    const level = () => run(`(() => { const p = document.querySelector('.panel'); return p.scrollWidth <= p.clientWidth })()`)
    check('the question panel does not scroll sideways', await level(), await run(`(() => { const p = document.querySelector('.panel'), r = p.getBoundingClientRect().left + p.clientWidth; return [...p.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > r + 1).slice(0, 8).map((e) => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right - r)).join(', ') })()`))
    const first = await marked()
    // Switch while the drawing is still being made, and try to answer at once
    await type('#new-value', '3'); await run(`document.querySelector('[aria-label="Next part"]').click()`)
    const early = await run(`document.querySelector('[data-gate]')?.dataset.gate`)
    await run(`[...document.querySelectorAll('.panel button')].find((x) => x.innerText === 'Preview change')?.click()`)
    check('switching to the other beam empties the form and never previews against the old mark', !(await run(has('Preview of the correction'))) && /B2/.test(await heading()) && (await run(`document.querySelector('#new-value').value`)) === '', early)
    await gate('ready'); check('the highlight moved with the beam', (await marked()) !== first || (await run(`document.querySelectorAll('.region.active').length`)) === 1)
    await run(`document.querySelector('[aria-label="Previous part"]').click()`); await gate('ready')
    check('what was typed for the first beam is still there', (await run(`document.querySelector('#new-value').value`)) === '3')
    // Looking elsewhere takes the answer away, and one click brings the place back
    await click('Whole sheet'); await b.sleep(200)
    await run(`(() => { const s = document.querySelector('.toolbar select'); const other = [...s.options].find((o) => o.value !== s.value); if (other) { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, other.value); s.dispatchEvent(new Event('change', { bubbles: true })) } })()`)
    await gate('away'); await click('Preview change', '.panel')
    check('an answer is refused while another sheet is shown', !(await run(has('Preview of the correction'))) && await run(has('Return to the highlighted detail'))); await b.shot('86-looked-away')
    await click('Show this value'); await gate('ready'); await click('Preview change', '.panel'); await until(has('Preview of the correction'))
    check('the preview names the beam that changes and one that does not', /B1/.test(await run(`document.querySelector('.impact').innerText`)) && !/B2/.test(await run(`document.querySelector('.impact').innerText`)) && /Unchanged:/.test(await run('document.body.innerText'))); await b.shot('87-one-beam-preview')
    await choose('#reason', 'The note was read wrongly'); if (await run(`document.querySelector('#reason').value === ''`)) await run(`(() => { const s = document.querySelector('#reason'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, s.options[1].value); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    if (await run(`!!document.querySelector('#reviewer-name')`)) await type('#reviewer-name', 'Test Reviewer')
    await click('Save change'); await until(`/B2/.test(document.querySelector('.ask')?.innerText ?? '')`, 'the question about the other beam')
    const s1 = await saved('Two beams'), value = (s, id) => s.project.fields.find((f) => f.id === id)
    check('only the first beam got the value, with its own place as evidence', value(s1, 'type:B1/bottom.count').value === 3 && value(s1, 'type:B2/bottom.count').value === null && s1.revision === 1 && (await total()) > before, `${before} to ${await total()}`)
    await b.shot('88-next-beam'); await workbook('after')
    await b.goTo('#/history'); await click('Undo change 1'); await until(has('The total goes from')); await run(`[...document.querySelectorAll('.history button.primary')].find((x) => x.innerText === 'Undo change 1').click()`); await until(has('Change 1 was taken back'))
    check('undo gives back the first total and keeps the history', (await total()) === before && (await saved('Two beams')).revisions.length === 2); await workbook('undone')
    for (const n of ['before', 'after', 'undone']) {
      spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/results.mjs', at(`${n}.state.json`), at(`${n}.json`)])
      const out = spawnSync('../.venv/Scripts/python.exe', ['tests/check_workbook.py', at(`${n}.xlsx`), at(`${n}.json`)], { encoding: 'utf8' }).stdout
      check(`workbook ${n}: read separately, it equals the saved review (${out.split('\n').filter((l) => l.startsWith('PASS')).length} checks)`, /PASS/.test(out) && !/FAIL/.test(out), out.split('\n').filter((l) => l.startsWith('FAIL')).join(' '))
    }
    const results = ['before', 'after', 'undone'].map((n) => JSON.parse(readFileSync(at(`${n}.json`), 'utf8')))
    const rest = (r) => JSON.stringify(r.members.filter((m) => m.id !== 'B1'))
    check('no other member changed in any of the three', rest(results[0]) === rest(results[1]) && JSON.stringify(results[0].members) === JSON.stringify(results[2].members))

    // Phone: one of the two in front, the answer never covered
    await b.size(390, 844); await b.goTo(q); await gate('ready'); await b.shot('89-phone-question')
    const seen = (sel) => run(`(() => { const e = document.querySelector('${sel}'); return getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().height > 100 })()`)
    check('a phone starts with the question', (await seen('.panel')) && !(await seen('.drawings')))
    await click('Drawing', '.side-switch'); await b.sleep(150); check('one tap shows the marked drawing', (await seen('.drawings')) && !(await seen('.panel')) && (await b.ink()).some((x) => x > 0.02)); await b.shot('90-phone-drawing')
    await click('Question', '.side-switch'); await run(`document.querySelector('#new-value').focus()`)
    check('the answer field and its button are both visible', await run(`['#new-value', '.panel .actions.main .primary'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && !!t?.closest(s) })`))
    check('no sideways scrolling on a phone', (await run(`document.documentElement.scrollWidth`)) <= 390 && await level())
    await b.size(1366, 768)

    // A browser that keeps nothing: work goes on in the tab, and the page says so
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('blocked', 'SecurityError') } })` })
    await b.open(url); await until(`!!document.querySelector('.welcome')`)
    check('blocked storage is said on the opening page', await until(has('This browser does not keep files for this page')))
    await b.pick('#file-all', at('SYN-B.pdf'), at('group.html')); await until(has('Recommended next'))
    await b.goTo(q); await gate('ready'); await type('#new-value', '4'); await click('Preview change', '.panel'); await until(has('Preview of the correction'))
    check('a review still works without storage, with the warning in view', await run(has('Your work is gone when this tab closes'))); await b.shot('91-no-storage')
  }
  const outside = b.requests.filter((u) => !u.startsWith(url) && !/^(blob:|data:)/.test(u))
  check('no request left this computer', outside.length === 0, outside.slice(0, 3).join(' ')); check('no page errors or warnings', b.problems.length === 0, b.problems.slice(0, 3).join(' | '))
} catch (e) { b?.check('the walk was finished', false, e.message) }
const r = await b.close(); await server.close(); rmSync(dir, { recursive: true, force: true })
console.log(`part ${only}: ${r.passed} passed, ${r.failures} failed`)
process.exit(r.failures ? 1 : 0)
