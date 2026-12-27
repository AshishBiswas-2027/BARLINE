// What would be published: only files on the allow-list, and nothing private inside. Run after the build, before any deployment.
// Usage, from app/: node --experimental-strip-types scripts/audit-public.mjs [private project.json]. Prints counts and yes/no only.
import { count } from './quiet.mjs'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const dist = 'dist', all = []
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : all.push(p) } }
walk(dist)
const ALLOWED = [/^index\.html$/, /^_headers$/, /^assets\/(index|Drawing|Snippet|boq|feedback|pdf|place|session|state|rolldown-runtime|preload-helper|[a-z]+)-[\w-]{8}\.(js|css)$/i, /^assets\/pdf\.worker\.min-[\w-]{8}\.mjs$/]
let failed = 0
const say = (name, ok) => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name) }
const names = all.map((f) => relative(dist, f).replaceAll('\\', '/')), strange = names.filter((n) => !ALLOWED.some((a) => a.test(n)))
console.log('     files that would be published', count(all), strange.length ? `| not on the list: ${strange.join(', ')}` : '')
say('only files on the allow-list are in the folder', strange.length === 0 && names.includes('index.html') && names.includes('_headers'))
const text = all.map((f) => readFileSync(f, 'utf8')).join('\n')
say('no source map, no address of this computer, no e-mail address of a person', !/sourceMappingURL=/.test(text) && !/[A-Za-z]:[\\/]{1,2}Users/i.test(text) && !/@gmail\.com/i.test(text))
say('no secret or token', !/CLOUDFLARE_API|Bearer [A-Za-z0-9]{12}|sk-[A-Za-z0-9]{20}|-----BEGIN/.test(text) && !(existsSync('../data/trial/access_token.txt') && text.includes(readFileSync('../data/trial/access_token.txt', 'utf8').trim())))
say('no estimate is built in, and no review file', !/id="barline-snapshot-v1"[^>]*>\s*[A-Za-z0-9+/=]{20}/.test(text) && !/id="barline-snapshot-v1"/.test(readFileSync(join(dist, 'index.html'), 'utf8')) && !/combined_v\d|private-release/.test(text))
if (process.argv[2]) {
  const p = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  // Texts that belong to this project alone. Short bar notes also stand in the invented examples and prove nothing.
  const own = new Set([p.name, ...p.sources.flatMap((s) => [s.sha256, s.fileName, s.fileName.replace(/\.pdf$/i, '')]), ...(p.questions ?? []).flatMap((q) => [q.title, q.question, q.interpretation]), ...p.fields.flatMap((f) => [...f.evidence.map((b) => b.rect.join(',')), ...f.readings.map((r) => r.raw)])].filter((t) => typeof t === 'string' && t.length >= 14))
  // A general title without any number that the invented examples also use is not private. It is counted, not hidden.
  const demos = readFileSync('src/synthetic/demos.ts', 'utf8'), hits = [...own].filter((t) => text.includes(t))
  const general = hits.filter((t) => !/\d/.test(t) && demos.includes(t) && (p.questions ?? []).some((q) => q.title === t))
  const found = hits.filter((t) => !general.includes(t))
  console.log('     general titles shared with the invented examples', count(general))
  console.log('     private texts looked for', count(own), '| found', count(found))
  say('nothing of the private project is in the public files', own.size > 500 && found.length === 0)
}
process.exitCode = failed ? 1 : 0
