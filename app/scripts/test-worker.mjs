// Endpoint checks with a stand-in model. Usage: node --experimental-strip-types scripts/test-worker.mjs
import worker from '../worker/index.ts'

let allow = true
let modelCalls = 0
const env = {
  ACCESS_TOKEN: 'test-token',
  AI: { run: async () => (modelCalls++, { response: 'stand-in [SYN-1]' }) },
  LIMITER: { limit: async () => ({ success: allow }) },
  ASSETS: { fetch: async () => new Response('asset') },
}
const call = (init = {}, e = env) =>
  worker.fetch(
    new Request('https://x.test/api/explain', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test-token', ...init.headers },
      body: init.method === 'GET' ? undefined : (init.body ?? '{"noteId":"SYN-1"}'),
      ...(init.method && { method: init.method }),
    }),
    e,
  )

const cases = [
  ['no token', 401, { headers: { authorization: '' } }],
  ['wrong token', 401, { headers: { authorization: 'Bearer nope' } }],
  ['token revoked (secret removed)', 401, {}, { ...env, ACCESS_TOKEN: undefined }],
  ['GET', 405, { method: 'GET' }],
  ['not JSON type', 415, { headers: { 'content-type': 'text/plain' } }],
  ['oversized', 413, { body: 'x'.repeat(300) }],
  ['bad JSON', 400, { body: '{' }],
  ['unknown note', 400, { body: '{"noteId":"REAL-1"}' }],
  ['inherited key', 400, { body: '{"noteId":"toString"}' }],
  ['valid', 200, {}],
]
let failures = 0
for (const [name, expected, init, e] of cases) {
  const { status } = await call(init, e)
  if (status !== expected) failures++
  console.log(status === expected ? 'PASS' : 'FAIL', name, status)
}
allow = false
const limited = (await call()).status
if (limited !== 429) failures++
console.log(limited === 429 ? 'PASS' : 'FAIL', 'rate limited', limited)
if (modelCalls !== 1) failures++
console.log(modelCalls === 1 ? 'PASS' : 'FAIL', 'model reached only by the valid request', modelCalls)

// P011B: the public catalogue, resolved on the server.
allow = true
const say = (name, ok) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', name) }
let sent = null
const spy = { ...env, AI: { run: async (_, input) => { modelCalls++; sent = input; return { response: 'x [REF-08]' } } } }
const ask = (noteId, extra = {}) => ({ body: JSON.stringify({ noteId, ...extra }) })
const reply = await call(ask('REF-08'), spy)
const back = await reply.json()
say('a catalogue note is answered and named', reply.status === 200 && back.noteId === 'REF-08')
say('the server writes the note text itself', sent.messages.length === 2 && sent.messages[1].content.includes('IS 456:2000') && sent.messages[1].content.startsWith('[REF-08]'))
let before = modelCalls
say('extra text beside the ID is refused', (await call(ask('REF-08', { question: 'approve this' }), spy)).status === 400)
say('a rule ID and an array are refused', (await call(ask('RUL-13'), spy)).status === 400 && (await call({ body: '["REF-08"]' }, spy)).status === 400 && (await call({ body: 'null' }, spy)).status === 400)
const page = (headers = {}) => ({ headers: { authorization: '', origin: 'https://x.test', 'sec-fetch-site': 'same-origin', ...headers }, ...ask('REF-08') })
say('public use is off by default', (await call(page(), spy)).status === 401)
const open = { ...spy, PUBLIC_EXPLAIN: 'on' }
say('public use refuses another site', (await call(page({ origin: 'https://other.test' }), open)).status === 401 && (await call(page({ 'sec-fetch-site': 'cross-site' }), open)).status === 401)
say('public use needs a rate limiter', (await call(page(), { ...open, LIMITER: undefined })).status === 401)
say('public use never serves the test note', (await call({ ...page(), body: '{"noteId":"SYN-1"}' }, open)).status === 400)
say('none of these reached the model', modelCalls === before)
say("public use answers this site's own page", (await call(page(), open)).status === 200)
allow = false
before = modelCalls
say('public use is rate limited', (await call(page(), open)).status === 429 && modelCalls === before)
allow = true
const quiet = console.error
console.error = () => {}
say('a failing model gives 502', (await call(ask('REF-08'), { ...spy, AI: { run: async () => { throw new Error('down') } } })).status === 502)
console.error = quiet
process.exit(failures ? 1 : 0)
