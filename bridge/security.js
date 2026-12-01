// bridge/security.js — who may talk to the bridge.
//
// The bridge streams the player's seed, position and biome to the map. Two rules keep that to the player's own browser tabs
// (pinned by src/research/tests/generator-test/bridge-security.test.mjs):
//
//   1. It listens on the loopback interface only (127.0.0.1), never on 0.0.0.0: nothing else on the network can connect.
//   2. A browser always sends an Origin header with a WebSocket handshake, and any web page can ask a browser to connect to
//      ws://127.0.0.1:8080 — so the Origin is checked: only a page served from localhost / 127.0.0.1 / [::1] (the Node dev server,
//      `npm run preview`) or from the project's own site is accepted. A handshake with no Origin at all is not a browser (a script,
//      wscat); it can only come from this machine while the socket is loopback-only, and could read the telemetry file itself.
//
// Pure functions, no dependencies: index.js wires them into the `ws` server.

export const DEFAULT_HOST = '127.0.0.1';

// The deployed viewer (GitHub Pages: .github/workflows/deploy-pages.yml). An origin is scheme + host (+ port): every project page
// of the account shares it, so the path of the repository is not part of it.
export const SITE_ORIGINS = ['https://marronfrui.github.io'];

/** True for the loopback names a page or a listen address can use: localhost, 127.x.x.x, ::1 (bracketed or not). */
export function isLoopbackHost(host) {
  const h = String(host ?? '').trim().toLowerCase();
  return h === 'localhost' || h === '::1' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
}

/** The canonical origin (`scheme://host[:port]`, default port dropped) of an http(s) URL or origin string, or null. */
export function normalizeOrigin(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null; // "null" (a sandboxed frame, a file:// page), garbage
  }
}

/**
 * The accepted site origins: SITE_ORIGINS plus the comma-separated BRIDGE_ALLOWED_ORIGINS entries (a URL with a path is
 * reduced to its origin). Entries that are not http(s) URLs are returned in `invalid` — the caller reports them.
 * @returns {{ origins: string[], invalid: string[] }}
 */
export function parseAllowedOrigins(envValue) {
  const extra = [];
  const invalid = [];
  for (const raw of String(envValue ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const origin = normalizeOrigin(raw);
    if (origin) extra.push(origin);
    else invalid.push(raw);
  }
  return { origins: [...new Set([...SITE_ORIGINS, ...extra])], invalid };
}

/** May a handshake carrying this Origin header connect? (`allowed` = the site origins from parseAllowedOrigins.) */
export function isOriginAllowed(origin, allowed = SITE_ORIGINS) {
  if (origin == null || origin === '') return true; // not a browser — see the header
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  // `new URL` decides the host, so `http://127.0.0.1@evil.example` (host evil.example) and `http://localhost.evil.example` do not pass
  if (isLoopbackHost(new URL(normalized).hostname)) return true;
  return allowed.includes(normalized);
}

/**
 * The `verifyClient` callback of a `ws` server (asynchronous form): a refused handshake gets an HTTP 403 and `onReject(origin)`.
 * @param {string[]} allowed the site origins
 * @param {(origin: string | undefined) => void} [onReject]
 */
export function makeVerifyClient(allowed, onReject = () => {}) {
  return ({ origin }, done) => {
    if (isOriginAllowed(origin, allowed)) return done(true);
    onReject(origin);
    return done(false, 403, 'Forbidden origin');
  };
}
