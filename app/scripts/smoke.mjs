// Drives the built app in headless Edge with synthetic data. Usage: node scripts/smoke.mjs <screenshot-dir> [part]
// Six independent parts, each in a browser of its own: 1 first use, corrections, missing value; 2 questions, export, undo, sizes;
// 3 ties and queue; 4 files and approval; 5 the whole journey through all screens;
// 6 every screen at four sizes. Without a part they run one after another, so that memory is free again in between.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { freemem, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { preview } from 'vite'

const only = Number(process.argv[3] ?? 0)
if (!only) {
  const bad = [1, 2, 3, 4, 5, 6].filter((n) => spawnSync(process.execPath, [process.argv[1], process.argv[2] ?? '../output/screens', String(n)], { stdio: 'inherit' }).status !== 0)
  console.log(bad.length ? `parts that failed: ${bad.join(', ')}` : 'all six parts passed')
  process.exit(bad.length ? 1 : 0)
}
const part = (n) => n === only
const shots = resolve(process.argv[2] ?? '../output/screens')
const books = join(shots, 'workbooks')
mkdirSync(books, { recursive: true })
// SITE=https://... runs the same checks against a deployed site (synthetic data only)
const server = process.env.SITE ? { close: async () => {} } : await preview({ preview: { port: 4317, strictPort: true } })
const url = process.env.SITE ?? 'http://localhost:4317/'
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync)
const profile = mkdtempSync(join(tmpdir(), 'smoke-'))
const browser = spawn(edge, ['--headless=new',
  // Windows can treat a headless window as covered, which stops animation frames and with them PDF drawing.
  '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank'])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
