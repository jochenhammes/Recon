import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { CSP } from './src/security/csp.ts'

// Cross-origin isolation (SharedArrayBuffer → several CPU threads for ONNX Runtime) for `npm run dev` and
// `npm run preview`; on GitHub Pages public/coi-serviceworker.js adds these headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// Content Security Policy as <meta> in the built page only (the dev server needs a WebSocket for hot reload).
const csp: Plugin = {
  name: 'recon-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
}

// https://vite.dev/config/
export default defineConfig({
  base: '/Recon/',
  plugins: [react(), csp],
  server: { headers: isolation },
  preview: { headers: isolation },
})
