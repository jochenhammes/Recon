/**
 * Content Security Policy of Recon Studio.
 *
 * The browser enforces it at engine level: the page and its workers may connect to their own origin only, so image
 * data cannot be sent to another server even by modified or injected code (fetch, XHR, WebSocket, sendBeacon, image,
 * script, style and font loads and form posts are blocked). 'wasm-unsafe-eval' allows compiling WebAssembly (ONNX
 * Runtime); blob:/data: are local URLs for downloads, canvas snapshots and worker bootstrap, not network channels.
 *
 * Delivered three ways, all with this exact string:
 * - as <meta http-equiv> in the built index.html (vite.config.ts; not in `npm run dev`, which needs a WebSocket);
 * - as HTTP header by public/coi-serviceworker.js for documents and worker scripts (meta tags do not reach workers);
 * - as HTTP header by a self-hosting web server (docs/SELF-HOSTING.md).
 * src/security/csp.test.ts checks that the copies agree.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-src 'self' blob: data:",
  "manifest-src 'self'",
].join("; ");
