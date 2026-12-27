// Builds the app as one script, one stylesheet and one PDF worker for the private review file. Never deployed.
// Usage, from app/: node scripts/build-private.mjs     Output: ../output/private-build/ (private, ignored). Next: scripts/pack-review.py
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..'), out = resolve(app, '../output/private-build'), work = join(out, 'work')
if (!existsSync(resolve(app, '../output'))) throw new Error('the private output folder is missing')
mkdirSync(out, { recursive: true })
await build({
  root: app, configFile: false, plugins: [react()], logLevel: 'warn',
  // Absolute: a relative address cannot be worked out inside a script that has no address of its own. The worker comes with the file.
  base: '/',
  build: {
    outDir: work, emptyOutDir: true, assetsDir: '.', cssCodeSplit: false, modulePreload: false, sourcemap: false, copyPublicDir: false, chunkSizeWarningLimit: 4000,
    rolldownOptions: { input: join(app, 'src/main.tsx'), output: { codeSplitting: false, format: 'es', entryFileNames: 'app.js' } },
  },
})
const files = readdirSync(work)
const js = files.filter((f) => f.endsWith('.js')), css = files.filter((f) => f.endsWith('.css')), worker = files.filter((f) => f.endsWith('.mjs'))
if (js.length !== 1 || css.length !== 1 || worker.length !== 1) throw new Error(`expected one script, one stylesheet and one worker, got ${js.length}, ${css.length}, ${worker.length}`)
const code = readFileSync(join(work, js[0]), 'utf8')
// One file on its own cannot load another one.
if (/\bimport\s*\(\s*["'`]\.|\bfrom\s*["']\.\//.test(code)) throw new Error('the script still loads another file')
// A page opened as a file may start an ordinary worker from its own bytes, but not a module worker. So the worker is bundled as an ordinary script.
const entry = join(out, 'worker-entry.mjs')
writeFileSync(entry, `import ${JSON.stringify(join(app, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs').replaceAll('\\', '/'))}\n`)
await build({ root: app, configFile: false, logLevel: 'error', build: { outDir: join(work, 'w'), emptyOutDir: true, sourcemap: false, copyPublicDir: false, modulePreload: false, rolldownOptions: { input: entry, treeshake: false, output: { format: 'iife', name: 'barlineWorker', entryFileNames: 'worker.js' } } } })
const plain = readFileSync(join(work, 'w', 'worker.js'), 'utf8')
if (/^\s*(import|export)\b/m.test(plain) || !plain.includes('WorkerMessageHandler')) throw new Error('the PDF worker is not an ordinary script')
rmSync(entry)
copyFileSync(join(work, js[0]), join(out, 'app.js')); copyFileSync(join(work, css[0]), join(out, 'app.css')); writeFileSync(join(out, 'worker.js'), plain)
rmSync(work, { recursive: true }); rmSync(join(out, 'worker.mjs'), { force: true })
writeFileSync(join(out, 'README.txt'), 'Private build for the review file. Do not deploy this folder.\n')
console.log(`built: script ${Math.round(code.length / 1024)} KB, one stylesheet, one PDF worker`)
