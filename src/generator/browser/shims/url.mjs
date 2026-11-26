// `node:url` in the browser bundle.
export const fileURLToPath = (u) => { const s = String(u); return s.startsWith("file://") ? decodeURIComponent(new URL(s).pathname) : decodeURIComponent(new URL(s, "file:///").pathname); };
export const pathToFileURL = (p) => new URL(`file://${p.startsWith("/") ? "" : "/"}${p}`);
export const URL_ = URL;
export default { fileURLToPath, pathToFileURL, URL };
