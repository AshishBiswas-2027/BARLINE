// Headless Edge with a fresh profile, for the browser tests that are not part of smoke.mjs. One browser at a time.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { freemem, tmpdir } from 'node:os'
import { join } from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync)

/** Opens an address. `quiet`: the page holds private data, so no page text is ever put into a message. */
export async function browse(url, { shots = null, quiet = false, seconds = 150, flags = [], width = 1366, height = 768 } = {}) {
  // DEC-053: a browser test starts only with 0.7 GB free. Waits a moment for it, then gives up.
  for (let i = 0; i < 20 && freemem() < 0.7 * 2 ** 30; i++) await sleep(1500)
  if (freemem() < 0.7 * 2 ** 30) { console.log(`STOP  only ${(freemem() / 2 ** 30).toFixed(2)} GB of memory is free; the browser was not started`); process.exit(2) }
  const profile = mkdtempSync(join(tmpdir(), 'barline-'))
  const downloads = join(profile, 'downloads'); mkdirSync(downloads)
  const edge = spawn(EDGE, ['--headless=new', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disk-cache-size=1', '--remote-debugging-port=9334', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, ...flags, 'about:blank'])
  const result = { failures: 0, passed: 0 }
  const check = (name, ok, detail = '') => { if (ok) result.passed++; else result.failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail || quiet ? '' : `  [${String(detail).slice(0, 500)}]`}`) }
  const watchdog = setTimeout(() => { console.log(`FAIL  stopped after ${seconds} s`); edge.kill(); process.exit(1) }, seconds * 1000)
  let target
  for (let i = 0; i < 100 && !target; i++) { await sleep(100); target = await fetch('http://127.0.0.1:9334/json').then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null) }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const pending = new Map(), problems = [], requests = [], files = new Map()
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) { pending.get(m.id)?.(m.result ?? m); pending.delete(m.id) }
    else if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) problems.push(m.params.args.map((a) => a.value ?? a.description).join(' '))
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text)
    else if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url)
    else if (/\.downloadWillBegin$/.test(m.method)) files.set(m.params.guid, { name: m.params.suggestedFilename })
    else if (/\.downloadProgress$/.test(m.method) && m.params.state !== 'inProgress') files.set(m.params.guid, { ...files.get(m.params.guid), ended: m.params.state })
  }
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(quiet ? 'a step in the page failed' : `${expression.slice(0, 140)}: ${r.exceptionDetails.exception?.description}`)
    return r.result.value
  }
  const until = async (expression, what = expression, tries = 80) => {
    for (let i = 0; i < tries; i++) { if (await run(expression)) return true; await sleep(60) }
    check(`waited for ${what}`, false, quiet ? '' : (await run('document.body.innerText')).replace(/\s+/g, ' ').slice(-400))
    throw new Error('stopped at the first thing that did not appear')
  }
  const has = (s) => `document.body.innerText.includes(${JSON.stringify(s)})`
  const found = (name, scope) => `[...document.querySelectorAll('${scope} button, ${scope} a, ${scope} summary')].find((e) => !e.disabled && e.getClientRects().length && (e.innerText.trim().split('\\n')[0] === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`
  const click = async (name, scope = 'body') => { await until(`!!${found(name, scope)}`, `the control “${name}”`); await run(`${found(name, scope)}.click()`); await sleep(60) }
  const type = async (selector, value) => { await until(`!!document.querySelector('${selector}')`); await run(`(() => { const e = document.querySelector('${selector}'); e.focus(); e.select?.() })()`); await send('Input.insertText', { text: value }) }
  const choose = (selector, value) => run(`(() => { const s = document.querySelector('${selector}'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const key = async (k, modifiers = 0) => { const p = { key: k, code: k, modifiers, windowsVirtualKeyCode: { Enter: 13, Tab: 9, Escape: 27, ' ': 32 }[k] ?? 0 }; await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p, ...(k === 'Enter' ? { text: '\r' } : k === ' ' ? { text: ' ' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p }); await sleep(60) }
  const pick = async (selector, ...paths) => { await until(`!!document.querySelector('${selector}:not(:disabled)')`, selector); const { root } = await send('DOM.getDocument'); const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector }); await send('DOM.setFileInputFiles', { nodeId, files: paths }) }
  const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 })
  const shot = async (name) => { if (!shots) return; if (quiet) throw new Error('no pictures of private pages'); mkdirSync(shots, { recursive: true }); await sleep(120); const { data } = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64')) }
  /** The share of dark pixels inside each highlighted place, 0 when it is not fully in view: the mark must sit on something printed. */
  const ink = () => run(`(() => { const c = document.querySelector('.canvas canvas'), f = c.parentElement.getBoundingClientRect(), k = c.width / f.width; return [...document.querySelectorAll('.region.value')].map((r) => { const b = r.getBoundingClientRect(), x = b.left - f.left, y = b.top - f.top; if (x < 0 || y < 0 || x + b.width > f.width || y + b.height > f.height) return 0; const d = c.getContext('2d').getImageData(x * k, y * k, Math.max(1, b.width * k), Math.max(1, b.height * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++; return n / (d.length / 4) }) })()`)
  const goTo = async (hash) => { await run(`location.hash = ${JSON.stringify(hash)}`); await sleep(100) }
  /** Clicks a button that saves a file and gives the bytes. */
  const download = async (step) => {
    const known = new Set(files.keys()); await step()
    const fresh = () => [...files].filter(([g]) => !known.has(g))
    for (let i = 0; i < 150 && !fresh().some(([, f]) => f.ended); i++) await sleep(80)
    const [[guid, f] = []] = fresh()
    if (f?.ended !== 'completed') throw new Error('no file was saved')
    return { name: f.name, bytes: readFileSync(join(downloads, guid)) }
  }
  const close = async () => {
    clearTimeout(watchdog)
    await Promise.race([send('Browser.close'), sleep(1500)]); try { ws.close() } catch { /* closed already */ }
    edge.kill(); await sleep(250)
    try { rmSync(profile, { recursive: true, force: true }) } catch { /* the browser may still hold a file */ }
    return result
  }
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable'); await send('Log.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true })
  await send('Page.bringToFront'); await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: downloads, eventsEnabled: true })
  await size(width, height)
  const open = async (at) => { await send('Page.navigate', { url: at }); await sleep(150) }
  if (url) await open(url)
  return { profile, send, run, until, has, click, type, choose, key, pick, size, shot, ink, goTo, download, check, open, close, sleep, problems, requests, result }
}
