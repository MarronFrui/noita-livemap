// Shared by e2e-browser.mjs and parity-browser.mjs: find a Chromium, serve the built site under the Pages base path, launch.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { repoRoot } from "../lib/paths.mjs";

export function findChromium() {
  if (process.env.CHROMIUM && fs.existsSync(process.env.CHROMIUM)) return process.env.CHROMIUM;
  const cache = path.join(os.homedir(), ".cache/ms-playwright");
  if (!fs.existsSync(cache)) return null;
  for (const d of fs.readdirSync(cache).sort().reverse()) {
    for (const rel of ["chrome-linux/headless_shell", "chrome-linux/chrome", "chrome-linux64/chrome", "chrome-headless-shell-linux64/chrome-headless-shell"]) {
      const f = path.join(cache, d, rel);
      if (/^chromium/.test(d) && fs.existsSync(f)) return f;
    }
  }
  return null;
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".txt": "text/plain", ".css": "text/css" };
export function serveDist(dir, prefix = "/noita-livemap/") {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      if (!u.pathname.startsWith(prefix)) { res.writeHead(404).end("outside the base path"); return; }
      const file = path.join(dir, decodeURIComponent(u.pathname.slice(prefix.length)) || "index.html");
      if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end("not found"); return; }
      const body = fs.readFileSync(file);
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream", "Content-Length": body.length });
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}${prefix}` }));
  });
}

// -> { browser, base, close() }. url = a deployed site to test instead of ./dist (served by us under /noita-livemap/).
export async function launchSite({ url = null } = {}) {
  const exe = findChromium();
  if (!exe) { console.error("[browser] no Chromium found (set CHROMIUM=/path/to/chrome)"); process.exit(2); }
  const { chromium } = await import("playwright-core");
  let served = null, base = url;
  if (!base) {
    const dist = path.join(repoRoot, "dist");
    if (!fs.existsSync(path.join(dist, "genmap.html"))) { console.error("[browser] dist/ is not built (CI=true npm run build)"); process.exit(2); }
    served = await serveDist(dist);
    base = served.url;
  }
  const browser = await chromium.launch({ executablePath: exe, args: ["--no-sandbox"] });
  return { browser, base, async close() { await browser.close(); served?.server.close(); } };
}
