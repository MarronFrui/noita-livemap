// The material table in the engine's id order: data/materials.xml, <CellData> / <CellDataChild _parent=...>
// in FILE order (id 1.. = file order; id 0 = air), each child inheriting its parent's attributes.
// Serves CellFactory_GetAllLiquids / GetAllSands (0x8130f0 / 0x813450 -> 0x7ed110, dig #237).
import fs from "node:fs";
import path from "node:path";
import { parseXml } from "./xml-mini.mjs";

// Engine id order (M-grade, dig #237 — equals the 98 liquids + 87 sands lists of Telescope, in order):
// every <CellData> in file order first, then the <CellDataChild>ren in passes over the pending list
// walked BACKWARDS, each pass adding the children whose parent is already registered (a child of a
// child — pea_soup — lands in a later pass). The byte read of the material loader is A31.
export function loadMaterialTable(dataDir) {
  const root = parseXml(fs.readFileSync(path.join(dataDir, "materials.xml"), "utf-8"));
  const nodes = root.children.filter((n) => n.tag === "CellData" || n.tag === "CellDataChild");
  const byName = new Map();
  for (const n of nodes) byName.set(n.attrs.name, n);
  // a child may name a parent defined LATER in the file (peat / moss_rust -> moss): resolve after the whole read
  const memo = new Map();
  const resolve = (n, depth = 0) => {
    if (memo.has(n)) return memo.get(n);
    const parent = n.attrs._parent && depth < 16 ? byName.get(n.attrs._parent) : null;
    const attrs = { ...(parent ? resolve(parent, depth + 1) : {}), ...n.attrs };
    delete attrs._parent;
    memo.set(n, attrs);
    return attrs;
  };
  const entry = (n) => ({ name: n.attrs.name, attrs: resolve(n), tag: n.tag });
  const out = nodes.filter((n) => n.tag === "CellData").map(entry);
  const have = new Set(out.map((m) => m.name));
  let pending = nodes.filter((n) => n.tag === "CellDataChild");
  while (pending.length) {
    const taken = new Set();
    for (let i = pending.length - 1; i >= 0; i--) {
      const n = pending[i];
      if (!n.attrs._parent || have.has(n.attrs._parent)) { out.push(entry(n)); have.add(n.attrs.name); taken.add(i); }
    }
    if (!taken.size) { for (const n of pending) out.push(entry(n)); break; } // an unresolvable parent: keep the rest
    pending = pending.filter((_, i) => !taken.has(i));
  }
  return out;
}

const flag = (m, k) => m.attrs[k] === "1";
// CellFactory_GetAllLiquids / GetAllSands(include_statics): the cell_type = liquid materials split by liquid_sand
export function allLiquids(table, { includeStatics = true } = {}) {
  return table.filter((m) => m.attrs.cell_type === "liquid" && !flag(m, "liquid_sand") && (includeStatics || !flag(m, "liquid_static"))).map((m) => m.name);
}
export function allSands(table, { includeStatics = true } = {}) {
  return table.filter((m) => m.attrs.cell_type === "liquid" && flag(m, "liquid_sand") && (includeStatics || !flag(m, "liquid_static"))).map((m) => m.name);
}
