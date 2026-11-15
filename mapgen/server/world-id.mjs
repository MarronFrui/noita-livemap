// A world id is "<seed>[_ng<N>][_pw<P>]" (NEW GAME+ count N, parallel world P = -1 west / +1 east): the pool / tile-service key.
export const parseWorldId = (wid) => {
  const m = /^(-?\d+)(?:_ng(\d+))?(?:_pw(-?\d+))?$/.exec(String(wid));
  return { seed: Number(m[1]) >>> 0, ng: m[2] ? Number(m[2]) : 0, pw: m[3] ? Number(m[3]) : 0 };
};
