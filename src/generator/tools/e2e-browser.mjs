// e2e-browser — drive the BUILT site in a real (headless) Chromium, the way a visitor of the GitHub Pages deployment does.
//
//   npm run build && npm run e2e:browser            (CI=true npm run build: the /noita-livemap/ base path, as on Pages)
//   node src/generator/tools/e2e-browser.mjs [--url https://…/noita-livemap/] [--shots <dir>] [--only name,name]
//
// Without --url it serves ./dist itself under /noita-livemap/. Chromium: $CHROMIUM, else Playwright's cached headless shell / chrome.
// Every scenario asserts on the page's own DOM / canvas / status line and collects console errors + failed requests; a screenshot of
// each is written to --shots (default: a temp dir). Exit 1 on any failure. Not part of `npm test` (it needs a browser and takes minutes).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchSite } from "./browser-harness.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const only = opt("--only") ? new Set(opt("--only").split(",")) : null;
const shots = opt("--shots", fs.mkdtempSync(path.join(os.tmpdir(), "e2e-shots-")));
fs.mkdirSync(shots, { recursive: true });

const { browser, base, close } = await launchSite({ url: opt("--url") });

// ------------------------------------------------------------------ helpers
const t0 = Date.now();
const stamp = () => `${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openPage(query = "") {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(`pageerror: ${String(e).slice(0, 300)}`));
  page.on("console", (m) => { if (m.type() === "error") page.problems.push(`console.error: ${m.text().slice(0, 300)}`); });
  page.on("requestfailed", (r) => page.problems.push(`request failed: ${r.url().slice(0, 120)} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) page.problems.push(`HTTP ${r.status()}: ${r.url().slice(0, 120)}`); });
  await page.goto(`${base}genmap.html${query}`, { waitUntil: "domcontentloaded" });
  return page;
}
const statusOf = (page) => page.evaluate(() => document.getElementById("status")?.textContent ?? "");
async function until(page, what, fn, { timeout = 120_000, every = 300 } = {}) {
  const t = Date.now();
  let last;
  for (;;) {
    last = await page.evaluate(fn).catch((e) => `(eval failed: ${e.message})`);
    if (last === true) return;
    if (Date.now() - t > timeout) throw new Error(`timed out (${Math.round(timeout / 1000)} s) waiting for ${what}; status: "${await statusOf(page)}"; last: ${JSON.stringify(last)?.slice(0, 200)}`);
    await sleep(every);
  }
}
// the map is "idle": no generation line and no tile loading line
const IDLE = () => { const s = document.getElementById("status")?.textContent ?? ""; return /^seed \d+, z\d/.test(s) && !/generating|loading|failed/.test(s); };
const canvasStats = (page) => page.evaluate(() => {
  const c = document.getElementById("cv"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let lit = 0; const colours = new Set();
  for (let i = 0; i < d.length; i += 4 * 7) { if (d[i] + d[i + 1] + d[i + 2] > 40) lit++; colours.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4); }
  return { lit, colours: colours.size, samples: Math.ceil(d.length / 28) };
});
const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// ------------------------------------------------------------------ scenarios (each opens its own page: a fresh worker, a fresh heap)
const scenarios = {
  async "loads the map for a seed in the browser (no server)"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the game data + the world", IDLE);
    const s = await canvasStats(page);
    assert(s.lit / s.samples > 0.15 && s.colours > 12, `the canvas looks empty: ${JSON.stringify(s)}`);
    const panel = await page.evaluate(() => document.getElementById("telemetry")?.textContent ?? ""); // the whole box: its text is in the DOM folded or not
    assert(/runs in your browser/.test(panel) && /belong to Nolla Games/.test(panel) && /not affiliated with Nolla Games/.test(panel), `browser panel / disclaimer missing: ${panel.slice(0, 200)}`);
    await shot(page, "01-map");
    // the whole info box folds onto its header line (its text stays in the DOM: the disclaimer is read from there)
    const boxH = () => page.evaluate(() => Math.round(document.getElementById("telemetry").getBoundingClientRect().height));
    const open = await boxH();
    await page.click("#tl-top .pfold"); await sleep(300);
    const folded = await boxH();
    assert(folded < 60 && folded < open, `the info box did not fold onto one line: ${open} px -> ${folded} px`);
    assert(/belong to Nolla Games/.test(await page.evaluate(() => document.getElementById("telemetry").textContent)), "the disclaimer left the DOM when the box folded");
    await shot(page, "01b-map-box-folded");
    await page.click("#tl-top .pfold"); await sleep(300);
    assert((await boxH()) === open, "the info box did not unfold again");
    return page;
  },

  async "Wand / Items overlay: report derived from the open world, marks drawn, icons served from the pack"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the map", IDLE);
    await page.click("#spawns");
    await until(page, "the spawn report", () => /^\d+ wands \/ items loaded/.test(document.getElementById("status")?.textContent ?? ""), { timeout: 180_000 });
    const info = await page.evaluate(() => {
      const panel = document.getElementById("spawnpanel"), text = panel.innerText.replace(/\s+/g, " ");
      const count = (label) => Number(new RegExp(label + " (\\d+)").exec(text)?.[1] ?? 0);
      const imgs = [...panel.querySelectorAll("img")];
      return { total: Number(/^\d+/.exec(document.getElementById("status").textContent)[0]), orbs: count("Orbs"), wands: count("Wands"), chests: count("Chests"), perks: count("Perks"),
        imgs: imgs.length, loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length, blob: imgs.filter((i) => i.src.startsWith("blob:")).length };
    });
    assert(info.total > 1000 && info.orbs === 11 && info.wands > 100 && info.chests > 20 && info.perks > 5, `the report looks wrong: ${JSON.stringify(info)}`); // seed 8675309: 4010 spawns, 11 orbs
    assert(info.imgs >= 1 && info.loaded === info.imgs && info.blob === info.imgs, `panel icons are not all served from the pack: ${JSON.stringify(info)}`);
    await shot(page, "02-spawns");
    // the button only toggles the PANEL: closing it keeps the marks of the checked lines on the map (a redraw is forced by a resize event)
    const panelShown = () => page.evaluate(() => getComputedStyle(document.getElementById("spawnpanel")).display !== "none");
    const marks = () => page.evaluate(() => { window.dispatchEvent(new Event("resize")); return document.getElementById("cv").toDataURL(); });
    await until(page, "the map to settle", IDLE, { timeout: 120_000 }); // the start view of seed 8675309 has marks in it (the screenshot above)
    const withPanel = await marks();
    await page.click("#spawns");
    assert(!(await panelShown()), "the second press of Wand / Items did not close the panel");
    assert((await marks()) === withPanel, "closing the Wand / Items panel changed the map: the marks of the checked lines must stay");
    await page.click("#spawns");
    assert(await panelShown(), "the third press did not reopen the panel");
    await page.click('#spawnpanel button[data-none="1"]');
    assert((await marks()) !== withPanel, "unchecking every line left the marks on the map (or none were in view to begin with)");
    await page.click('#spawnpanel button[data-all="1"]');
    return page;
  },

  async "search: the autocomplete lists names with the game's icons, Enter goes to the first mark and tours the others, the marks come on without the legend panel, Esc lets go"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the map", IDLE);
    await page.fill("#searchinp", "bomb"); // typing turns the overlay on and asks for the report
    await until(page, "the dropdown rows with their icons loaded", () => {
      const rows = [...document.querySelectorAll("#searchlist .row:not(.msg)")], imgs = rows.flatMap((r) => [...r.querySelectorAll("img")]);
      return rows.length >= 2 && imgs.length >= 1 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    }, { timeout: 180_000 });
    const info = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#searchlist .row:not(.msg)")], imgs = rows.flatMap((r) => [...r.querySelectorAll("img")]);
      return { n: rows.length, imgs: imgs.length, blob: imgs.filter((i) => i.src.startsWith("blob:")).length, first: rows[0].querySelector(".nm")?.textContent, count: rows[0].querySelector(".n")?.textContent,
        panel: getComputedStyle(document.getElementById("spawnpanel")).display, box: (({ left, top, width }) => ({ x: Math.round(left), y: Math.round(top), w: Math.round(width) }))(document.getElementById("searchbox").getBoundingClientRect()) };
    });
    assert(info.imgs === info.blob && /bomb/i.test(info.first) && Number(info.count) >= 1, `the autocomplete rows look wrong: ${JSON.stringify(info)}`);
    assert(info.panel === "none", "searching opened the Wand / Items panel (it should only turn the marks on)");
    assert(info.box.y === 8 && info.box.x > 300 && info.box.x + info.box.w < 1040, `the search card is not at the top centre between WORLD and the right-hand cards: ${JSON.stringify(info.box)}`);
    await shot(page, "07a-search-list");
    await page.press("#searchinp", "Enter");
    await until(page, "the tour counter", () => /^1 \/ \d+$/.test(document.getElementById("searchcnt")?.textContent ?? ""), { timeout: 20_000 });
    await sleep(1500);
    await shot(page, "07b-search-picked");
    await page.press("#searchinp", "Escape");
    await sleep(300);
    const after = await page.evaluate(() => ({ value: document.getElementById("searchinp").value, counterHidden: document.getElementById("searchcnt").hidden }));
    assert(after.value === "" && after.counterHidden, `Esc did not clear the search: ${JSON.stringify(after)}`);
    return page;
  },

  async "my save: a picked save folder sets the unlocks of the report (file names only), is remembered, and can be forgotten"() {
    // a synthetic save00: five unlock flags in persistent/flags + files that must be ignored (a folder of the world, the player)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-save-"));
    const flags = ["action_bomb", "action_acid_trail", "card_unlocked_duplicate", "progress_ending0", "action_homing"];
    fs.mkdirSync(path.join(dir, "save00/persistent/flags"), { recursive: true });
    fs.mkdirSync(path.join(dir, "save00/world"), { recursive: true });
    for (const f of flags) fs.writeFileSync(path.join(dir, "save00/persistent/flags", f), "");
    fs.writeFileSync(path.join(dir, "save00/player.xml"), "<Entity/>");
    fs.writeFileSync(path.join(dir, "save00/world/world_state.xml"), "<WorldState/>");
    try {
      const page = await openPage("?seed=8675309");
      await until(page, "the map", IDLE);
      await page.evaluate(() => { // record the spawn reports the page receives
        window.__reports = [];
        const json = Response.prototype.json;
        Response.prototype.json = async function () { const d = await json.call(this); if (d && Array.isArray(d.spawns)) window.__reports.push({ unlocks: d.unlocks, flags: d.flags, count: d.count }); return d; };
      });
      const row = await page.evaluate(() => ({ shown: getComputedStyle(document.getElementById("saverow")).display !== "none", opt: document.querySelector('#unlocks option[value="save"]')?.textContent, sel: document.getElementById("unlocks").value }));
      assert(row.shown && row.opt === "my save…" && row.sel === "all", `the save row / option is missing: ${JSON.stringify(row)}`);
      await page.setInputFiles("#savepick", path.join(dir, "save00")); // the folder dialog's answer
      await until(page, "the save to be loaded", () => document.getElementById("unlocks").value === "save", { timeout: 15_000 });
      const after = await page.evaluate(() => ({ opt: document.querySelector('#unlocks option[value="save"]').textContent, note: document.getElementById("savenote").textContent, stored: localStorage.getItem("noita-livemap:save-flags") }));
      assert(after.opt === "my save" && /5 unlock flags from save00/.test(after.note) && JSON.parse(after.stored).flags.length === 5, `the save did not load: ${JSON.stringify(after).slice(0, 300)}`);
      await page.click("#spawns");
      await until(page, "the report under my save", () => window.__reports.some((r) => r.unlocks === "save" && r.flags === 5), { timeout: 180_000 });
      await shot(page, "02b-my-save");
      await page.click("#forgetsave");
      const gone = await page.evaluate(() => ({ sel: document.getElementById("unlocks").value, stored: localStorage.getItem("noita-livemap:save-flags"), opt: document.querySelector('#unlocks option[value="save"]').textContent }));
      assert(gone.sel === "all" && gone.stored === null && gone.opt === "my save…", `the save was not forgotten: ${JSON.stringify(gone)}`);
      return page;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },

  async "Fungal shifts and Alchemy recipes panels (Noitool's wasm engines from <site>/fungal/)"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the map", IDLE);
    await page.click("#fungal");
    await until(page, "the fungal shifts", () => document.querySelectorAll("#fungalpanel tr").length >= 10);
    const shifts = await page.evaluate(() => document.querySelectorAll("#fungalpanel tr").length);
    await page.click("#alchemy");
    await until(page, "the alchemy recipes", () => /lively|healthium|midas|precursor/i.test(document.getElementById("alchpanel")?.textContent ?? ""));
    const err = await page.evaluate(() => (document.querySelector("#fungalpanel .err, #alchpanel .err")?.textContent ?? ""));
    assert(!err, `a panel reported an error: ${err}`);
    await shot(page, "03-tools");
    return { page, note: `${shifts} fungal rows` };
  },

  async "Perks & rerolls: the perk deck panel; a reroll and a pick change the rows, cost the game's price, and are remembered across a reload"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the map", IDLE);
    await page.click("#perks");
    await until(page, "the seven holy mountains' perk rows", () => document.querySelectorAll("#perkpanel .mount").length === 7, { timeout: 240_000 });
    const rows = () => page.evaluate(() => [...document.querySelectorAll("#perkpanel .mount")].map((m) => [...m.querySelectorAll("button.pk")].map((b) => b.textContent.trim())));
    const before = await rows();
    assert(before.every((r) => r.length === 3 && r.every(Boolean)), `the rows look wrong: ${JSON.stringify(before)}`);
    const deck = await page.evaluate(() => ({ n: document.querySelectorAll("#perkpanel ol.deck li").length, icons: [...document.querySelectorAll("#perkpanel img")].filter((i) => i.complete && i.naturalWidth > 0 && i.src.startsWith("blob:")).length }));
    assert(deck.n > 90 && deck.icons > 20, `the deck list / its icons (served from the pack) are missing: ${JSON.stringify(deck)}`);
    await page.click('#perkpanel button[data-reroll="1"]'); // a reroll of the second mountain: three new perks, the next price doubles
    const after = await rows();
    assert(JSON.stringify(after[1]) !== JSON.stringify(before[1]) && JSON.stringify(after.filter((_, i) => i !== 1)) === JSON.stringify(before.filter((_, i) => i !== 1)), `the reroll changed the wrong rows: ${JSON.stringify([before[1], after[1]])}`);
    const cost = await page.evaluate(() => document.querySelectorAll("#perkpanel .mount")[1].querySelector(".rr").textContent);
    assert(/next costs 400 gold/.test(cost) && /spent here: 200/.test(cost), `the reroll price is wrong: ${cost}`);
    await page.click('#perkpanel button.pk[data-r="0"][data-i="0"]'); // pick the first perk of the first mountain
    assert(await page.evaluate(() => document.querySelector('#perkpanel button.pk[data-r="0"][data-i="0"]').classList.contains("picked")), "the pick was not marked");
    await shot(page, "03b-perks");
    await page.reload({ waitUntil: "domcontentloaded" }); // the choices are kept per seed in this browser
    await until(page, "the map", IDLE);
    await page.click("#perks");
    await until(page, "the rows again", () => document.querySelectorAll("#perkpanel .mount").length === 7, { timeout: 240_000 });
    const again = await rows();
    assert(JSON.stringify(again) === JSON.stringify(after), `the choices were not remembered: ${JSON.stringify(again[1])} vs ${JSON.stringify(after[1])}`);
    assert(await page.evaluate(() => document.querySelector('#perkpanel button.pk[data-r="0"][data-i="0"]').classList.contains("picked")), "the pick was not remembered");
    await page.click("[data-reset]"); // reset: back to the game's own rows
    assert(JSON.stringify(await rows()) === JSON.stringify(before), "reset did not restore the game's rows");
    return page;
  },

  async "cards: drag one by its header, dock it to the left / top edge, fold it, keep the layout across a reload, reset it"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the cards to be wired", () => !!document.querySelector("#ui .pfold"), { timeout: 120_000 });
    const rect = (id) => page.evaluate((i) => { const el = document.getElementById(i), cs = getComputedStyle(el); if (cs.display === "none") return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), folded: el.classList.contains("folded") }; }, id);
    const rects = async () => Object.fromEntries(await Promise.all(["ui", "telemetry", "fungalpanel", "alchpanel"].map(async (id) => [id, await rect(id)])));
    const overlapping = (r) => { const v = Object.entries(r).filter(([, b]) => b), out = []; for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) { const [a, A] = v[i], [b, B] = v[j]; if (A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h) out.push(`${a} / ${b}`); } return out; };
    const head = async (id) => page.evaluate((i) => { const r = document.querySelector(`#${i} .head`).getBoundingClientRect(); return { x: r.left + 24, y: r.top + r.height / 2 }; }, id);
    const drag = async (id, to) => { const h = await head(id); await page.mouse.move(h.x, h.y); await page.mouse.down(); await page.mouse.move(h.x + 12, h.y + 12, { steps: 3 }); await page.mouse.move(to.x, to.y, { steps: 10 }); await sleep(300); const duringPan = await page.evaluate(() => document.getElementById("cv").classList.contains("dragging")); await page.mouse.up(); await sleep(450); assert(!duringPan, "dragging a card panned the map"); };
    await page.click("#fungal"); await page.click("#alchemy");
    await until(page, "the two panels", () => document.querySelectorAll("#fungalpanel tr").length >= 10 && /lively|midas|precursor/i.test(document.getElementById("alchpanel")?.textContent ?? ""));
    await sleep(500);
    let r = await rects();
    assert(r.ui.x === 8 && r.ui.y === 8, `WORLD is not top-left by default: ${JSON.stringify(r.ui)}`);
    assert(r.fungalpanel.x + r.fungalpanel.w <= 1280 - 8 + 1 && r.fungalpanel.x > 640, `Fungal shifts is not docked on the right by default: ${JSON.stringify(r.fungalpanel)}`);
    assert(overlapping(r).length === 0, `cards overlap by default: ${overlapping(r)}`);
    await drag("ui", { x: 640, y: 380 }); // free floating
    r = await rects();
    assert(r.ui.x > 300 && r.ui.y > 100, `WORLD did not move to where it was dropped: ${JSON.stringify(r.ui)}`);
    await drag("fungalpanel", { x: 6, y: 300 }); // the left edge
    await drag("alchpanel", { x: 700, y: 4 }); // the top edge
    r = await rects();
    assert(r.fungalpanel.x === 8 && r.alchpanel.y === 8, `the cards did not dock to the left / top edge: ${JSON.stringify([r.fungalpanel, r.alchpanel])}`);
    assert(overlapping({ fungalpanel: r.fungalpanel, alchpanel: r.alchpanel, telemetry: r.telemetry }).length === 0, `docked cards overlap: ${overlapping(r)}`);
    await shot(page, "03c-cards");
    await page.click("#alchpanel .pfold"); await sleep(400); // fold it onto its header
    const folded = await rect("alchpanel");
    assert(folded.folded && folded.h < 60, `the card did not fold onto its header: ${JSON.stringify(folded)}`);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("noita-livemap:panels")).panels);
    assert(saved.fungalpanel.dock === "left" && saved.alchpanel.dock === "top" && saved.alchpanel.folded === true && saved.ui.dock === null, `the layout was not saved: ${JSON.stringify(saved).slice(0, 300)}`);
    const before = await rects();
    await page.reload({ waitUntil: "domcontentloaded" });
    await until(page, "the cards to be wired", () => !!document.querySelector("#ui .pfold"), { timeout: 120_000 });
    await page.click("#fungal"); await page.click("#alchemy"); await sleep(800);
    const after = await rects();
    assert(JSON.stringify([after.ui, after.fungalpanel, after.alchpanel]) === JSON.stringify([before.ui, before.fungalpanel, before.alchpanel]), `the layout was not remembered across a reload: ${JSON.stringify(before)} vs ${JSON.stringify(after)}`);
    await page.click("#resetlayout"); await sleep(500);
    r = await rects();
    assert(r.ui.x === 8 && r.ui.y === 8 && r.fungalpanel.x > 640 && !r.alchpanel.folded, `reset layout did not restore the first-visit layout: ${JSON.stringify(r)}`);
    return page;
  },

  async "another seed, then NG+ and Nightmare: the world worker is replaced each time"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the first map", IDLE);
    await page.fill("#seed", "555"); await page.click("#load");
    await until(page, "seed 555", () => /^seed 555, z\d/.test(document.getElementById("status")?.textContent ?? "") && !/generating|loading|failed/.test(document.getElementById("status").textContent));
    await page.fill("#ngn", "1"); await page.click("#load");
    await until(page, "NG+1", IDLE, { timeout: 150_000 });
    await shot(page, "04-ng1");
    await page.fill("#ngn", "0"); await page.selectOption("#mode", "nightmare"); await page.click("#load");
    await until(page, "Nightmare", IDLE, { timeout: 150_000 });
    const s = await canvasStats(page);
    assert(s.lit / s.samples > 0.1, `Nightmare canvas empty: ${JSON.stringify(s)}`);
    await shot(page, "05-nightmare");
    return page;
  },

  async "zones overlay, wheel zoom out to the coarsest level and back, regen"() {
    const page = await openPage("?seed=8675309");
    await until(page, "the map", IDLE);
    await page.click("#zones");
    await until(page, "the zones", () => document.getElementById("legend")?.style.display !== "none");
    await page.mouse.move(640, 400);
    for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 600); await sleep(120); } // wheel down = zoom out
    await until(page, "the zoom to settle", () => Number(document.getElementById("zlabel")?.textContent) >= 5.5, { timeout: 30_000 });
    const z = await page.evaluate(() => Number(document.getElementById("zlabel").textContent));
    assert(z <= 8.05, `zoom went past the coarsest level (8): ${z}`);
    await until(page, "coarse tiles", IDLE, { timeout: 180_000 });
    await shot(page, "06-zoomed-out");
    await page.click("#regen");
    await until(page, "the regenerated map", IDLE, { timeout: 180_000 });
    return page;
  },
};

