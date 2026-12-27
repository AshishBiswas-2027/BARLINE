// Which files open a review: node --experimental-strip-types scripts/test-intake.mjs. Synthetic files only.
// The cases come from the supplied kit (prompts/P011H2_kit/test-intake.mjs) and run against the code of the app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { complete, drawingsOf, EMPTY, readReviewFile, takeFiles } from '../src/review/intake.ts'
import { footingDemo } from '../src/synthetic/demos.ts'

const sha = (text) => createHash('sha256').update(text).digest('hex')
const { project } = footingDemo()
project.name = 'Δ intake </script><p>'
project.sources = [{ ...project.sources[0], sha256: sha('structural'), fileName: 'Structural.pdf' }, { ...project.sources[0], id: 'SYN-A', sha256: sha('architect!'), fileName: 'Architectural.pdf' }]
const pack = { kind: 'barline-review', version: 1, release: 'r0', project }
const tag = '<script id="barline-snapshot-v1" type="application/octet-stream">'
const inside = (value) => `${tag}${Buffer.from(JSON.stringify(value)).toString('base64')}</script>`
const file = (text, name) => new File([text], name)
const S = file('structural', 'Structural.pdf'), A = file('architect!', 'Architectural.pdf'), html = file(`<!doctype html><script>globalThis.ran = true</script>${inside(pack)}`, 'Review.html'), json = file(JSON.stringify(project), 'project.json')
const give = async (...steps) => { let now = EMPTY; for (const s of steps) now = await takeFiles(now, s); return now }

for (const [name, steps] of Object.entries({
  'all three together': [[html, A, S]], 'drawings first, one by one': [[A], [S], [html]], 'review file first, structural then architectural': [[html], [S], [A]], 'review file first, architectural then structural': [[html], [A], [S]],
  'both drawings together after the file': [[html], [S, A]], 'an old project file': [[json], [A, S]],
})) test(`opens: ${name}`, async () => {
  const now = await give(...steps)
  assert.ok(complete(now)); assert.deepEqual(now.messages, []); assert.deepEqual(now.review.project, project)
  assert.deepEqual(drawingsOf(now).map((d) => d.pdf.name), ['Structural.pdf', 'Architectural.pdf'])
})
test('the page inside a review file never runs', async () => { await give([html]); assert.equal(globalThis.ran, undefined) })
test('a review file with two, no or damaged estimates is refused, and nothing is opened', async () => {
  for (const text of [inside(pack) + inside(pack), '<p>nothing</p>', `${tag}%%%</script>`, `${tag}${Buffer.from('{"a":').toString('base64')}</script>`]) {
    await assert.rejects(readReviewFile(file(text, 'fault.html')))
    const now = await give([file(text, 'fault.html')]); assert.equal(now.review, null); assert.equal(now.messages.length, 1)
  }
})
test('a wrong format or version is refused with a reason', async () => {
  for (const value of [{}, null, [], { ...pack, version: 2 }, { ...pack, project: { version: 9 } }]) { const now = await give([file(inside(value), 'x.html')]); assert.equal(now.review, null); assert.ok(now.messages.length) }
})
test('a wrong file never replaces a right one', async () => {
  const wrong = file('structurax', 'Structural.pdf')
  assert.equal(wrong.size, S.size)
  let now = await give([html, S], [wrong]); assert.ok(!complete(now)); assert.match(now.messages[0], /its contents differ/); assert.equal(drawingsOf(now)[0].pdf.sha, sha('structural'))
  now = await takeFiles(now, [file('{}', 'bad.json')]); assert.deepEqual(now.review.project, project); assert.ok(now.messages.length)
  now = await takeFiles(now, [A]); assert.ok(complete(now)); assert.deepEqual(now.messages, [])
})
test('empty, foreign and repeated files are named', async () => {
  const now = await give([html, S], [S, file('', 'empty.pdf'), file('other', 'Other.pdf'), file('x', 'notes.txt')])
  const all = now.messages.join(' ')
  for (const word of ['Structural.pdf was chosen already', 'empty.pdf is empty', 'Other.pdf is not a drawing of this project', 'notes.txt: only']) assert.ok(all.includes(word), word)
  assert.equal(now.pdfs.length, 1)
})
test('a cancelled choice changes nothing', async () => { const before = await give([html, S]); assert.deepEqual((await takeFiles(before, [])).pdfs, before.pdfs) })
test('another version of the same estimate is another project', async () => {
  const other = structuredClone(project); other.fields[0].value = 151
  const [a, b] = [await give([json]), await give([file(JSON.stringify(other), 'project.json')])]
  assert.notEqual(a.review.id, b.review.id); assert.equal((await give([html])).review.id, a.review.id)
})