let clicks = 0
const started = Date.now()
const check = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok && !detail ? '' : `  [${detail}]`}`) }

const watchdog = setTimeout(() => { console.log('FAIL  stopped after 150 s'); browser.kill(); process.exit(1) }, 150_000)

try {
  let target
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(150)
    target = await fetch('http://127.0.0.1:9333/json').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null)
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const pending = new Map()
  const problems = []
  const outside = []
  /** Every download the browser reports: its own ID, the name the page gave it, and how it ended. */
  const files = new Map()
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) { pending.get(m.id)?.(m.result ?? m); pending.delete(m.id) }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
    else if (/\.downloadWillBegin$/.test(m.method)) files.set(m.params.guid, { ...files.get(m.params.guid), name: m.params.suggestedFilename })
    else if (/\.downloadProgress$/.test(m.method) && m.params.state !== 'inProgress') files.set(m.params.guid, { ...files.get(m.params.guid), ended: m.params.state })
    else if (m.method === 'Network.requestWillBeSent' && !m.params.request.url.startsWith(url) && !/^(blob:|data:)/.test(m.params.request.url)) outside.push(m.params.request.url)
  }
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(`${expression.slice(0, 120)}: ${r.exceptionDetails.exception?.description}`)
    return r.result.value
  }
  /** After several missing things the rest of a part only repeats the first fault, slowly. */
  let lost = 0
  const until = async (expression, what = expression) => {
    for (let i = 0; i < 60; i++) { if (await run(expression)) return true; await sleep(60) }
    if (++lost > 3) throw new Error(`stopped: four things in a row did not appear, the last was ${what}`)
    check(`waited for ${what}`, false, (await run('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 260))
    return false
  }
  /** For a step that must cause one kind of message. That step has to cause it, and any other message still fails, here or at the end. */
  const expecting = async (what, pattern, step) => {
    const from = problems.length
    await step()
    const got = problems.splice(from)
    check(`${what} reports itself in the console, and nothing else does`, got.length > 0 && got.every((p) => pattern.test(p)), got.filter((p) => !pattern.test(p)).join(' | ').slice(0, 400) || `${got.length} expected`)
  }
  const text = () => run('document.body.innerText')
  const has = (s) => `document.body.innerText.includes(${JSON.stringify(s)})`
  const heading = (s) => `(document.querySelector('.panel h1')?.innerText ?? '').includes(${JSON.stringify(s)})`
  /** The heading of the screen itself: the same words stand in the sidebar on every screen. */
  const screen = (s) => `(document.querySelector('#content h1')?.innerText ?? '').startsWith(${JSON.stringify(s)})`
  /** The answer waits until the drawing stands on its place; a person sees the line change. */
  const opened = () => until(`!document.querySelector('[data-gate="loading"]')`, 'the drawing beside the answer')
  const click = async (name, scope = 'body') => {
    clicks++
    await opened()
    const found = `[...document.querySelectorAll('${scope} button, ${scope} a, ${scope} summary')].find((e) => !e.disabled && (e.innerText.trim().split('\\n')[0] === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`
    if (await until(`!!${found}`, `the control “${name}”`)) await run(`${found}.click()`)
    await sleep(80)
  }
  const type = async (selector, value) => {
    await until(`!!document.querySelector('${selector}')`)
    await run(`(() => { const e = document.querySelector('${selector}'); e.focus(); e.select?.() })()`)
    await send('Input.insertText', { text: value })
  }
  const key = async (k, code = k, text) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, ...(text ? { text } : {}), windowsVirtualKeyCode: { Enter: 13, Tab: 9, Escape: 27 }[k] ?? 0 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code })
    await sleep(80)
  }
  const enter = async () => { await opened(); await key('Enter', 'Enter', '\r') }
  const shot = async (name) => { await sleep(120); const { data } = await send('Page.captureScreenshot', { format: 'png' }); if (!data) throw new Error(`no screenshot for ${name}`); writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64')) }
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 })
  const total = () => run(`document.querySelector('[data-total]').innerText`)
  const drawn = () => until(`document.querySelectorAll('.region').length > 0`, 'the evidence highlight')
  const choose = (selector, value) => run(`(() => { const s = document.querySelector('${selector}'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  /** What is saved for a project, plus the screen without passing messages. */
  const snapshot = () => run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').getAll(); g.onsuccess = () => { o.result.close(); ok(JSON.stringify(g.result) + document.querySelector('#content').innerText) } } })`)
  const savedState = async (project) => JSON.parse(await run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').get(${JSON.stringify(project)}); g.onsuccess = () => { o.result.close(); ok(JSON.stringify(g.result.state)) } } })`))
  const goTo = async (hash) => { await run(`location.hash = ${JSON.stringify(hash)}`); await sleep(120) }
  /** The highlight must sit on ink: some dark pixels inside the box, and the box fully in view. */
  const onInk = () => run(`(() => { const c = document.querySelector('.canvas canvas'), f = c.parentElement.getBoundingClientRect(); return [...document.querySelectorAll('.region.value')].map((r) => { const b = r.getBoundingClientRect(), k = c.width / f.width; const x = b.left - f.left, y = b.top - f.top; if (x < 0 || y < 0 || x + b.width > f.width || y + b.height > f.height) return 0; const d = c.getContext('2d').getImageData(x * k, y * k, b.width * k, b.height * k).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 110 && d[i + 3] > 200) n++; return n / (d.length / 4) }) })()`)

  const allInk = (list, atLeast = 1) => list.length >= atLeast && list.every((n) => n > 0.02)

  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable')
  await send('Page.bringToFront'); await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await size(1440, 900)
  await send('Page.navigate', { url })

  // Saving a workbook: made in the page, a real zip, nothing sent. The saved review goes beside it, for the separate check at the end.
  const downloads = join(profile, 'downloads')
  mkdirSync(downloads)
  // Each file is stored under the browser's own ID, so a file can never be taken for another one, and it is only read after the
  // browser says it is complete. Waiting for a name in the folder is not enough: the browser still works on a file that is visible.
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true })
  const exported = []
  const exportAs = async (name, project, revision, from = 'overview') => {
    const known = new Set(files.keys())
    const fresh = () => [...files].filter(([guid]) => !known.has(guid))
    await goTo(`#/${from}`); await click('Download Excel', '#content')
    for (let i = 0; i < 150 && !fresh().some(([, f]) => f.ended); i++) await sleep(100)
    const [[guid, file] = []] = fresh()
    if (fresh().length !== 1 || file.ended !== 'completed') { check(`the workbook “${name}” is saved from the page`, false, JSON.stringify(fresh().map(([, f]) => f))); return }
    copyFileSync(join(downloads, guid), join(books, `${name}.xlsx`))
    writeFileSync(join(books, `${name}.state.json`), JSON.stringify(await savedState(project)))
    const bytes = readFileSync(join(books, `${name}.xlsx`))
    check(`the workbook “${name}” is saved from the page as ${file.name}`, bytes.length > 10_000 && bytes.readUInt32LE(0) === 0x04034b50, `${bytes.length} bytes`)
    check(`“${name}” is revision ${revision} in its name, on the screen and in the saved review`, file.name.endsWith(`-r${revision}-draft.xlsx`) && await until(has(`Draft saved as ${file.name}`)) && JSON.parse(readFileSync(join(books, `${name}.state.json`), 'utf8')).revision === revision)
    exported.push(name)
  }
  const totalOf = async () => Number((await total()).replace(/[^\d.]/g, ''))
  const openExample = async (title) => { await run(`document.querySelector('.welcome-top nav button').click()`); await until(`!!document.querySelector('dialog[open] .projects li')`); await until(`![...document.querySelectorAll('dialog button')].some((b) => b.innerText === 'Open example' && b.disabled)`); await run(`(() => { const li = [...document.querySelectorAll('.projects li')].find((e) => e.innerText.includes(${JSON.stringify(title)})); [...li.querySelectorAll('button')].find((b) => b.innerText === 'Open example').click() })()`) }
  /** The start page with the list of projects, from a project or in a fresh browser. */
  const atStart = async () => { if (await run(`!!document.querySelector('.shell')`)) await click('Projects', '.top'); await until(`!!document.querySelector('.welcome')`) }
  /** The place of the value being answered is in view, so that an answer from the drawing is allowed. */
  const ready = () => until(`!!document.querySelector('[data-gate="ready"]')`, 'the highlighted value')
  /** The name is asked for before the first save. Part 1 tests that; the other parts give it here. */
  const sign = async () => { if (await run(`!!document.querySelector('#reviewer-name') && !document.querySelector('#reviewer-name').value`)) await type('#reviewer-name', 'Test Reviewer') }

  /** Gives files to one selector, as the file window of the browser would. The page is asked anew, because it may have been replaced. */
  const pickAt = async (selector, ...files) => {
    await until(`!!document.querySelector('${selector}:not(:disabled)')`, selector)
    const { root } = await send('DOM.getDocument')
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector }); await send('DOM.setFileInputFiles', { nodeId, files })
  }

  if (part(1)) {
  // First use
  await until(has('Try an example'))
  await shot('01-start')
  await openExample('Four footings'); clicks++
  await until(has('Recommended next'))
  check('1. initial total is 199.29 kg', (await total()) === '199.29 kg', await total())
  await shot('02-overview')
  await click('Risk queue', '.side')
  await until(screen('Risk queue'))
  await shot('03-queue')
  check('16. three members sharing one value give one question', (await run(`[...document.querySelectorAll('.list tbody tr')].map((r) => r.innerText).filter((t) => t.includes('A1, A2, A3') && t.includes('60.80')).length`)) === 1)
  await click('Project overview', '.side')
  await run(`document.querySelector('.next').click()`); clicks++
  await until(heading('What bar spacing'))
  await drawn()
  check('14. highlight sits on the value, normal sheet', allInk(await onInk()), JSON.stringify(await onInk()))
  check('the reading is hidden until asked for', !(await text()).includes('12@150') && !(await text()).includes('Use 150'))
  await shot('04-question')
  await run(`document.querySelectorAll('.evidence .chip')[1].click()`)
  await until(`document.querySelector('.toolbar select').selectedOptions[0].text.includes('SYN-F2')`)
  await drawn(); await sleep(200)
  check('14. highlight sits on the value, rotated sheet', allInk(await onInk()), JSON.stringify(await onInk()))
  await shot('05-rotated')
  await click('Whole sheet'); await sleep(250); await shot('06-whole-sheet')

  // Before the first check, approval must be blocked
  await goTo('#/quantities/A1')
  await until(has('Before A1 can be approved'))
  check('12. unchecked values block approval', !(await run(`[...document.querySelectorAll('button')].some((b) => b.innerText.startsWith('Approve'))`)))
  await shot('07-member-blocked')

  // Keyboard only: read 150, confirm, continue through the queue
  await goTo('#/evidence/type%3AA.spacing')
  await type('#answer', 'abc'); await enter()
  check('a wrong entry is explained and kept', (await text()).includes('Enter a length such as') && (await run(`document.querySelector('#answer').value`)) === 'abc')
  await ready(); await type('#answer', '150'); await enter()
  await until(has('Your reading'))
  await enter()
  check('a name is asked for before the first check', (await text()).includes('Enter your name first') && (await run('document.activeElement.id')) === 'reviewer-name')
  await send('Input.insertText', { text: 'Test Reviewer' }); await enter()
  await until(heading('Does the drawing show these 4 members'))
  check('focus moves to the next question', await run(`document.activeElement.tagName === 'H1'`))
  await drawn(); await shot('08-member-list')
  await click('The list is complete')
  await until(heading('Does this value match'))
  await drawn(); await shot('09-override-check')
  await click('It matches the drawing')
  // The four heavy readings have no recorded doubt: they are not asked, but listed under Routine checks.
  await until(`!(document.querySelector('.panel h1')?.innerText ?? '').includes('Does this value match')`)
  await goTo('#/review')
  await until(screen('Risk queue'))
  await run(`[...document.querySelectorAll('.tabs button')].find((b) => b.innerText.startsWith('Routine checks')).click()`)
  check('heavy readings without a doubt are listed as optional', await until(has('Heavy readings, optional check')))
  await shot('09b-routine')
  await click('Compare values')
  await until(heading('Do these 4 values'))
  await drawn(); await shot('10-group-check')
  await click('All 4 match the drawing')
  await until(has('4 ready to approve'))
  await click('Approve 4 ready members')
  await until(has('4 members approved of 4'))
  check('2. all four quantities approved', true, `${clicks} clicks from opening the app, reads included`)
  await shot('11-approved')
  await click('Project overview', '.side'); await until(has('All quantities are approved')); await shot('12-overview-approved')

  // Correction 150 to 100
  const before = await snapshot()
  await goTo('#/quantities/A1')
  await run(`document.querySelector('.detail details').open = true`)
  await click('Bar spacing', '.detail')
  await until(heading('Bar spacing'))
  await click('Correct this value')
  await type('#new-value', '100'); await enter()
  await until(has('Preview of the correction'))
  const preview = await text()
  check('3. preview shows 260.09, +60.80 and the approvals it withdraws', ['199.29', '260.09', '+60.80', 'Approval of A1, A2, A3 will be withdrawn', 'A4 keeps its own value'].every((s) => preview.includes(s)))
  await drawn(); await shot('13-preview')
  await click('Cancel')
  await click('Project overview', '.side'); await until(has('Reinforcement, kg by'))
  check('4. cancel changes nothing', (await snapshot()) === before)
  await goTo('#/evidence/type%3AA.spacing')
  await click('Correct this value')
  await type('#new-value', '100'); await enter()
  await until(has('Preview of the correction'))
  await click('Save change')
  check('a correction needs a reason', await until(has('Choose the reason')) && (await total()) === '199.29 kg')
  await choose('#reason', 'Another note or sheet governs')
  await click('Save change')
  await until(heading('Is the corrected bar spacing right?'))
  check('6, 7. corrected total is 260.09 kg', (await total()) === '260.09 kg', await total())
  await shot('14-recheck')
  await click('Reinforcement BOQ', '.side'); await until(has('1 member approved of 4'))
  const states = await run(`[...document.querySelectorAll('.members tbody tr:not(.group)')].map((r) => r.cells[0].innerText + ':' + r.cells[r.cells.length - 1].innerText).join(' ')`)
  check('8, 9. A1 to A3 lose approval, A4 keeps it', states === 'A1:Not checked A2:Not checked A3:Not checked A4:Approved', states)
  await goTo('#/quantities/A2'); await until(has('The approval was withdrawn')); await shot('15-withdrawn')
  await click('Activity history', '.side'); await until(has('newest first'))
  check('10. history lists the correction', (await text()).includes('150 mm to 100 mm') && (await text()).includes('Approval withdrawn: A1, A2, A3'))
  await shot('16-history')

  // Reload, and two copies of the same project
  await goTo('#/evidence/type%3AA.spacing')
  await until(heading('Is the corrected'))
  await send('Page.reload'); await sleep(300)
  await until(heading('Is the corrected'))
  check('11. reload returns to the same question and total', (await total()) === '260.09 kg')
  await drawn()
  await click('Change it'); await type('#new-value', '125'); await enter()
  await until(has('Preview of the correction'))
  await choose('#reason', 'The drawing was revised')
  // Another tab saves first: raise the stored revision behind this page's back.
  await run(`new Promise((ok, no) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const tx = o.result.transaction('projects', 'readwrite'), s = tx.objectStore('projects'), g = s.get('demo-footings'); g.onsuccess = () => { const r = g.result; window.__keep = structuredClone(r); r.state.revisions.push({ ...r.state.revisions.at(-1), id: r.state.revision + 1 }); r.state.revision++; s.put(r, 'demo-footings') }; tx.oncomplete = () => { o.result.close(); ok(true) }; tx.onerror = no } })`)
  await click('Save change')
  await until(has('changed in another tab'))
  check('13. an out-of-date preview is refused and nothing changes', (await total()) === '260.09 kg')
  await shot('17-stale')
  await run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const tx = o.result.transaction('projects', 'readwrite'); tx.objectStore('projects').put(window.__keep, 'demo-footings'); tx.oncomplete = () => { o.result.close(); ok(true) } } })`)
  await send('Page.reload'); await until(heading('Is the corrected'))
  await click('It matches the drawing')
  await until(has('3 ready to approve'))
  await click('Approve 3 ready members'); await until(has('4 members approved of 4'))
  check('members can be approved again after the check', true)

  // Second example: unknown value, deferral, support, beams and columns
  await atStart(); await run(`document.querySelector('.welcome-top nav button').click()`); await until(has('Continue'))
  await shot('18-projects'); await run(`document.querySelector('dialog').close()`)
  await openExample('Columns and beams')
  await until(has('The total is incomplete'))
  await shot('19-frame-overview')
  await run(`document.querySelector('.next').click()`)
  await until(`!!document.querySelector('.panel h1')`); await drawn()
  await goTo('#/evidence/type%3AB2%2Fbottom.anchorage'); await until(heading('What anchorage')); await drawn(); await sleep(200)
  await click('Show what the software read'); await shot('20-unknown')
  await click('Cannot tell from drawing'); await run(`document.querySelector('.later input[value=deferred]').click()`); await type('#park-note', 'Waiting for detail 5'); await click('Record this')
  await until(heading('rest on'))
  await drawn(); await shot('21-support')
  await click('Risk queue', '.side'); await click('Filters'); await until(has('Set aside (1)'))
  await run(`(() => { const s = document.querySelector('.filters select[name=status]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'aside'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await until(`document.querySelectorAll('.list tbody tr').length === 1`)
  check('15. a set-aside question can be found', (await text()).includes('Anchorage beyond the support face, bottom through bars of beam type B2'))
  await click('Reset')
  await goTo('#/quantities/C1'); await until(has('75.49'))
  check('column and beam quantities are shown', (await text()).includes('82.97') && (await text()).includes('Unknown'))
  await run(`document.querySelectorAll('.detail details').forEach((d, i) => { d.open = i === 2 })`); await shot('22-column')
  await goTo('#/evidence/type%3AB2%2Fbottom.anchorage')
  await type('#answer', '300'); await enter()
  await until(has('Preview of the correction'))
  await run(`(() => { const s = document.querySelector('#basis'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'assumption'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  await choose('#reason', 'Another note or sheet governs')
  await type('[aria-label="Assumption"]', 'Same as beam B1'); await click('Save change')
  await until(heading('Is the corrected anchorage beyond the support face right?'))
  check('a missing length can be filled by a stated assumption', (await text()).includes('This value is an assumption') && (await total()) === '334.09 kg', await total())
  await goTo('#/evidence/check%3Atype%3AC'); await until(heading('Do these')); await drawn(); await sleep(200)
  check('a list opens close to one value, not on all of them', (await onInk()).filter((n) => n > 0.02).length < 8)
  await click('All marks'); await sleep(500)
  check('ten values in eight marked places, all on ink', allInk(await onInk(), 8), JSON.stringify((await onInk()).map((n) => +n.toFixed(2))))
  await shot('23-column-check')

  await exportAs('frame', 'demo-frame', 2)
  }

  if (part(2)) {

  // Third example: review questions, page-only evidence, comparison, alternatives, undo
  await atStart(); await openExample('Questions on a frame')
  await until(has('The total is incomplete')); await shot('25-questions-overview')
  await click('Risk queue', '.side'); await until(has('Lap length of the column bars')); await shot('26-questions-queue')
  await goTo('#/evidence/question%3Alap'); await until(heading('Which lap applies')); await drawn(); await sleep(200)
  check('question evidence sits on ink', allInk(await onInk()), JSON.stringify((await onInk()).map((n) => +n.toFixed(2))))
  await shot('27-task')
  await click('Compare'); await until(`document.querySelectorAll('.drawing').length === 2`); await sleep(400); await shot('28-compare')
  check('two drawings can stand together', (await run(`document.querySelectorAll('.drawing canvas').length`)) === 2)
  await click('Compare'); await until(`document.querySelectorAll('.drawing').length === 1`)
  const beforeChoice = await total()
  await run(`document.querySelector('.options input[type=radio]').click()`); await click('Preview the alternative'); await until(has('Preview: ')); await shot('29-option-preview')
  check('looking at an alternative changes nothing', (await total()) === beforeChoice, await text().then((t) => (t.includes('kg') ? '' : 'no kg shown')))
  await goTo('#/evidence/question%3Azone'); await until(heading('How long is the end zone')); await sleep(200); await shot('30-estimate')

  check('an estimate is labelled where its question is answered', (await text()).includes('Estimated') || (await text()).includes('estimated'))

  // The whole path of one decision, from the screen only: export, use another reading, export, undo, export
  await exportAs('questions-before', 'demo-questions', 0)

  const start = await totalOf()
  await goTo('#/evidence/question%3Alap'); await until(heading('Which lap applies'))
  await run(`document.querySelector('.options input[type=radio]').click()`); await click('Preview the alternative'); await until(has('Use this alternative'))
  await click('Use this alternative')
  check('an alternative needs a reason', await until(has('Say what you compared')) && (await totalOf()) === start)
  await type('#task-note', 'Lap of the general note, for this test'); await sign()
  // The write fails in two ways: at once, and later inside the database. Nothing may change, and the person is told the reason.
  await run(`(() => { window.__put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new Error('storage is full') } })()`)
  await click('Use this alternative')
  check('a failed save changes nothing and says so', await until(has('Not saved: storage is full. Your last saved version is unchanged.')) && (await totalOf()) === start)
  await shot('31-save-failed')
  await run(`IDBObjectStore.prototype.put = function (value, key) { return this.add(value, key) }`)
  await click('Use this alternative')
  check('a write refused by the database changes nothing and gives its reason', await until(has('already exists')) && (await text()).includes('Not saved: ') && (await totalOf()) === start, (/Not saved.*/.exec(await text()) ?? [''])[0])
  await run(`IDBObjectStore.prototype.put = window.__put`)
  await click('Use this alternative'); await until(`!${heading('Which lap applies')}`)
  // By hand: 3 columns x 4 bars x (0.2 m x 20²/162 + 0.16 m x 16²/162) = 8.96 kg
  check('the alternative adds the steel worked out by hand', Math.abs((await totalOf()) - start - 8.96) < 0.011, `${start} to ${await totalOf()}`)
  check('the next question opens by itself', await run(`location.hash.startsWith('#/evidence/') && !location.hash.includes('question%3Alap')`))
  await exportAs('questions-changed', 'demo-questions', 1)
  await goTo('#/history'); await click('Undo change 1'); check('undo shows its effect first', await until(has('The total goes from'))); await shot('32-undo')
  await run(`[...document.querySelectorAll('.history button.primary')].find((b) => b.innerText === 'Undo change 1').click()`)
  await until(has('Change 1 was taken back'))
  check('undo from the history gives the old total, and the history grows', (await totalOf()) === start && (await text()).includes('2 changes'))
  await exportAs('questions-undone', 'demo-questions', 2)
  await send('Page.reload'); await until(has('What is left'))
  check('the undone state survives a reload', (await totalOf()) === start && isDeepStrictEqual(await savedState('demo-questions'), JSON.parse(readFileSync(join(books, 'questions-undone.state.json'), 'utf8'))))

  // One member of three that share a value
  await goTo('#/evidence/check%3Atype%3AC'); await click('Correct end zone length'); await type('#new-value', '800'); await enter()
  await until(has('Preview of the correction'))
  await run(`document.querySelectorAll('input[name=scope]')[1].click()`); await until(`!!document.querySelector('.picks')`)
  const only = await run(`document.querySelector('.picks input:checked').parentElement.innerText.trim()`)
  const touched = await run(`[...document.querySelectorAll('.impact tbody th')].map((e) => e.innerText).join()`)
  check('a correction can be limited to one member', touched === only, `${touched} for ${only}`)
  await choose('#reason', 'Another note or sheet governs'); await shot('33-scope')
  await click('Save change'); await until(heading('Is the corrected end zone length right?'))
  await goTo('#/history'); await until(has('End zone length'))
  check('the exception is recorded for that member only', (await text()).includes(`End zone length, ${only}`))

  // Another PDF with the same page size and rotation must never carry the marks
  const swap = (tail) => run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const tx = o.result.transaction('files', 'readwrite'), s = tx.objectStore('files'), k = 'demo-questions/SYN-B', g = s.get(k); g.onsuccess = () => { const a = new Uint8Array(g.result); const b = ${tail} ? new Uint8Array(a.length + 1) : a.slice(0, a.length - 1); b.set(${tail} ? a : b); if (${tail}) b[a.length] = 10; s.put(b.buffer, k) }; tx.oncomplete = () => { o.result.close(); ok(true) } } })`)
  await swap(true)
  await expecting('the refused drawing', /^drawing did not open \S+: the stored file is not the one the values were read from\n/, async () => {
    await goTo('#/evidence/question%3Alap'); await send('Page.reload'); await until(heading('Which lap applies'))
    check('a different PDF of the same page size is refused, with no mark', await until(has('is not the file the values were read from')) && (await run(`document.querySelectorAll('.region').length`)) === 0)
  })
  await shot('34-wrong-drawing')
  await swap(false)
  await send('Page.reload'); await until(heading('Which lap applies')); await drawn()
  check('the right PDF shows its marks again', allInk(await onInk()))

  // The queue keeps its list, filter and place while a drawing is looked at
  await goTo('#/review'); await until(screen('Risk queue'))
  await run(`[...document.querySelectorAll('.tabs button')].find((b) => b.innerText.startsWith('Routine checks')).click()`)
  await until(has('Checking them is optional')); await shot('35-routine')
  check('routine checks have their own list and are not called checked', !(await text()).includes('What bar spacing') && (await text()).includes('not proof that they were read correctly'))
  await run(`[...document.querySelectorAll('.tabs button')].find((b) => b.innerText.startsWith('Needs a decision')).click()`)
  await type('.filters input[type=search]', 'B2'); await sleep(100)
  await run(`window.scrollTo(0, 120)`); await sleep(120)
  const place = () => run(`JSON.stringify([document.querySelector('.filters input[type=search]').value, document.querySelector('.tabs [aria-pressed=true]').innerText, Math.round(scrollY), document.querySelectorAll('.list tbody tr').length])`)
  const left = await place()
  await run(`document.querySelector('.list tbody th a').click()`); await until(`!!document.querySelector('.panel h1')`)
  await run('history.back()'); await until(screen('Risk queue')); await sleep(150)
  check('coming back from a question finds the same list, filter and place', (await place()) === left, `${left} | ${await place()}`)
  await click('Reset')

  }

  if (part(6)) {
  await atStart(); await openExample('Questions on a frame'); await until(has('The total is incomplete'))
  // Sizes
  const screens = [['task', '#/evidence/question%3Alap'], ['overview', '#/overview'], ['quantities', '#/quantities/C1'], ['review', '#/review'], ['question', '#/evidence/check%3Atype%3AC'], ['history', '#/history'], ['checks', '#/checks/conflicts'], ['corrections', '#/corrections'], ['export', '#/export'], ['references', '#/references/REF-01']]
  for (const [w, h] of [[1366, 768], [1280, 720], [768, 1024], [390, 844]]) {
    await size(w, h)
    for (const [name, hash] of screens) {
      await goTo(hash); await sleep(60)
      const over = await run(`Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - ${w}`)
      const inner = await run(`(() => { const p = document.querySelector('.panel'); return p ? p.scrollWidth - p.clientWidth : 0 })()`)
      check(`${name} fits ${w} wide`, over <= 0 && inner <= 0, `${over} px over, panel ${inner}`)
      await shot(`${w}-${name}`)
    }
  }
  await size(1440, 900)

  }

  if (part(3)) {
  // Fourth example: a question that needs a shape and not a number

  await atStart(); await openExample('Ties inside columns')
  await until(has('The total is incomplete')); await shot('36-ties-overview')
  const tiesBefore = await totalOf()
  const ties = '#/evidence/question%3Aties-d'
  await goTo(ties); await until(heading('How do the ties inside column D run')); await drawn(); await sleep(200)
  check('a tie arrangement opens on the cross-section, named as such', allInk(await onInk()) && (await run(`document.querySelector('.evidence .chip').innerText`)).includes('Cross-section of column D'))
  check('a tie arrangement is not asked as one number', (await run(`[...document.querySelectorAll('.panel input:not([type=radio])')].filter((e) => !e.closest('.ref-panel')).length`)) === 0 && (await run(`document.querySelectorAll('.panel .sketch').length`)) === 3)
  check('a shape that does not fit the schedule cannot be chosen, with the reason', await run(`document.querySelector('input[value=links]').disabled`) && (await text()).includes('Not possible here: The schedule asks for 3 closed sets and 1 link'))
  await shot('37-ties-question')
  await click('Preview the quantity'); check('a preview without a shape is refused', await until(has('Choose the shape you see')))
  await run(`document.querySelector('input[value=end-rings]').click()`); await until(`!!document.querySelector('#long-face')`)
  await choose('#long-face', '6')
  await goTo('#/review'); await until(screen('Risk queue')); await goTo(ties); await until(heading('How do the ties inside column D run'))
  check('an unfinished answer is still there after a look at the queue', await run(`document.querySelector('input[value=end-rings]').checked && document.querySelector('#long-face')?.value === '6'`))
  await click('Preview the quantity'); await until(has('Preview: Two rings at the ends')); await shot('38-ties-preview')
  check('the preview of an arrangement changes nothing', (await totalOf()) === tiesBefore)
  await click('Use this arrangement'); check('an arrangement needs a reason', await until(has('Say what you compared')))
  await choose('#task-basis', 'drawing'); await type('#task-note', 'Seen in the cross-section'); await sign(); await click('Use this arrangement')
  await until(`!${heading('How do the ties inside column D run')}`)
  // Two columns, each with 22 sets of two rings and one link: worked out by hand in test-answers.mjs.
  check('the shape gives the missing steel', Math.abs((await totalOf()) - tiesBefore - 39.47) < 0.011, `${tiesBefore} to ${await totalOf()}`)
  await exportAs('ties', 'demo-ties', 1)
  await goTo('#/history'); await click('Undo change 1'); await until(has('The total goes from'))
  await run(`[...document.querySelectorAll('.history button.primary')].find((b) => b.innerText === 'Undo change 1').click()`); await until(has('Change 1 was taken back'))
  check('undo takes the arrangement back', (await totalOf()) === tiesBefore)
  await goTo(ties); await until(heading('How do the ties inside column D run'))
  await run(`document.querySelector('.checklist button.link').click()`); await until(`document.querySelectorAll('.pair input').length === 2`)
  await type('.pair input', '2'); await enter()
  check('tie sets and links are two numbers, and one alone is refused', await until(has('Enter both numbers')))
  await shot('39-ties-numbers')
  await goTo('#/evidence/question%3Aties-e'); await until(heading('What do the inner ties of the round column')); await shot('40-ties-unsupported')
  check('an unsupported case says so and offers no entry', (await text()).includes('This cannot be calculated here') && (await run(`[...document.querySelectorAll('.panel input, .panel select:not(details select)')].filter((e) => !e.closest('.ref-panel')).length`)) === 0 && !(await text()).includes('Accept what is used now'))
  await click('Cannot tell from drawing'); await type('#park-note', 'No section of column E on both sheets'); await click('Record this')
  await until(`!${heading('What do the inner ties of the round column')}`); await goTo('#/evidence/question%3Aties-e')
  check('a finding is kept, and the question stays open', await until(has('No section of column E on both sheets')) && (await totalOf()) === tiesBefore && (await text()).includes('not calculated, and not in the total'))
  await goTo('#/evidence/check%3Atype%3AD'); await until(heading('Do these'))
  await run(`[...document.querySelectorAll('.panel button')].find((b) => /^Correct .*(diameter|bar size)/i.test(b.getAttribute('aria-label') ?? b.innerText)).click()`)
  await until(`!!document.querySelector('#new-value')`)
  check('a bar size is chosen from a list', await run(`document.querySelector('#new-value').tagName === 'SELECT' && document.querySelector('#new-value').options.length > 5`))
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    await size(w, h); await goTo(ties); await until(heading('How do the ties')); await sleep(80)
    const over = await run(`Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - ${w}`)
    check(`the tie question fits ${w} wide`, over <= 0, `${over} px over`); await shot(`${w}-ties`)
  }
  await size(1440, 900)

  }

  if (part(4)) {
  // A real-looking file must be refused with reasons, and deletion must be complete
  await atStart()
  const bad = join(profile, 'bad.json'); writeFileSync(bad, '{"version":9}')
  await pickAt('#file-all', bad)
  await until(has('unsupported version 9')); check('an unsupported project file is refused with the reason', true)
  // The same screen with a valid file: first with a changed drawing, then with the right one
  execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `
    import { footingDemo } from './src/synthetic/demos.ts'
    import { createHash } from 'node:crypto'
    import { writeFileSync } from 'node:fs'
    const dir = process.argv[1], { project, files } = footingDemo(), pdf = files['SYN-F']
    project.name = 'Loaded from file'
    project.sources[0].sha256 = createHash('sha256').update(pdf).digest('hex')
    writeFileSync(dir + '/project.json', JSON.stringify(project))
    writeFileSync(dir + '/SYN-F.pdf', pdf)
    writeFileSync(dir + '/changed.txt', Buffer.concat([pdf, Buffer.from('%')]))`, profile])
  mkdirSync(join(profile, 'old')); writeFileSync(join(profile, 'old', 'SYN-F.pdf'), readFileSync(join(profile, 'changed.txt')))
  const pick = (...files) => pickAt('#file-all', ...files)
  await pick(join(profile, 'project.json'), join(profile, 'old', 'SYN-F.pdf'))
  check('a drawing with changed contents is noticed', await until(has('its contents differ')))
  await shot('24-open-file')
  await pick(join(profile, 'project.json'), join(profile, 'SYN-F.pdf'))
  check('the right drawing is recognised, and the project opens by itself', await until(has('Recommended next')))
  await goTo('#/evidence/type%3AA.spacing'); await drawn(); await sleep(200)
  check('a project opened from files shows its evidence', allInk(await onInk()) && (await total()) === '199.29 kg')
  await atStart()

  // Two drawings in different folders, chosen one after another, and one of them added after the review has started
  const two = ['json', 'struct', 'arch', 'wrong'].map((n) => { const d = join(profile, n); mkdirSync(d); return d })
  execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `
    import { footingDemo, frameDemo } from './src/synthetic/demos.ts'
    import { createHash } from 'node:crypto'
    import { writeFileSync } from 'node:fs'
    const [json, struct, arch, wrong] = process.argv.slice(1), { project, files } = footingDemo(), a = files['SYN-F'], b = frameDemo().files['SYN-B']
    const sha = (x) => createHash('sha256').update(x).digest('hex')
    project.name = 'Two drawings'
    project.sources = [{ ...project.sources[0], sha256: sha(a), fileName: 'Structural set.pdf' }, { id: 'SYN-A', sha256: sha(b), fileName: 'Architectural plan.pdf', sheets: [{ page: 1, sheet: 'A1', revision: 'R0' }] }]
    writeFileSync(json + '/two.json', JSON.stringify(project))
    writeFileSync(struct + '/Structural set.pdf', a); writeFileSync(arch + '/Architectural plan.pdf', b)
    writeFileSync(wrong + '/Architectural plan.pdf', Buffer.concat([b, Buffer.from('%')]))`, ...two])
  const [json, struct, arch, other] = [join(two[0], 'two.json'), join(two[1], 'Structural set.pdf'), join(two[2], 'Architectural plan.pdf'), join(two[3], 'Architectural plan.pdf')]
  await pickAt('#file-all', struct)
  check('a drawing may be chosen before the review file', await until(has('compared once the review file is here')))
  await pickAt('#file-all', json)
  check('the drawing chosen first is kept and matched', await until(has('Structural set.pdf: matches the project')))
  await pickAt('#file-all', struct)
  check('the same drawing twice is named', await until(has('Structural set.pdf was chosen already')) && (await text()).includes('Structural set.pdf: matches the project'))
  await pickAt('#file-all', other)
  check('another version of a drawing is named', await until(has('its contents differ')) && (await text()).includes('Structural set.pdf: matches the project'))
  await shot('41-independent-files')
  await click('View with one drawing'); await until(has('Recommended next'))
  check('the missing drawing is shown at the top', await until(has('Manage drawings (1 missing)')))
  await goTo('#/evidence/type%3AA.spacing'); await until(heading('What bar spacing')); await ready()
  await type('#answer', '150'); await enter(); await until(has('Your reading')); await sign(); await enter()
  await until(`!${heading('What bar spacing')}`)
  // Approval without a check of each value: only by an explicit statement
  await goTo('#/quantities/A1'); await until(has('has no open doubt, but unchecked values'))
  const accept = `[...document.querySelectorAll('.detail button')].find((b) => b.innerText.startsWith('Accept and approve'))`
  check('unchecked values cannot be accepted without the statement', await run(`${accept}.disabled`))
  await run(`document.querySelector('.detail .accept input[type=checkbox]').click()`); await shot('42-accept-unchecked')
  await run(`${accept}.click()`); await until(has('1 member approved of 4'))
  check('the approval says that some values were not compared', (await text()).includes('some values not compared'))
  const mine = () => run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').getAll(); g.onsuccess = () => { o.result.close(); ok(JSON.stringify(g.result.find((p) => p.name === 'Two drawings').state)) } } })`)
  const reviewed = await mine()
  await click('Manage drawings (1 missing)'); await until(has('Drawings of this project')); await until(has('1 drawing missing'))
  await pickAt('#pdf-1', other)
  check('a wrong drawing is refused in an open project', await until(has('its contents differ')) && (await text()).includes('1 drawing missing'))
  await shot('43-manage-drawings')
  await pickAt('#pdf-1', arch)
  check('the missing drawing can be added later', await until(has('Architectural plan.pdf attached. The review is unchanged.')) && await until(has('All drawings are here')))
  check('adding a drawing changes nothing in the review', (await mine()) === reviewed && JSON.parse(reviewed).approvals.length === 1)
  await send('Page.reload'); await sleep(300)
  check('both drawings are still attached after a reload', await until(has('All drawings are here')) && (await mine()) === reviewed)
  await goTo('#/evidence/type%3AA.spacing'); await drawn()
  await atStart()

  const kept = () => run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const tx = o.result.transaction(['projects', 'files']); const a = tx.objectStore('projects').count(), b = tx.objectStore('files').count(); tx.oncomplete = () => { o.result.close(); ok([a.result, b.result]) } } })`)
  const [projectsBefore, filesBefore] = await kept()
  await run(`document.querySelector('.welcome-top nav button').click()`); await until(`!!document.querySelector('dialog[open] .projects li')`)
  await run(`(() => { const li = [...document.querySelectorAll('.projects li')].find((e) => e.innerText.includes('Two drawings')); [...li.querySelectorAll('button')].find((b) => b.innerText === 'Delete…').click() })()`)
  await until(has('Delete this project')); await click('Delete')
  await sleep(300)
  const [projectsAfter, filesAfter] = await kept()
  check('a deleted project leaves no drawing behind, and the others keep theirs', projectsBefore - projectsAfter === 1 && filesBefore - filesAfter === 2 && filesAfter > 0, `${projectsBefore}, ${filesBefore} to ${projectsAfter}, ${filesAfter}`)
  }
  if (part(5)) {
  // The whole journey: files, BOQ, checks, queue, evidence, references, correction, approval, export, reload, undo
  await atStart()
  const journeyFiles = []
  execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', `
    import { questionDemo } from './src/synthetic/demos.ts'
    import { countedBars, part } from './src/engine/recipes.ts'
    import { createHash } from 'node:crypto'
    import { writeFileSync } from 'node:fs'
    const dir = process.argv[1], { project, files } = questionDemo(), sha = (x) => createHash('sha256').update(x).digest('hex')
    for (const s of project.sources) { s.sha256 = sha(files[s.id]); s.fileName = s.id + '.pdf'; writeFileSync(dir + '/' + s.id + '.pdf', files[s.id]) }
    writeFileSync(dir + '/journey.json', JSON.stringify({ ...project, name: 'Journey' }))
    // Five alike beams; the last has three times the bars.
    const src = { ...project.sources[0], sheets: [project.sources[0].sheets[0]] }, box = { source: src.id, page: src.sheets[0].page, rect: [100, 100, 200, 130], role: 'value' }, n = [4, 4, 4, 4, 12]
    const f = (owner, name, value) => ({ id: owner + '.' + name, owner, name, unit: name === 'count' ? 'nos' : 'mm', value, evidence: [box], readings: [{ method: 'vector', version: '1', raw: String(value), value }], failedChecks: [], blocking: true, status: 'extracted' })
    writeFileSync(dir + '/beams.json', JSON.stringify({ version: 1, name: 'Like beams', synthetic: true, sources: [src], types: n.map((_, i) => ({ id: 'type:N' + i, kind: 'beam' })), links: [],
      members: n.map((_, i) => ({ id: 'N' + i, kind: 'beam', typeId: 'type:N' + i, place: String(i), inScope: true, evidence: [box] })),
      groups: n.map((_, i) => ({ id: 'type:N' + i + '/bars', owner: 'type:N' + i, role: 'bars', evidence: [box], rule: countedBars([part('clearSpan'), part('anchorage', 2)]) })),
      fields: n.flatMap((c, i) => [f('type:N' + i, 'width', 300), f('type:N' + i, 'depth', 500), f('type:N' + i, 'clearSpan', 5000), f('type:N' + i + '/bars', 'count', c), f('type:N' + i + '/bars', 'diameter', 16), f('type:N' + i + '/bars', 'anchorage', 300)]) }))
    console.log(project.sources.map((s) => s.id).join())`, profile], { encoding: 'utf8' }).trim().split(',').forEach((s) => journeyFiles.push(join(profile, `${s}.pdf`)))
  await pickAt('#file-all', join(profile, 'journey.json'), ...journeyFiles)
  await until(has('Recommended next'))
  const at0 = await totalOf()
  check('the sidebar holds the eight places', (await run(`[...document.querySelectorAll('.side a span')].map((e) => e.innerText).join()`)) === 'Project overview,Reinforcement BOQ,Engineering checks,Risk queue,Evidence review,Corrections and approval,Activity history,Export')
  await shot('50-overview')

  await click('Reinforcement BOQ', '.side'); await until(screen('Reinforcement BOQ'))
  const sizes = await run(`[...document.querySelectorAll('.members tbody tr:not(.group)')].map((r) => parseFloat(r.cells[r.cells.length - 2].innerText.replace(/^[^0-9]*/, '')) || 0).reduce((a, b) => a + b, 0)`)
  check('the member rows add up to the total in the header', Math.abs(sizes - at0) < 0.05, `${sizes.toFixed(2)} and ${at0}`)
  await choose('.filters label:nth-of-type(4) select', '20'); await sleep(100); await shot('51-boq')
  await click('Clear filters')

  await click('Engineering checks', '.side'); await until(screen('Engineering checks')); await shot('52-checks')
  const conflicts = () => run(`[...document.querySelectorAll('.findings > li')].find((e) => /read differently/.test(e.innerText))?.querySelector('small').innerText.slice(0, 40) ?? 'none'`)
  const conflictsBefore = await conflicts()
  await run(`document.querySelector('.findings > li.attention h3 button').click()`); await until(`!!document.querySelector('.finding dl')`)
  check('a check explains what it compared and what it cannot show', (await text()).includes('Cannot show') && (await text()).includes('Rests on')); await shot('53-check-open')
  const checkHash = await run('location.hash')
  await run(`(document.querySelector('.finding .actions a')).click()`); await until(`!location.hash.startsWith('#/checks')`); await sleep(150)
  check('a check leads to its place in the review', await run(`['evidence', 'quantities', 'review'].includes(location.hash.split('/')[1])`), await run('location.hash.slice(0, 12)'))
  await run('history.back()'); await until(screen('Engineering checks'))
  check('Back returns to the same check, still open', (await run('location.hash')) === checkHash && (await run(`!!document.querySelector('.finding')`)))

  await click('Risk queue', '.side'); await until(screen('Risk queue')); await shot('54-queue')
  await run(`[...document.querySelectorAll('.list tbody th a')].find((a) => a.innerText.includes('Lap length')).click()`)
  await until(heading('Which lap applies')); await drawn(); await sleep(200)
  check('the evidence screen scrolls in one place only', (await run(`document.documentElement.scrollHeight - innerHeight`)) <= 0, await run(`JSON.stringify([document.documentElement.scrollHeight - innerHeight, ...[...document.querySelectorAll('.shell *')].filter((e) => e.getBoundingClientRect().bottom > innerHeight + 1 && !e.closest('.panel .body, .canvas')).slice(0, 5).map((e) => e.className || e.tagName)])`))
  check('the question opens on its evidence, on ink', allInk(await onInk())); await shot('55-evidence')
  check('the way back names the screen one came from', (await run(`document.querySelector('.panel a[href="#/review"]')?.innerText`)) === 'Risk queue')
  const mark = () => run(`(() => { const r = document.querySelector('.region.value')?.getBoundingClientRect(); return r ? Math.round(r.width) : 0 })()`)
  const wide = await mark(); await click('Whole sheet'); await sleep(400); const small = await mark(); await click('Evidence'); await sleep(400)
  check('the sheet can be seen whole and close again', small < wide, `${wide} to ${small} px`)
  await click('Hide marks'); await sleep(100)
  check('marks can be hidden to read what is under them', (await run(`document.querySelectorAll('.region').length`)) === 0)
  await click('Show marks'); await drawn()

  // References: from the question and back, and a question they cannot answer
  await run(`document.querySelector('.ref-panel summary').click()`); await sleep(80); await shot('56-reference-panel')
  const asked = await run('location.hash')
  await run(`[...document.querySelectorAll('.ref-panel li a')].find((a) => a.innerText.startsWith('REF-')).click()`); await until(screen('References')); await shot('57-reference')
  check('a reference shows its limits and who checked it', (await text()).includes('Limits') && (await text()).includes('Applies when'))
  check('AI wording is off unless the build and the server allow it', !(await text()).includes('Explain with AI'))
  await run(`document.querySelector('.ref-back').click()`); await until(heading('Which lap applies'))
  check('Back from the references returns to the same question', (await run('location.hash')) === asked && !(await text()).includes('Back to References'))
  await click('References', '.top'); await until(screen('References'))
  await type('#content input[type=search]', 'minimum cement content for severe exposure'); await until(`!!document.querySelector('.ref-results')`)
  check('a question outside the notes is not answered', (await text()).includes('No answer in our notes') || (await text()).includes('Search cannot decide this'), (await run(`document.querySelector('.ref-results').innerText`)).slice(0, 160))
  await shot('58-no-answer')
  await type('#content input[type=search]', 'hook tail'); await until(`document.querySelectorAll('.ref-hits li').length > 0`)
  check('a question inside the notes names its source', /REF-\d+/.test(await run(`document.querySelector('.ref-hits').innerText`)))

  // Preview, cancel, preview, confirm
  await goTo('#/evidence/question%3Alap'); await until(heading('Which lap applies')); await drawn()
  const quiet = await savedState(await run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').getAllKeys(); g.onsuccess = () => { o.result.close(); ok(g.result[0]) } } })`))
  const own = await run(`new Promise((ok) => { const o = indexedDB.open('boq-review'); o.onsuccess = () => { const g = o.result.transaction('projects').objectStore('projects').getAllKeys(); g.onsuccess = () => { o.result.close(); ok(g.result[0]) } } })`)
  await run(`document.querySelector('.options input[type=radio]').click()`); await click('Preview the alternative'); await until(has('Use this alternative'))
  check('the preview shows the change by member kind and bar size', /16 mm/.test(await run(`document.querySelector('.impact')?.closest('section, div, form')?.innerText ?? ''`)) && (await totalOf()) === at0); await shot('59-preview')
  await click('Back', '.answer'); await until(`!${has('Use this alternative')}`)
  check('cancel leaves total and saved review as they were', (await totalOf()) === at0 && isDeepStrictEqual(await savedState(own), quiet))
  await run(`document.querySelector('.options input[type=radio]').click()`); await click('Preview the alternative'); await until(has('Use this alternative'))
  await choose('#task-role', 'engineer'); await type('#task-note', 'Lap of the general note'); await sign(); await click('Use this alternative'); await until(`!${heading('Which lap applies')}`)
  check('the confirmed change is in the header at once', Math.abs((await totalOf()) - at0 - 8.96) < 0.011)
  await click('Engineering checks', '.side'); await until(screen('Engineering checks'))
  check('the checks are worked out again: two of three conflicts are settled', conflictsBefore.startsWith('3 values') && (await conflicts()).startsWith('1 value '), `${conflictsBefore} | ${await conflicts()}`)

  // Approve, then change a value of the approved members
  await click('Corrections and approval', '.side'); await until(screen('Corrections and approval')); await shot('60-corrections')
  check('blocked members are named with what they wait for', (await run(`document.querySelectorAll('.corrections table.list tbody tr').length`)) > 0 && (await text()).includes('cannot be called final yet'))
  check('corrected values wait for a check before approval', (await run(`document.querySelectorAll('#after ~ ul a').length`)) === 2)
  for (const at of ['type%3AC%2Fmain20.lap', 'type%3AC%2Fmain16.lap', 'check%3Atype%3AC']) {
    await goTo(`#/evidence/${at}`); await until(`[...document.querySelectorAll('.panel button.primary')].some((b) => /match|Accept the assumption/.test(b.innerText))`)
    const revision = (await savedState(own)).revision
    await run(`[...document.querySelectorAll('.panel button.primary')].find((b) => /match|Accept the assumption/.test(b.innerText)).click()`)
    for (let i = 0; i < 40 && (await savedState(own)).revision === revision; i++) await sleep(50)
  }
  await goTo('#/corrections'); await until(screen('Corrections and approval')); await click('Approve 3 ready members'); await until(has('3 of 5 members approved'))
  const approvedNow = async () => (await savedState(own)).approvals.map((a) => a.memberId)
  const given = await approvedNow()
  check('members whose values were checked can be approved, the others stay open', given.length === 3 && given.every((m) => m.startsWith('C')), given.join())
  await goTo('#/quantities/C1'); await until(`!!document.querySelector('.detail details')`); await run(`document.querySelectorAll('.detail details').forEach((d) => { d.open = true })`); await click('End zone length', '.detail'); await click('Correct this value')
  await until(`!!document.querySelector('#new-value')`); await type('#new-value', '800'); await enter(); await until(has('Preview of the correction'))
  const previewText = await text()
  check('the preview names the approvals that will be withdrawn', given.every((m) => new RegExp(`(withdraw|approval)[^]*${m}`, 'i').test(previewText)), given.join()); await shot('61-withdraw')
  await choose('#reason', 'Another note or sheet governs'); await click('Save change'); await until(heading('Is the corrected end zone length right?'))
  check('only a changed member loses its approval', (await approvedNow()).length === 0)
  const corrected = await totalOf(), last = (await savedState(own)).revision
  await click('Corrections and approval', '.side'); await until(has('After a correction'))
  check('the corrected value and the withdrawn approvals wait here', (await text()).includes('waits for a check') && (await text()).includes('Approval withdrawn by')); await shot('62-after-correction')

  await exportAs('journey-changed', own, last, 'export'); await shot('63-export')
  await send('Page.reload'); await until(screen('Export'))
  check('a reload keeps the screen, the total and the revision', (await totalOf()) === corrected && (await savedState(own)).revision === last)
  await click('Activity history', '.side'); await until(has('newest first')); await run(`document.querySelector('.compare summary').click()`); await sleep(80); await shot('64-history')
  await click(`Undo change ${last}`); await until(has('The total goes from'))
  await run(`[...document.querySelectorAll('.history button.primary')].find((b) => b.innerText === 'Undo change ${last}').click()`); await until(has(`Change ${last} was taken back`))
  check('undo gives back the total before it, and no approval', Math.abs((await totalOf()) - at0 - 8.96) < 0.011 && (await approvedNow()).length === 0)
  await exportAs('journey-undone', own, last + 1, 'export')

  // Sidebar and phone menu
  await click('Make the sidebar narrow'); await sleep(250)
  check('the sidebar folds, and every place keeps its name for a screen reader', (await run(`document.querySelector('.side').getBoundingClientRect().width`)) < 80 && (await run(`[...document.querySelectorAll('.side a')].every((a) => a.textContent.trim().length > 3)`))); await shot('65-narrow')
  await send('Page.reload'); await until(screen('Export')); await sleep(150)
  check('the folded sidebar is remembered', (await run(`document.querySelector('.side').getBoundingClientRect().width`)) < 80)
  await click('Show names in the sidebar'); await size(390, 844); await sleep(150)
  const menuOpen = () => run(`(() => { const r = document.querySelector('.side').getBoundingClientRect(); return getComputedStyle(document.querySelector('.side')).display !== 'none' && r.width > 0 && r.right > 0 })()`)
  const closed = !(await menuOpen()); await click('Menu'); await sleep(200); await shot('66-phone-menu')
  check('the phone menu opens', closed && (await menuOpen()))
  await key('Escape', 'Escape'); await sleep(200)
  check('Escape closes the phone menu and gives the focus back', !(await menuOpen()) && (await run('document.activeElement.innerText')) === 'Menu')
  await size(1440, 900)

  // An unusual quantity: accepted with a reason, and asked again on request
  await atStart()
  await pickAt('#file-all', join(profile, 'beams.json'), journeyFiles[0]); await until(has('Recommended next'))
  await goTo('#/evidence/unusual%3AN4'); await until(has('Is the difference right?')); await shot('67-unusual')
  const beamsTotal = await totalOf()
  await sign(); await click('Accept the difference')
  check('an unusual quantity needs a reason', await until(has('Say why the difference is right')))
  await type('#judge', 'A transfer beam'); await click('Accept the difference'); await until(`!${has('Is the difference right?')}`)
  await goTo('#/checks/spans'); await until(has('accepted by Test Reviewer'))
  check('accepting it changes no quantity', (await totalOf()) === beamsTotal); await shot('68-accepted')
  await click('Ask again about N4'); await until(`!${has('accepted by Test Reviewer')}`)
  await goTo('#/review'); await until(screen('Risk queue'))
  check('it can be asked again', (await run(`document.querySelector('#content').innerText.includes('N4 carries')`)), (await run(`document.querySelector('#content').innerText`)).replace(/\s+/g, ' ').slice(0, 300))
  }
  check('no requests left this computer', outside.length === 0, outside.slice(0, 3).join(' '))
  check('no page errors or warnings', problems.length === 0, problems.slice(0, 4).join(' | ').slice(0, 900))
  const heap = await run('Math.round(performance.memory.usedJSHeapSize / 1048576)')
  console.log(`page memory ${heap} MB, free RAM ${(freemem() / 2 ** 30).toFixed(2)} GB`)
  await send('Browser.close')
  ws.close()
  // Each downloaded file against the review state it was made from, by separate Python code.
  for (const name of exported) {
    execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'scripts/results.mjs', join(books, `${name}.state.json`), join(books, `${name}.results.json`)])
    let out = ''
    let ended = 0
    try { out = execFileSync('../.venv/Scripts/python.exe', ['tests/check_workbook.py', join(books, `${name}.xlsx`), join(books, `${name}.results.json`)], { encoding: 'utf8', stdio: 'pipe' }) } catch (e) { ended = e.status; out = `${e.stdout}\n${e.stderr}` }
    check(`separate check of the downloaded workbook “${name}”`, ended === 0 && /PASS/.test(out) && !/FAIL/.test(out), out.split('\n').filter((l) => /FAIL|Error|formulas/.test(l)).join(' ').trim())
  }
  if (part(2)) {
  // The same decision by diameter: what the alternative adds is worked out by hand, and the undo gives back every member as it was.
  const [first, changed, undone] = ['before', 'changed', 'undone'].map((n) => JSON.parse(readFileSync(join(books, `questions-${n}.results.json`), 'utf8')))
  const byHand = { 16: 3 * 4 * 0.16 * 16 ** 2 / 162, 20: 3 * 4 * 0.2 * 20 ** 2 / 162 }
  check('the change by diameter equals the hand calculation', Object.entries(changed.total.byDiameter).every(([d, kg]) => Math.abs(kg - first.total.byDiameter[d] - (byHand[d] ?? 0)) < 1e-6))
  check('after the undo every member and diameter is as before', isDeepStrictEqual({ ...undone, revision: 0 }, first))
  }
} catch (e) {
  failures++
  console.log('FAIL ', e.message)
} finally {
  clearTimeout(watchdog)
  browser.kill()
  await server.close()
  await sleep(300)
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* the browser may still hold a file */ }
}
console.log(`part ${only}: ${failures ? `${failures} failed` : 'all passed'} in ${Math.round((Date.now() - started) / 1000)} s`)
process.exit(failures ? 1 : 0)
