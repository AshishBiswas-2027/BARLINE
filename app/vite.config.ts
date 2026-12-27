import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** The headers of the public site, also used by the local preview, so that the browser tests run under the same security policy. */
const headers = Object.fromEntries(readFileSync(new URL('./public/_headers', import.meta.url), 'utf8').split('\n').filter((l) => /^\s+\S/.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }))
export default defineConfig({ plugins: [react()], preview: { headers } })
