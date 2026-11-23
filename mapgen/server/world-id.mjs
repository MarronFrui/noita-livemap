import { MODE_IDS } from "../lib/game-mode.mjs";
// A world id is "<seed>[_ng<N>][_<mode>][_pw<P>]" (NEW GAME+ count N, game mode "nightmare", parallel world P = -1 west / +1 east):
// the pool / tile-service key. `mode` = null for the plain game.
const ID_RE = new RegExp(`^(-?\\d+)(?:_ng(\\d+))?(?:_(${MODE_IDS.join("|")}))?(?:_pw(-?\\d+))?$`);
export const parseWorldId = (wid) => {
  const m = ID_RE.exec(String(wid));
  return { seed: Number(m[1]) >>> 0, ng: m[2] ? Number(m[2]) : 0, mode: m[3] ?? null, pw: m[4] ? Number(m[4]) : 0 };
};
export const formatWorldId = ({ seed, ng = 0, mode = null, pw = 0 }) => `${seed}${ng ? `_ng${ng}` : ""}${mode ? `_${mode}` : ""}${pw ? `_pw${pw}` : ""}`;
