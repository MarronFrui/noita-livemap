// genmap-perks — the PERK DECK panel's pure logic (browser + node, framework-free). Tested in
// src/research/tests/generator-test/genmap-perks.test.mjs.
//
// What the panel shows is the game's own perk deal, replayed with the player's choices. The DECK is the game's: the spawn report's
// `perkDeck.deck` is perk.lua's perk_get_spawn_order run on the entity runtime (lib/perk-deck.mjs), the same Lua the holy-mountain lane
// dealt from. This module is the bookkeeping the game does around it — a port of perk.lua's perk_spawn_many / perk_spawn_random /
// perk_reroll_perks / perk_pickup (the same walk Noitool's PerkInfoProvider takes):
//   * a holy mountain deals TEMPLE_PERK_COUNT perks (3; +1 for every Extra Perk picked) from the FRONT of the deck (TEMPLE_NEXT_PERK_INDEX);
//   * a reroll deals as many perks from the BACK of the deck, moving down (TEMPLE_REROLL_PERK_INDEX), and costs 200 · 2^n gold, n = the
//     rerolls already made in the whole run (data/scripts/perks/perk_reroll_init.lua);
//   * a perk the player picked is blanked in every later deal — a stackable one only once it was picked stackable_maximum times (128 when it
//     has none); a picked perk's remove_other_perks count as picked too; a blank slot is skipped, the deck wraps;
//   * Gamble deals two more perks from the front (a Gamble among them is dropped and redrawn) and picks them for the player.
// State = { rerolls: [n per mountain], picks: [[position, ...] per mountain] }; positions index the mountain's row AFTER its rerolls.

export const START_COUNT = 3; // TEMPLE_PERK_COUNT at the start of a run
export const DEFAULT_STACK_MAX = 128; // perk_get_spawn_order's DEFAULT_MAX_STACKABLE_PERK_COUNT
export const rerollCost = (n) => 200 * 2 ** n;

const stackMax = (pd, id) => { // how many picks empty a perk's slots: -1 = one (not stackable)
  const p = pd.perks?.[id];
  return !p || !p.stackable ? -1 : p.max ?? DEFAULT_STACK_MAX;
};
const newRun = (pd) => ({ next: 0, back: pd.deck.length - 1, count: pd.count ?? START_COUNT, rerolls: 0, taken: {}, front: new Set(), pile: new Set() });
// perk_get_spawn_order, step 4: the deck with the picked-away perks blanked
const liveDeck = (g, pd) => pd.deck.map((id) => {
  const n = g.taken[id] ?? 0;
  if (n > 0) { const m = stackMax(pd, id); if (m === -1 || n >= m) return ""; }
  return id;
});
function dealFront(g, deck) { // the next perk from the front; a blank slot is overwritten (in the copy) and skipped
  let i = g.next, id = deck[i];
  while (!id) { deck[i] = "LEGGY_FEET"; i = (i + 1) % deck.length; id = deck[i]; }
  g.front.add(i);
  g.next = (i + 1) % deck.length;
  return id;
}
function dealBack(g, deck) { // the next perk from the back
  let i = g.back, id = deck[i];
  while (!id) { deck[i] = "LEGGY_FEET"; i = i - 1 < 0 ? deck.length - 1 : i - 1; id = deck[i]; }
  g.pile.add(i);
  g.back = i - 1 < 0 ? deck.length - 1 : i - 1;
  return id;
}
function pickup(g, pd, id) { // perk_pickup: the count, Extra Perk, the perks it removes from the pool
  g.taken[id] = (g.taken[id] ?? 0) + 1;
  if (id === "EXTRA_PERK") g.count++;
  for (const r of pd.perks?.[id]?.removes ?? []) g.taken[r] = (g.taken[r] ?? 0) + 1;
}

