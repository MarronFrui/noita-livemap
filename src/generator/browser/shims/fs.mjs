// `node:fs` in the browser bundle: a thin delegate to the in-memory filesystem (vfs.mjs) installed once the game-data pack is
// loaded (setFsImpl). Every generator module does `import fs from "node:fs"`; the bundler aliases that to this file.
let impl = null;
export function setFsImpl(vfs) { impl = vfs; }
const need = () => { if (!impl) throw new Error("fs shim: no filesystem installed yet (load the game-data pack first)"); return impl; };

const fs = {};
for (const name of [
  "readFileSync", "existsSync", "statSync", "lstatSync", "readdirSync", "mkdirSync", "writeFileSync", "appendFileSync", "copyFileSync",
  "renameSync", "unlinkSync", "rmSync", "rmdirSync", "symlinkSync", "readlinkSync", "openSync", "readSync", "closeSync", "fstatSync", "accessSync",
]) fs[name] = (...args) => need()[name](...args);
fs.realpathSync = Object.assign((...args) => need().realpathSync(...args), { native: (...args) => need().realpathSync(...args) });
fs.constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };

export default fs;
export const {
  readFileSync, existsSync, statSync, lstatSync, readdirSync, mkdirSync, writeFileSync, appendFileSync, copyFileSync, renameSync,
  unlinkSync, rmSync, rmdirSync, symlinkSync, readlinkSync, realpathSync, openSync, readSync, closeSync, fstatSync, accessSync, constants,
} = fs;
