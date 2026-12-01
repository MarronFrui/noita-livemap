// The PUZZLE STRUCTURES of a world: the pixel scenes the biome Lua loads (LoadPixelScene) whose art is one of the game's hidden-reward
// puzzles — the Meditation Cube, the Buried Eye, the capsules, the rope-swing, the basins, the Vault's vat, the Coal Pits' puzzle rooms.
// Which scene a biome picks is the biome Lua's own random pick (load_random_pixel_scene), already run by the wang lane; this only names the
// scenes by their art file and reports one marker per scene, at the centre of its art. The names / one-line goals follow the wiki's
// Puzzles page (noita.wiki.gg/wiki/Puzzles); the Cube's and the Eye's mechanics were read in the shipped scripts
// (buildings/meditation_cube.lua: a player within 25 px of the point 40 px under the cube for 18 ticks of 60 frames; teleport_snowcave_buried_eye.xml:
// a portal enabled by liquid). The rooms the portals lead to are reported by lib/secret-chambers.mjs.
import { readPng } from "./images.mjs";
import path from "node:path";

// id, the scene art (data/biome_impl/<biome>/<file>)
export const PUZZLES = [
  { id: "meditation_cube", re: /\/excavationsite\/meditation_cube\.png$/ },
  { id: "buried_eye", re: /\/snowcave\/buried_eye\.png$/ },
  { id: "capsule", re: /\/snowcave\/puzzle_capsule(_b)?\.png$/ },
  { id: "puzzle_room", re: /\/excavationsite\/puzzleroom_\d+\.png$/ },
  { id: "rope_swing", re: /\/coalmine\/physics_swing_puzzle\.png$/ },
  { id: "basin_potion", re: /\/coalmine\/receptacle_oil\.png$/ },
  { id: "basin_liquid", re: /\/coalmine\/oiltank_puzzle\.png$/ },
  { id: "vat", re: /\/vault\/lab_puzzle\.png$/ },
];

export const puzzleOf = (mat) => PUZZLES.find((p) => p.re.test(mat ?? ""))?.id ?? null;

// log = world.wangSceneLog (the wang lane's per-area records; each scene: { mat, callX, callY } = the art's top-left in the GAME frame, the
// parallel-world x shift already taken off). -> [{ id, mat, x, y }] with (x, y) = the art's centre, in the same frame as the entity records
// (the true x: + pwDx, like an EntityLoad's position; the report shifts both back together).
export function collectPuzzles(world, log = world.wangSceneLog) {
  const out = [], size = new Map();
  const dims = (rel) => {
    if (!size.has(rel)) {
      let d = null;
      try { const im = readPng(path.join(world.dataDir, rel.replace(/^data\//, ""))); d = { w: im.width, h: im.height }; } catch { d = null; }
      size.set(rel, d);
    }
    return size.get(rel);
  };
  for (const a of log ?? []) for (const s of a.scenes ?? []) {
    const id = puzzleOf(s.mat);
    if (!id) continue;
    const d = dims(s.mat);
    out.push({ id, mat: s.mat, x: Math.round((s.callX ?? s.x) + (d ? d.w / 2 : 0)) + (world.pwDx ?? 0), y: Math.round((s.callY ?? s.y) + (d ? d.h / 2 : 0)) });
  }
  return out;
}