// ------------------------------------------------------------------ run
let failed = 0;
for (const [name, fn] of Object.entries(scenarios)) {
  if (only && ![...only].some((o) => name.includes(o))) continue;
  const t = Date.now();
  let page = null;
  try {
    const r = await fn();
    page = r?.page ?? r;
    const problems = page?.problems ?? [];
    if (problems.length) throw new Error(`the page reported ${problems.length} problem(s):\n      ${[...new Set(problems)].slice(0, 6).join("\n      ")}`);
    console.log(`${stamp()} ✓ ${name} (${((Date.now() - t) / 1000).toFixed(0)}s${r?.note ? `, ${r.note}` : ""})`);
  } catch (e) {
    failed++;
    console.log(`${stamp()} ✗ ${name}\n      ${String(e.message ?? e).split("\n").join("\n      ")}`);
    try { const pg = (await browser.contexts()).flatMap((c) => c.pages()).at(-1); if (pg) await shot(pg, `FAIL-${failed}`); } catch { /* best effort */ }
  } finally {
    for (const c of browser.contexts()) for (const p of c.pages()) await p.close().catch(() => {});
  }
}
console.log(failed ? `\n[e2e] ${failed} scenario(s) FAILED — screenshots: ${shots}` : `\n[e2e] all scenarios passed — screenshots: ${shots}`);
await close();
process.exit(failed ? 1 : 0);
