// `pngjs` in the browser bundle: PNG ENCODING is Node-only (tile PNGs for the HTTP server, debug dumps). Decoding goes through
// lib/png-decode.mjs everywhere. Any use here is a bug, so it throws.
const no = () => { throw new Error("PNG encoding is not available in the browser build"); };
export class PNG { constructor() { no(); } }
PNG.sync = { read: no, write: no };