// pd = { deck: [id...], perks: { id: { stackable, max, removes } }, rows: [..] (only the length is used), count? }
// -> { rows: [{ perks: [id...], count (dealt on the floor; the rest are Gamble's), rerolls, costs (each reroll's price), price (the next one's),
//               picked: [pos...], gamble: [pos...] }], front: Set (deck slots the front pointer dealt), pile: Set (slots the rerolls dealt) }
export function simulate(pd, state = {}) {
  const g = newRun(pd), rows = [];
  for (let r = 0; r < (pd.rows?.length ?? 0); r++) {
    const deck = liveDeck(g, pd);
    let perks = [];
    for (let i = 0, n = g.count; i < n; i++) perks.push(dealFront(g, deck));
    const nRe = Math.max(0, state.rerolls?.[r] ?? 0), costs = [];
    for (let k = 0; k < nRe; k++) { // perk_reroll_perks: a fresh copy of the deck, one perk per perk on the floor, from the back
      const d = liveDeck(g, pd);
      perks = perks.map(() => dealBack(g, d));
      costs.push(rerollCost(g.rerolls++));
    }
    const count = perks.length, gamble = [];
    const picked = [...new Set(state.picks?.[r] ?? [])].filter((p) => Number.isInteger(p) && p >= 0 && p < count).sort((a, b) => a - b);
    for (const p of picked) {
      pickup(g, pd, perks[p]);
      if (perks[p] !== "GAMBLE") continue;
      for (let n = 0; n < 2;) { // perk_gamble_spawn.lua: perk_spawn_random until two perks that are not Gamble, each picked
        const id = dealFront(g, liveDeck(g, pd));
        if (id === "GAMBLE") continue;
        perks.push(id); gamble.push(perks.length - 1); pickup(g, pd, id); n++;
      }
    }
    rows.push({ perks, count, rerolls: nRe, costs, price: rerollCost(g.rerolls), picked, gamble });
  }
  return { rows, front: g.front, pile: g.pile };
}

// the deck as the panel lists it: each slot with whether the front pointer dealt it, whether a reroll took it, and whether a pick blanked it
export function deckView(pd, state = {}) {
  const sim = simulate(pd, state);
  const g = newRun(pd);
  for (const row of sim.rows) for (const p of row.picked.concat(row.gamble)) pickup(g, pd, row.perks[p]);
  const live = liveDeck(g, pd);
  return pd.deck.map((id, i) => ({ id, dealt: sim.front.has(i), rerolled: sim.pile.has(i), gone: !live[i] }));
}

// state edits, each returning a NEW state (the panel keeps it in localStorage per world)
const grow = (arr, n, fill) => { const a = [...(arr ?? [])]; while (a.length <= n) a.push(fill()); return a; };
export const rerollRow = (state, r) => { // a reroll replaces the whole row: its picks go (the game disables the reroll once a perk is taken)
  const rerolls = grow(state.rerolls, r, () => 0), picks = grow(state.picks, r, () => []);
  rerolls[r]++; picks[r] = [];
  return { rerolls, picks };
};
export const undoReroll = (state, r) => {
  const rerolls = grow(state.rerolls, r, () => 0), picks = grow(state.picks, r, () => []);
  if (rerolls[r] > 0) { rerolls[r]--; picks[r] = []; }
  return { rerolls, picks };
};
export const togglePick = (state, r, pos) => {
  const rerolls = grow(state.rerolls, r, () => 0), picks = grow(state.picks, r, () => []);
  picks[r] = picks[r].includes(pos) ? picks[r].filter((p) => p !== pos) : [...picks[r], pos];
  return { rerolls, picks };
};
export const emptyState = () => ({ rerolls: [], picks: [] });

// the report's perk spawns of the holy mountains (they carry `row`) replaced by the simulated rows: same positions, the perks the replay
// says are there (a Gamble's two extras are picked at once and never lie on the floor, so they are not drawn); `picked` marks the taken ones
export function perkSpawns(pd, sim, base = []) {
  const out = base.filter((s) => s.row === undefined);
  pd.rows.forEach((row, r) => {
    const { perks, count, picked } = sim.rows[r], w = 60 / count;
    for (let i = 0; i < count; i++) out.push({ k: "perk", id: perks[i], x: Math.round(row.x0 + (i + 0.5) * w), y: row.y, source: row.source, row: r, pos: i, picked: picked.includes(i) });
  });
  return out;
}

export const STATE_KEY_PREFIX = "noita-livemap-perks:";
export const stateKey = (seed, ng = 0, mode = "", pw = 0) => `${STATE_KEY_PREFIX}${seed}:${ng}:${mode}:${pw}`;
export function parseState(text) {
  try {
    const s = JSON.parse(text ?? "null");
    const ok = (a, f) => Array.isArray(a) && a.every(f);
    if (s && ok(s.rerolls, (n) => Number.isInteger(n) && n >= 0 && n < 100) && ok(s.picks, (a) => ok(a, (p) => Number.isInteger(p) && p >= 0 && p < 40))) return { rerolls: s.rerolls, picks: s.picks };
  } catch { /* fall through */ }
  return emptyState();
}
