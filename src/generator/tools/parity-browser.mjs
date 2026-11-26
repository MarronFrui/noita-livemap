// parity-browser — does the generator in the BROWSER (the built site, the game-data pack) produce what the Node generator produces from
// the FULL game data? The strongest end-to-end check of the Pages site.
//
//   CI=true npm run build && npm run parity:browser [-- --jobs seed:ng:pw:mode,… ] [--url https://…/noita-livemap/]
//
// Per job: the reference = a fresh Node process running the generator on the real data dir (validate-data-pack.mjs --child: 7 tiles — six at
// z0, one at z3 — and the whole spawn report, sha1 each); the subject = the page's own generator client (generator-client.js) rendering the
// same 7 tiles into canvases and building the same report in a worker. Any differing hash fails the run. Needs the game data on this machine
// (for the reference) and a Chromium (see browser-harness.mjs). Jobs run one after the other: a world is ~1.5 GB in either place.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { launchSite } from "./browser-harness.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const JOBS = (opt("--jobs") ?? "8675309:0:0:,78633191:1:0:,4242:0:0:nightmare,555:0:-1:,123456789:0:1:").split(",").map((j) => j.split(":"));
const VALIDATE = fileURLToPath(new URL("./validate-data-pack.mjs", import.meta.url));

function nodeReference([seed, ng, pw, mode]) {
  const r = spawnSync(process.execPath, ["--max-old-space-size=3500", VALIDATE, "--child", seed, ng, pw, mode ?? ""], { encoding: "utf8", maxBuffer: 1 << 26 });
  try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); }
  catch { throw new Error(`the Node reference run failed (exit ${r.status}): ${(r.stderr || r.stdout).slice(-400)}`); }
}

const { browser, base, close } = await launchSite({ url: opt("--url") });
const page = await browser.newPage();
const problems = [];
page.on("pageerror", (e) => problems.push(`pageerror: ${String(e).slice(0, 300)}`));
page.on("console", (m) => { if (m.type() === "error") problems.push(`console.error: ${m.text().slice(0, 300)}`); });
await page.goto(`${base}genmap.html?seed=1`, { waitUntil: "domcontentloaded" }); // any page of the site: the client module is used directly
await page.waitForTimeout(500);

const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`;
let bad = 0;
for (const job of JOBS) {
  const [seed, ng, pw, mode] = job;
  const label = `seed ${seed} ng ${ng} pw ${pw} ${mode || "main"}`.padEnd(34);
  try {
    const ref = nodeReference(job);
    const res = await page.evaluate(async ({ seed, ng, pw, mode }) => {
      const sha = async (u8) => [...new Uint8Array(await crypto.subtle.digest("SHA-1", u8))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
      window.__gen ??= await (await import(new URL("generator-client.js", location.href))).createBrowserGenerator({});
      const g = window.__gen, q = `ng=${ng}&pw=${pw}${mode ? `&mode=${mode}` : ""}`;
      const out = { hashes: {}, timing: {} };
      let t = performance.now();
      for (;;) { const s = await (await g.fetch(`/gen/status/${seed}?${q}`)).json(); if (s.failed) throw new Error(s.failed); if (s.ready) break; await new Promise((r) => setTimeout(r, 200)); }
      out.timing.worldS = +((performance.now() - t) / 1000).toFixed(1);
      t = performance.now();
      for (const [z, x, y] of [[0, 35, 62], [0, 40, 63], [0, 35, 88], [0, 36, 55], [0, 35, 20], [0, 35, 125], [3, 4, 7]]) {
        const cv = g.makeTileImage();
        await new Promise((res, rej) => { cv.onload = res; cv.onerror = () => rej(new Error(`tile ${z}/${x}/${y} failed`)); cv.src = `/gen/tile/${seed}/${z}/${x}/${y}.png?${q}`; });
        out.hashes[`tile z${z} ${x}_${y}`] = await sha(cv.getContext("2d").getImageData(0, 0, 512, 512).data);
      }
      out.timing.tilesS = +((performance.now() - t) / 1000).toFixed(1);
      t = performance.now();
      const rep = await (await g.fetch(`/gen/spawns/${seed}?unlocks=all&${q}`)).json();
      out.timing.reportS = +((performance.now() - t) / 1000).toFixed(1);
      const { unlocks, ng: _n, gameMode, ...bare } = rep; // the keys the client adds (the report carries its own `pw`)
      out.hashes.report = await sha(new TextEncoder().encode(JSON.stringify(bare)));
      out.spawns = rep.count ?? null; out.errors = rep.errors?.length ?? 0;
      return out;
    }, { seed, ng, pw, mode });
    const keys = Object.keys(ref.hashes), diff = keys.filter((k) => ref.hashes[k] !== res.hashes[k]);
    if (diff.length) bad++;
    console.log(`${stamp()} ${diff.length ? "✗ DIFF" : "✓ same"} ${label} ${keys.length} hashes, spawns ${ref.spawns}/${res.spawns}, browser: world ${res.timing.worldS}s tiles ${res.timing.tilesS}s report ${res.timing.reportS}s${diff.length ? `\n      differs: ${diff.join(", ")}` : ""}`);
  } catch (e) { bad++; console.log(`${stamp()} ✗ FAIL ${label} ${String(e.message ?? e).split("\n")[0]}`); }
}
if (problems.length) { bad++; console.log(`the page reported ${problems.length} problem(s):\n  ${[...new Set(problems)].slice(0, 6).join("\n  ")}`); }
console.log(bad ? `[parity] FAILED` : `[parity] OK: ${JOBS.length}/${JOBS.length} jobs identical to the Node generator on the full game data`);
await close();
process.exit(bad ? 1 : 0);
