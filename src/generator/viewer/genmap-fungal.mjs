// The genmap viewer's FUNGAL SHIFT panel — pure logic (browser + node).
//
// The shift sequence is NOT ours: it is Noitool's own engine (github.com/TwoAbove/noita-tools, MIT;
// plain clone in vendor/noita-tools), used as shipped:
// its compiled Zig module FungalShift.wasm (src/services/SeedInfo/wasm/entries/fungal.zig), its
// material-id order (wasm/materials.ts `wasmMaterials`) and its material names / colours
// (SeedInfo/data/materials.json + public/locales/en/materials.json). The genmap server serves those
// files (/fungal/*); this module only calls the engine and shapes rows. src/research/tests/generator-test/genmap-fungal.test.mjs
// replays Noitool's own spec vector (Fungal.spec.ts, seed 123) through the same wasm.

export const MAX_SHIFTS = 20; // the game caps the shift count (Noitool asks the engine for 20)
export const COOLDOWN_S = 300; // 5 min between shifts (Noitool's countdown)

// materials.ts source -> the wasm material-id order (index = the id the engine returns)
export function parseWasmMaterials(tsText) {
  const m = /export const wasmMaterials = \[([\s\S]*?)\] as const/.exec(tsText);
  if (!m) throw new Error("wasmMaterials array not found in materials.ts");
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

// "#RRGGBBAA" from Noitool's materials.json `color` (already RRGGBBAA), or null
const cssColor = (c) => (/^[0-9a-f]{8}$/i.test(c ?? "") ? `#${c.toLowerCase()}` : null);
const humanize = (id) => String(id).replace(/_/g, " ");

// [{ id, name, color }] indexed by wasm material id — the table the panel draws with
export function buildMaterialTable(wasmIds, materialsJson, localeJson) {
  return wasmIds.map((id) => {
    const mat = materialsJson[id] ?? {};
    const name = localeJson[mat.ui_name] ?? localeJson[`$mat_${id}`] ?? humanize(id);
    return { id, name, color: cssColor(mat.color) };
  });
}

// the WebAssembly exports of FungalShift.wasm, from its bytes
export async function instantiateFungal(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
}

// The seed's shifts as Noitool's FungalShiftInfoProvider.provide() returns them (material ids are names):
// [{ flaskFrom, flaskTo, from: [ids], to, gold_to_x, grass_to_x }]
export function pickShifts(fungal, wasmIds, seed, max = MAX_SHIFTS) {
  const name = (i) => wasmIds[i] ?? "";
  const n = fungal.PickFungal(seed >>> 0, max);
  const out = [];
  for (let i = 0; i < n; i++) {
    const from = [];
    for (let j = 0, c = fungal.GetFungalFromCount(i); j < c; j++) from.push(name(fungal.GetFungalFromMaterial(i, j)));
    out.push({
      flaskTo: Boolean(fungal.GetFungalFlaskTo(i)),
      flaskFrom: Boolean(fungal.GetFungalFlaskFrom(i)),
      from,
      to: name(fungal.GetFungalTo(i)),
      gold_to_x: name(fungal.GetFungalGoldToX(i)),
      grass_to_x: name(fungal.GetFungalGrassToX(i)),
    });
  }
  return out;
}

// One display entry per NAME: static variants (acid_gas / acid_gas_static, ...) share one line,
// like Noitool's FungalMaterialList.
export function groupByName(ids, table) {
  const byId = new Map(table.map((m) => [m.id, m]));
  const groups = new Map();
  for (const id of ids) {
    const m = byId.get(id) ?? { id, name: humanize(id), color: null };
    const g = groups.get(m.name) ?? { name: m.name, color: m.color, ids: [] };
    g.ids.push(id);
    groups.set(m.name, g);
  }
  return [...groups.values()];
}

// panel rows: the flask sides are "your held flask's material, if you hold one when the shift fires";
// with a flask TO, a held gold / holy-grass flask turns into gold_to_x / grass_to_x instead.
// Two places where Noitool's engine and the game's fungal_shift.lua part ways (src/research/tests/generator-test/genmap-fungal.test.mjs
// measures both against the game script):
//  - the target can sit in its own source group (toxic sludge -> toxic sludge): the game skips that
//    material (`from_material ~= to_material`), so it is dropped from `from` here;
//  - when the WHOLE group is the target (lava -> lava, ~1.5% of shifts) nothing converts and, with no
//    flask held, the game re-rolls the shift on a new seed, which Noitool does not model -> `reroll`
//    (the row stays right for a flask-FROM shift: a held flask replaces the group and converts).
export function shiftRows(shifts, table) {
  const one = (id) => groupByName([id], table)[0];
  return shifts.map((s, i) => ({
    n: i + 1,
    flaskFrom: s.flaskFrom,
    flaskTo: s.flaskTo,
    reroll: s.from.every((m) => m === s.to),
    from: groupByName(s.from.filter((m) => m !== s.to), table),
    to: one(s.to),
    goldTo: s.flaskTo && s.gold_to_x && s.gold_to_x !== "gold" ? one(s.gold_to_x) : null,
    grassTo: s.flaskTo && s.grass_to_x && s.grass_to_x !== "grass_holy" ? one(s.grass_to_x) : null,
  }));
}

// the player's shift progress, per seed: { done: number of shifts made, at: ms of the last shift | null }
export const progressKey = (seed) => `noita-livemap:fungal:${seed >>> 0}`;
export function parseProgress(raw) {
  try {
    const p = JSON.parse(raw ?? "null");
    const done = Math.max(0, Math.min(MAX_SHIFTS, Math.trunc(Number(p?.done)) || 0));
    return { done, at: Number.isFinite(p?.at) ? p.at : null };
  } catch {
    return { done: 0, at: null };
  }
}
// tick a row: shifts happen in order, so ticking row n = n shifts done (unticking it = n-1)
export function toggleShift(progress, n, now) {
  return n <= progress.done ? { done: n - 1, at: progress.at } : { done: n, at: now };
}
// seconds left on the 5-minute cooldown after the last shift (0 = ready)
export const cooldownLeft = (progress, now) =>
  progress.at == null || progress.done === 0 ? 0 : Math.max(0, Math.ceil(COOLDOWN_S - (now - progress.at) / 1000));
export const fmtCooldown = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
