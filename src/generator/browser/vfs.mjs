// An in-memory, Node-`fs`-compatible (synchronous subset) filesystem for the browser build of the generator.
//
// The generator reads the game's files through `import fs from "node:fs"`; in the browser bundle that import is aliased to
// this filesystem (see shims/fs.mjs), loaded from the game-data pack (tools/data-pack.mjs).
//
//   base     a READ-ONLY `Map<absolute posix path, Uint8Array>`, shared and never copied (a read returns a zero-copy view);
//            directories are implicit (every ancestor of a base file), derived once, lazily, into Map indexes.
//   overlay  the WRITABLE layer on top, in memory: files, directories, SYMLINKS (to files or directories, absolute or
//            relative, into the base or the overlay), and whiteouts (a deleted base entry stays hidden; a later write
//            resurrects it). The base is never mutated: writing over a base file shadows it in the overlay.
//
// Path resolution is the kernel's: component by component, following symlinks in every intermediate component and (unless the
// call is an lstat-like one) the last one, `..` is physical (the parent of the symlink's TARGET), ELOOP after 40 links.
// Everything is Map-keyed, so resolving a path costs O(depth), never O(files).
//
// Browser-safe: no Node API is touched at import time (only Uint8Array / TextEncoder / TextDecoder / atob / btoa, and the
// GLOBAL `Buffer` — if there is one — at readFileSync call time). No `node:path` either: `posix` below is our own.

// ---------------------------------------------------------------------------------------------------------------------
// posix path helper (a `node:path` stand-in for the browser bundle; the vfs itself only needs normalize)
// ---------------------------------------------------------------------------------------------------------------------
const isAbsolute = (p) => p.charCodeAt(0) === 47;
// the components of `p` with "." / "" removed and ".." applied; a ".." above the start is dropped for an absolute path, kept otherwise
function segments(p, allowAbove) {
  const out = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length && out[out.length - 1] !== "..") out.pop();
      else if (allowAbove) out.push("..");
    } else out.push(seg);
  }
  return out;
}
function normalize(p) {
  if (p.length === 0) return ".";
  const abs = isAbsolute(p);
  const trailing = p.charCodeAt(p.length - 1) === 47;
  let r = segments(p, !abs).join("/");
  if (r === "") return abs ? "/" : trailing ? "./" : ".";
  if (trailing) r += "/";
  return abs ? "/" + r : r;
}
function dirname(p) {
  if (p.length === 0) return ".";
  const hasRoot = isAbsolute(p);
  let end = -1;
  let matchedSlash = true;
  for (let i = p.length - 1; i >= 1; --i) {
    if (p.charCodeAt(i) === 47) {
      if (!matchedSlash) { end = i; break; }
    } else matchedSlash = false;
  }
  if (end === -1) return hasRoot ? "/" : ".";
  if (hasRoot && end === 1) return "//";
  return p.slice(0, end);
}
function basename(path, suffix) { // a port of Node's (the suffix rules have corner cases worth keeping identical)
  let start = 0;
  let end = -1;
  let matchedSlash = true;
  if (suffix !== undefined && suffix.length > 0 && suffix.length <= path.length) {
    if (suffix === path) return "";
    let extIdx = suffix.length - 1;
    let firstNonSlashEnd = -1;
    for (let i = path.length - 1; i >= 0; --i) {
      const code = path.charCodeAt(i);
      if (code === 47) {
        if (!matchedSlash) { start = i + 1; break; }
      } else {
        if (firstNonSlashEnd === -1) { matchedSlash = false; firstNonSlashEnd = i + 1; }
        if (extIdx >= 0) {
          if (code === suffix.charCodeAt(extIdx)) { if (--extIdx === -1) end = i; }
          else { extIdx = -1; end = firstNonSlashEnd; }
        }
      }
    }
    if (start === end) end = firstNonSlashEnd;
    else if (end === -1) end = path.length;
    return path.slice(start, end);
  }
  for (let i = path.length - 1; i >= 0; --i) {
    if (path.charCodeAt(i) === 47) {
      if (!matchedSlash) { start = i + 1; break; }
    } else if (end === -1) { matchedSlash = false; end = i + 1; }
  }
  return end === -1 ? "" : path.slice(start, end);
}
function extname(p) {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i <= 0 || b === ".." ? "" : b.slice(i);
}
const strArgs = (args) => { for (const a of args) if (typeof a !== "string") throw argError("ERR_INVALID_ARG_TYPE", `The "path" argument must be of type string. Received ${describe(a)}`); };
export const posix = {
  sep: "/",
  delimiter: ":",
  // the base of relative paths for resolve(); the browser has no process.cwd(): set `posix.cwd = () => vfs.cwd` to follow a vfs
  cwd: () => "/",
  isAbsolute: (p) => isAbsolute(p),
  normalize,
  dirname,
  basename,
  extname,
  toNamespacedPath: (p) => p,
  join(...args) {
    strArgs(args);
    const parts = args.filter((a) => a.length > 0);
    return parts.length === 0 ? "." : normalize(parts.join("/"));
  },
  resolve(...args) {
    strArgs(args);
    let resolved = "";
    let abs = false;
    for (let i = args.length - 1; i >= -1 && !abs; i--) {
      const p = i >= 0 ? args[i] : posix.cwd();
      if (p.length === 0) continue;
      resolved = `${p}/${resolved}`;
      abs = isAbsolute(p);
    }
    const r = segments(resolved, !abs).join("/");
    return abs ? "/" + r : r.length > 0 ? r : ".";
  },
  relative(from, to) {
    strArgs([from, to]);
    if (from === to) return "";
    const a = posix.resolve(from).split("/").filter(Boolean);
    const b = posix.resolve(to).split("/").filter(Boolean);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
  },
};
posix.posix = posix;

// ---------------------------------------------------------------------------------------------------------------------
// errors (Node's shape: an Error with .errno .code .syscall .path [.dest], and Node's message)
// ---------------------------------------------------------------------------------------------------------------------
const ERRNO = { EPERM: 1, ENOENT: 2, EBADF: 9, EBUSY: 16, EEXIST: 17, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, ENOSYS: 38, ENOTEMPTY: 39, ELOOP: 40 };
const DESC = {
  EPERM: "operation not permitted",
  ENOENT: "no such file or directory",
  EBADF: "bad file descriptor",
  EBUSY: "resource busy or locked",
  EEXIST: "file already exists",
  ENOTDIR: "not a directory",
  EISDIR: "illegal operation on a directory",
  EINVAL: "invalid argument",
  ENOSYS: "function not implemented",
  ENOTEMPTY: "directory not empty",
  ELOOP: "too many symbolic links encountered",
};
function fsError(code, syscall, path, dest) {
  const e = new Error(`${code}: ${DESC[code] ?? code}, ${syscall}${path !== undefined ? ` '${path}'` : ""}${dest !== undefined ? ` -> '${dest}'` : ""}`);
  e.errno = -(ERRNO[code] ?? 1);
  e.code = code;
  e.syscall = syscall;
  if (path !== undefined) e.path = path;
  if (dest !== undefined) e.dest = dest;
  return e;
}
function argError(code, message, Ctor = TypeError) {
  const e = new Ctor(message);
  e.code = code;
  return e;
}
function describe(v) {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "function") return `function ${v.name}`;
  if (typeof v === "object") return v.constructor?.name ? `an instance of ${v.constructor.name}` : "an object";
  return `type ${typeof v} (${typeof v === "string" ? `'${v}'` : String(v)})`;
}

// ---------------------------------------------------------------------------------------------------------------------
// bytes <-> strings (Node's Buffer encodings, without Buffer)
// ---------------------------------------------------------------------------------------------------------------------
let _te = null;
let _td = null;
const utf8Encoder = () => (_te ??= new TextEncoder());
const utf8Decoder = () => (_td ??= new TextDecoder("utf-8", { ignoreBOM: true })); // Buffer#toString keeps a leading BOM: so do we
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
const ENCODINGS = { utf8: "utf8", "utf-8": "utf8", latin1: "latin1", binary: "latin1", ascii: "ascii", hex: "hex", base64: "base64", base64url: "base64url", ucs2: "utf16le", "ucs-2": "utf16le", utf16le: "utf16le", "utf-16le": "utf16le" };
// -> canonical encoding name, or null for "no encoding" (a Buffer)
function normEnc(e) {
  if (e === undefined || e === null || e === "buffer") return null;
  const n = typeof e === "string" ? ENCODINGS[e.toLowerCase()] : undefined;
  if (!n) throw argError("ERR_INVALID_ARG_VALUE", `The argument 'encoding' is invalid encoding. Received ${typeof e === "string" ? `'${e}'` : String(e)}`);
  return n;
}
function latin1(u8, mask = 0xff) {
  let s = "";
  for (let i = 0; i < u8.length; i += 4096) {
    const chunk = u8.subarray(i, Math.min(i + 4096, u8.length));
    s += String.fromCharCode.apply(null, mask === 0xff ? chunk : chunk.map((b) => b & mask));
  }
  return s;
}
function decode(u8, enc) {
  switch (enc) {
    case "utf8": return utf8Decoder().decode(u8);
    case "latin1": return latin1(u8);
    case "ascii": return latin1(u8, 0x7f);
    case "hex": { let s = ""; for (let i = 0; i < u8.length; i++) s += HEX[u8[i]]; return s; }
    case "base64":
    case "base64url": {
      let s = "";
      for (let i = 0; i < u8.length; i += 6144) s += btoa(latin1(u8.subarray(i, Math.min(i + 6144, u8.length))));
      return enc === "base64" ? s : s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }
    case "utf16le": return new TextDecoder("utf-16le", { ignoreBOM: true }).decode(u8.subarray(0, u8.length & ~1));
    default: throw argError("ERR_INVALID_ARG_VALUE", `The argument 'encoding' is invalid encoding. Received '${enc}'`);
  }
}
const hexVal = (c) => (c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1);
function encodeString(s, enc) {
  switch (enc ?? "utf8") {
    case "utf8": return utf8Encoder().encode(s);
    case "latin1":
    case "ascii": { const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff; return out; }
    case "hex": {
      const out = new Uint8Array(s.length >> 1);
      let n = 0;
      for (; n < out.length; n++) {
        const h = hexVal(s.charCodeAt(n * 2));
        const l = hexVal(s.charCodeAt(n * 2 + 1));
        if (h < 0 || l < 0) break; // Node stops at the first invalid pair
        out[n] = (h << 4) | l;
      }
      return out.subarray(0, n);
    }
    case "base64":
    case "base64url": {
      let t = s.replace(/-/g, "+").replace(/_/g, "/");
      const eq = t.indexOf("=");
      if (eq >= 0) t = t.slice(0, eq);
      t = t.replace(/[^A-Za-z0-9+/]/g, "");
      if (t.length % 4 === 1) t = t.slice(0, -1);
      const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    case "utf16le": {
      const out = new Uint8Array(s.length * 2);
      for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[i * 2] = c & 0xff; out[i * 2 + 1] = c >> 8; }
      return out;
    }
    default: throw argError("ERR_INVALID_ARG_VALUE", `The argument 'encoding' is invalid encoding. Received '${enc}'`);
  }
}
// the bytes of a write's `data` — always a private copy (the caller may reuse its buffer; stored payloads are immutable)
function toBytes(data, enc) {
  if (typeof data === "string") return encodeString(data, enc);
  if (ArrayBuffer.isView(data)) return new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  throw argError("ERR_INVALID_ARG_TYPE", `The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received ${describe(data)}`);
}
const concat = (a, b) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
const toBuffer = (u8) => (typeof Buffer === "function" ? Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength) : u8); // zero-copy view
const utf8Length = (s) => utf8Encoder().encode(s).length;

// the `path` argument -> string
function pathArg(p) {
  let s;
  if (typeof p === "string") s = p;
  else if (p instanceof Uint8Array) s = utf8Decoder().decode(p);
  else if (p !== null && typeof p === "object" && p.protocol === "file:" && typeof p.pathname === "string") s = decodeURIComponent(p.pathname);
  else throw argError("ERR_INVALID_ARG_TYPE", `The "path" argument must be of type string or an instance of Buffer or URL. Received ${describe(p)}`);
  if (s.includes("\0")) throw argError("ERR_INVALID_ARG_VALUE", `The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received '${s.replace(/\0/g, "\\x00")}'`);
  return s;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stats / Dirent
// ---------------------------------------------------------------------------------------------------------------------
const T_WH = 0; // whiteout (overlay only): the base entry at this path is deleted
const T_FILE = 1;
const T_DIR = 2;
const T_LINK = 3;
const S_IFMT = { [T_FILE]: 0o100000, [T_DIR]: 0o040000, [T_LINK]: 0o120000 };
const WH = Object.freeze({ t: T_WH });
const MAX_LINKS = 40;

class Stats {
  constructor(node, size) {
    this.dev = 1;
    this.mode = S_IFMT[node.t] | node.mode;
    this.nlink = 1;
    this.uid = 0;
    this.gid = 0;
    this.rdev = 0;
    this.blksize = 4096;
    this.ino = node.ino;
    this.size = size;
    this.blocks = Math.ceil(size / 512);
    this.atimeMs = this.mtimeMs = this.ctimeMs = this.birthtimeMs = node.mtimeMs;
    this.atime = new Date(node.mtimeMs);
    this.mtime = new Date(node.mtimeMs);
    this.ctime = new Date(node.mtimeMs);
    this.birthtime = new Date(node.mtimeMs);
  }
  isFile() { return (this.mode & 0o170000) === 0o100000; }
  isDirectory() { return (this.mode & 0o170000) === 0o040000; }
  isSymbolicLink() { return (this.mode & 0o170000) === 0o120000; }
  isBlockDevice() { return false; }
  isCharacterDevice() { return false; }
  isFIFO() { return false; }
  isSocket() { return false; }
}
class Dirent {
  constructor(name, type, parentPath) {
    this.name = name;
    this.parentPath = parentPath;
    this.path = parentPath;
    Object.defineProperty(this, "_type", { value: type });
  }
  isFile() { return this._type === T_FILE; }
  isDirectory() { return this._type === T_DIR; }
  isSymbolicLink() { return this._type === T_LINK; }
  isBlockDevice() { return false; }
  isCharacterDevice() { return false; }
  isFIFO() { return false; }
  isSocket() { return false; }
}

// ---------------------------------------------------------------------------------------------------------------------
// fromPackFiles
// ---------------------------------------------------------------------------------------------------------------------
// parsePack().files (Map "data/biome/x.xml" -> Uint8Array view) -> Map "/install/data/biome/x.xml" -> the same views (no copy)
export function fromPackFiles(files, mountAt = "/install") {
  let base = mountAt.replace(/\/+$/, "");
  if (base && base[0] !== "/") base = "/" + base;
  const out = new Map();
  for (const [k, v] of files) out.set(`${base}/${k.replace(/^\/+/, "")}`, v);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// the filesystem
// ---------------------------------------------------------------------------------------------------------------------
// baseFiles: Map<absolute posix path, Uint8Array> (read-only, shared, never copied).
// options: root = the initial working directory (relative paths resolve against it; `fs.cwd` / `fs.chdir` change it);
//          cwd = same, wins over root; now = the clock for the overlay's mtimes; baseMtimeMs = the (constant) mtime of every base entry.
export function createVfs(baseFiles, { root = "/", cwd: cwdOption = root, now = Date.now, baseMtimeMs = 0 } = {}) {
  let cwd = posix.resolve("/", cwdOption);
  let inoCounter = 1;
  const newEntry = (t, data, target, mtimeMs, mode, base = false) => ({ t, data, target, opaque: false, mtimeMs, mode, ino: inoCounter++, base });

  // ---- the base: path -> entry for every file and directory, dir -> (name -> entry); built once, on first use ----------
  let bidx = null;
  const rootEntry = newEntry(T_DIR, undefined, undefined, baseMtimeMs, 0o755, true);
  function index() {
    if (bidx) return bidx;
    const entries = new Map();
    const kids = new Map();
    for (const [key, data] of baseFiles) {
      const parts = key.split("/").filter((s) => s !== "" && s !== ".");
      let dir = "";
      for (let i = 0; i < parts.length; i++) {
        const name = parts[i];
        if (name === "..") throw new Error(`vfs: base path ${key} contains ".."`);
        const p = `${dir}/${name}`;
        const dk = dir === "" ? "/" : dir;
        let m = kids.get(dk);
        if (m === undefined) { m = new Map(); kids.set(dk, m); }
        if (i === parts.length - 1) {
          if (entries.has(p)) throw new Error(`vfs: base path ${p} is both a file and a directory, or listed twice`);
          const e = newEntry(T_FILE, data, undefined, baseMtimeMs, 0o644, true);
          entries.set(p, e);
          m.set(name, e);
        } else {
          let e = entries.get(p);
          if (e === undefined) { e = newEntry(T_DIR, undefined, undefined, baseMtimeMs, 0o755, true); entries.set(p, e); m.set(name, e); }
          else if (e.t !== T_DIR) throw new Error(`vfs: base path ${p} is both a file and a directory`);
        }
        dir = p;
      }
    }
    bidx = { entries, kids, sorted: new Map() };
    return bidx;
  }

  // ---- the overlay: path -> entry (file / dir / symlink / whiteout), and dir -> names of its overlay entries --------
  const ov = new Map();
  const ovKids = new Map();
  const splitPath = (p) => { const i = p.lastIndexOf("/"); return [i === 0 ? "/" : p.slice(0, i), p.slice(i + 1)]; };
  function setOv(p, e) {
    ov.set(p, e);
    const [dir, name] = splitPath(p);
    let s = ovKids.get(dir);
    if (s === undefined) { s = new Set(); ovKids.set(dir, s); }
    s.add(name);
  }
  function dropOv(p) {
    if (!ov.delete(p)) return;
    const [dir, name] = splitPath(p);
    const s = ovKids.get(dir);
    if (s !== undefined) { s.delete(name); if (s.size === 0) ovKids.delete(dir); }
  }
  // forget every overlay entry strictly below dir
  function dropSubtree(dir) {
    const s = ovKids.get(dir);
    if (s === undefined) return;
    for (const n of [...s]) {
      const cp = dir === "/" ? `/${n}` : `${dir}/${n}`;
      if (ov.get(cp)?.t === T_DIR) dropSubtree(cp);
      ov.delete(cp);
    }
    ovKids.delete(dir);
  }
  // delete the entry at `path` (`blocked` = the base is invisible there): a whiteout when a base entry would show through
  function removeNode(path, blocked) {
    if (!blocked && index().entries.has(path)) setOv(path, WH);
    else dropOv(path);
  }
  function removeTree(path, blocked) { dropSubtree(path); removeNode(path, blocked); }

  // ---- path resolution --------------------------------------------------------------------------------------------
  // `blocked` below: the base is invisible under an OPAQUE overlay directory (a directory re-created over a deleted base
  // one starts empty). `opaqueAt` = the depth of the shallowest opaque directory on the way.
  //
  // -> { code, path, node, blocked, kidsBlocked, ... }
  //    code 0, node: the entry at the resolved physical `path` (the last component's symlink is followed iff followLast)
  //    code 0, node null: only the last component is missing (`parent` / `name` say where it would be created)
  //    code "ENOENT" / "ENOTDIR" / "ELOOP": the failure (`path` = where; `link` / `firstLink` = the symlinks followed)
  function resolve(input, followLast) {
    if (input.length === 0) return { code: "ENOENT", path: "", node: null };
    const b = index();
    let s = input;
    const trailing = s.length > 1 && s.charCodeAt(s.length - 1) === 47;
    if (s.charCodeAt(0) !== 47) s = (cwd === "/" ? "" : cwd) + "/" + s;
    const todo = []; // components still to walk, the next one on top
    const pushRev = (str) => { const a = str.split("/"); for (let i = a.length - 1; i >= 0; i--) if (a[i] !== "") todo.push(a[i]); };
    pushRev(s);
    let cur = ""; // physical path of the directory we are in ("" = the root)
    let depth = 0;
    let opaqueAt = Infinity;
    let links = 0;
    let firstLink;
    let lastLink;
    while (todo.length > 0) {
      const comp = todo.pop();
      if (comp === ".") continue;
      if (comp === "..") {
        if (depth > 0) { cur = cur.slice(0, cur.lastIndexOf("/")); if (--depth < opaqueAt) opaqueAt = Infinity; }
        continue;
      }
      const p = `${cur}/${comp}`;
      const d = depth + 1;
      const blocked = opaqueAt < d;
      let e = ov.get(p);
      if (e === undefined) e = blocked ? null : (b.entries.get(p) ?? null);
      else if (e.t === T_WH) e = null;
      const last = todo.length === 0;
      if (e === null) {
        return last
          ? { code: 0, path: p, node: null, parent: cur === "" ? "/" : cur, name: comp, blocked, link: lastLink }
          : { code: "ENOENT", path: p, node: null, link: lastLink, firstLink };
      }
      if (e.t === T_LINK && (!last || followLast || trailing)) {
        firstLink ??= p;
        lastLink = p;
        if (++links > MAX_LINKS) return { code: "ELOOP", path: p, node: null, link: lastLink, firstLink };
        if (e.target.charCodeAt(0) === 47) { cur = ""; depth = 0; opaqueAt = Infinity; }
        pushRev(e.target);
        continue;
      }
      if (last) {
        if (trailing && e.t !== T_DIR) return { code: "ENOTDIR", path: p, node: e };
        return { code: 0, path: p, node: e, blocked, kidsBlocked: blocked || e.opaque, link: lastLink };
      }
      if (e.t !== T_DIR) return { code: "ENOTDIR", path: p, node: e, next: todo[todo.length - 1] };
      cur = p;
      depth = d;
      if (e.opaque && opaqueAt > d) opaqueAt = d;
    }
    if (depth === 0) return { code: 0, path: "/", node: rootEntry, blocked: false, kidsBlocked: false, link: lastLink };
    // the path ended on "." / ".." : `cur` is a directory we already walked through
    const blocked = opaqueAt < depth;
    let node = ov.get(cur);
    if (node === undefined) node = blocked ? undefined : b.entries.get(cur);
    return { code: 0, path: cur, node, blocked, kidsBlocked: blocked || node.opaque, link: lastLink };
  }

  // the merged children of a directory: name -> entry (unsorted)
  function children(path, kidsBlocked) {
    const m = new Map();
    if (!kidsBlocked) { const bk = index().kids.get(path); if (bk !== undefined) for (const [n, e] of bk) m.set(n, e); }
    const ks = ovKids.get(path);
    if (ks !== undefined) {
      for (const n of ks) {
        const e = ov.get(path === "/" ? `/${n}` : `${path}/${n}`);
        if (e.t === T_WH) m.delete(n); else m.set(n, e);
      }
    }
    return m;
  }
  // -> every descendant of a directory, parents before children: [[relative path, entry]]
  function collectTree(path, kidsBlocked, out, rel) {
    for (const [n, e] of children(path, kidsBlocked)) {
      const r = rel ? `${rel}/${n}` : n;
      out.push([r, e]);
      if (e.t === T_DIR) collectTree(path === "/" ? `/${n}` : `${path}/${n}`, kidsBlocked || e.opaque, out, r);
    }
    return out;
  }

  const fail = (r, syscall, orig, dest) => { if (r.code) throw fsError(r.code, syscall, orig, dest); };
  const need = (r, syscall, orig, dest) => { fail(r, syscall, orig, dest); if (r.node === null) throw fsError("ENOENT", syscall, orig, dest); return r; };
  const statOf = (node, size = node.t === T_FILE ? node.data.length : node.t === T_LINK ? utf8Length(node.target) : 4096) => new Stats(node, size);
  const dirMode = (mode) => (mode & 0o7777 & ~0o022);

  // ---- reading -----------------------------------------------------------------------------------------------------
  function readOptions(options) {
    if (typeof options === "string") return normEnc(options);
    if (options !== null && typeof options === "object") return normEnc(options.encoding);
    return null;
  }
  const fds = new Map();
  let nextFd = 3;
  const getFd = (fd, syscall) => {
    const f = Number.isInteger(fd) ? fds.get(fd) : undefined;
    if (!f) { if (!Number.isInteger(fd)) throw argError("ERR_INVALID_ARG_TYPE", `The "fd" argument must be of type number. Received ${describe(fd)}`); throw fsError("EBADF", syscall); }
    return f;
  };

  function readFileSync(p, options) {
    const enc = readOptions(options);
    let data;
    if (typeof p === "number") { // an fd: from its cursor to the end
      const f = getFd(p, "read");
      if (f.dir) throw fsError("EISDIR", "read");
      data = f.data.subarray(f.pos);
      f.pos = f.data.length;
    } else {
      const r = need(resolve(pathArg(p), true), "open", p);
      if (r.node.t === T_DIR) throw fsError("EISDIR", "read");
      data = r.node.data;
    }
    return enc === null ? toBuffer(data) : decode(data, enc);
  }
  function existsSync(p) {
    try {
      const r = resolve(pathArg(p), true);
      return r.code === 0 && r.node !== null;
    } catch { return false; }
  }
  // {throwIfNoEntry:false} turns ENOENT into undefined; for stat (not lstat) so does ENOTDIR — measured against node:fs
  function statLike(syscall, follow) {
    return (p, options) => {
      const r = resolve(pathArg(p), follow);
      if (r.code || r.node === null) {
        const code = r.code || "ENOENT";
        if (options && options.throwIfNoEntry === false && (code === "ENOENT" || (follow && code === "ENOTDIR"))) return undefined;
        throw fsError(code, syscall, p);
      }
      return statOf(r.node);
    };
  }
  const statSync = statLike("stat", true);
  const lstatSync = statLike("lstat", false);
  function accessSync(p) { need(resolve(pathArg(p), true), "access", p); }
  function readdirSync(p, options) {
    const r = need(resolve(pathArg(p), true), "scandir", p);
    if (r.node.t !== T_DIR) throw fsError("ENOTDIR", "scandir", p);
    const withTypes = options !== null && typeof options === "object" && options.withFileTypes === true;
    if (!withTypes) {
      const b = index();
      if (!r.kidsBlocked && !ovKids.has(r.path)) { // a pure base directory: its sorted names are cached
        let names = b.sorted.get(r.path);
        if (names === undefined) { names = [...(b.kids.get(r.path)?.keys() ?? [])].sort(); b.sorted.set(r.path, names); }
        return names.slice();
      }
      return [...children(r.path, r.kidsBlocked).keys()].sort();
    }
    return [...children(r.path, r.kidsBlocked)].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([n, e]) => new Dirent(n, e.t, typeof p === "string" ? p : r.path));
  }
  function readlinkSync(p, options) {
    const r = need(resolve(pathArg(p), false), "readlink", p);
    if (r.node.t !== T_LINK) throw fsError("EINVAL", "readlink", p);
    const enc = readOptions(options);
    return enc === null && (options === "buffer" || options?.encoding === "buffer") ? toBuffer(utf8Encoder().encode(r.node.target)) : r.node.target;
  }
  function realpathSync(p) {
    // node's JS realpath first path.resolve()s its argument: `.` / `..` / a trailing slash are collapsed LEXICALLY (so `link/..` is
    // the link's own parent there, unlike in every other call and in realpathSync.native, which are physical like the kernel)
    const r = resolve(posix.resolve(cwd, pathArg(p)), true);
    if (r.code || r.node === null) {
      const code = r.code || "ENOENT";
      // (node's JS realpath reports the lstat / stat that failed: the component after a non-directory, the symlink that dangles or loops)
      const at = code === "ELOOP" ? r.firstLink : code === "ENOTDIR" && r.next !== undefined ? `${r.path}/${r.next}` : r.link ?? r.path;
      throw fsError(code, r.link ? "stat" : "lstat", at);
    }
    return r.path;
  }
  // the libc realpath(3) flavour: its errors say syscall "realpath" and carry the path as given
  realpathSync.native = (p) => {
    const r = resolve(pathArg(p), true);
    if (r.code || r.node === null) throw fsError(r.code || "ENOENT", "realpath", p);
    return r.path;
  };

  // ---- file descriptors (read-only) --------------------------------------------------------------------------------
  function openSync(p, flags = "r") {
    if (!(flags === "r" || flags === "rs" || flags === "sr" || flags === 0 || flags === undefined || flags === null)) throw fsError("ENOSYS", "open", p);
    const r = need(resolve(pathArg(p), true), "open", p);
    const fd = nextFd++;
    fds.set(fd, { node: r.node, data: r.node.t === T_FILE ? r.node.data : null, dir: r.node.t === T_DIR, pos: 0 });
    return fd;
  }
  function readSync(fd, buffer, offsetOrOptions, length, position) {
    const f = getFd(fd, "read");
    if (!ArrayBuffer.isView(buffer)) throw argError("ERR_INVALID_ARG_TYPE", `The "buffer" argument must be an instance of Buffer, TypedArray, or DataView. Received ${describe(buffer)}`);
    let offset = 0;
    if (offsetOrOptions !== null && typeof offsetOrOptions === "object") {
      ({ offset = 0, length, position = null } = offsetOrOptions);
    } else offset = offsetOrOptions ?? 0;
    length ??= buffer.byteLength - offset;
    position ??= null;
    if (!Number.isInteger(offset) || offset < 0 || offset > buffer.byteLength) throw argError("ERR_OUT_OF_RANGE", `The value of "offset" is out of range. It must be >= 0 && <= ${buffer.byteLength}. Received ${offset}`, RangeError);
    if (!Number.isInteger(length) || length < 0 || length > buffer.byteLength - offset) throw argError("ERR_OUT_OF_RANGE", `The value of "length" is out of range. It must be >= 0 && <= ${buffer.byteLength - offset}. Received ${length}`, RangeError);
    if (f.dir) throw fsError("EISDIR", "read");
    if (typeof position === "bigint") position = Number(position);
    const cursor = position === null || position === -1;
    const pos = cursor ? f.pos : position;
    const n = Math.max(0, Math.min(length, f.data.length - pos));
    new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).set(f.data.subarray(pos, pos + n), offset);
    if (cursor) f.pos += n;
    return n;
  }
  function closeSync(fd) { getFd(fd, "close"); fds.delete(fd); }
  function fstatSync(fd) { const f = getFd(fd, "fstat"); return statOf(f.node, f.dir ? 4096 : f.data.length); }

  // ---- writing -----------------------------------------------------------------------------------------------------
  function parseWriteFlag(flag, p) {
    if (typeof flag !== "string") throw fsError("ENOSYS", "open", p);
    const base = flag.replace(/[sx+]/g, "");
    if (base !== "w" && base !== "a") throw fsError("ENOSYS", "open", p); // "r", "r+": only the read side of the fd API exists
    return { append: base === "a", excl: flag.includes("x") };
  }
  // create (or replace the content of) the file `r.path` resolved by `r`
  function putFile(r, bytes, mode) {
    const t = now();
    if (r.node !== null && r.node === ov.get(r.path)) { r.node.data = bytes; r.node.mtimeMs = t; return; }
    setOv(r.path, newEntry(T_FILE, bytes, undefined, t, r.node?.mode ?? mode ?? 0o644));
  }
  function writeImpl(p, data, options, appendDefault) {
    if (typeof p === "number") throw fsError("ENOSYS", "write");
    const s = pathArg(p);
    let enc = null;
    let flag = appendDefault ? "a" : "w";
    let mode;
    if (typeof options === "string") enc = normEnc(options);
    else if (options !== null && typeof options === "object") {
      enc = normEnc(options.encoding);
      if (options.flag !== undefined && options.flag !== null) flag = options.flag;
      if (typeof options.mode === "number") mode = options.mode & 0o7777 & ~0o022;
    }
    const { append, excl } = parseWriteFlag(flag, p);
    const bytes = toBytes(data, enc);
    const r = resolve(s, !excl); // O_EXCL does not follow a final symlink
    fail(r, "open", p);
    if (r.node !== null) {
      if (excl) throw fsError("EEXIST", "open", p);
      if (r.node.t === T_DIR) throw fsError("EISDIR", "open", p);
      putFile(r, append ? concat(r.node.data, bytes) : bytes, mode);
    } else putFile(r, bytes, mode);
  }
  const writeFileSync = (p, data, options) => writeImpl(p, data, options, false);
  const appendFileSync = (p, data, options) => writeImpl(p, data, options, true);

  function copyFileSync(src, dest, mode = 0) {
    const a = need(resolve(pathArg(src), true), "copyfile", src, dest);
    if (a.node.t === T_DIR) throw fsError("EISDIR", "copyfile", src, dest);
    const b = resolve(pathArg(dest), true);
    fail(b, "copyfile", src, dest);
    if (b.node !== null) {
      if (b.node.t === T_DIR) throw fsError("EISDIR", "copyfile", src, dest);
      if (mode & 1) throw fsError("EEXIST", "copyfile", src, dest);
    }
    putFile(b, a.node.data, a.node.mode); // payloads are immutable: the copy shares the bytes
  }

  // mkdir(2) of one path: 0 or an error code
  function mkdirOne(s, mode) {
    const r = resolve(s, false);
    if (r.code) return r.code;
    if (r.node !== null) return "EEXIST";
    const e = newEntry(T_DIR, undefined, undefined, now(), mode);
    e.opaque = index().entries.has(r.path); // a base entry was here and is hidden: the new directory must not show through to it
    setOv(r.path, e);
    return 0;
  }
  // mkdir -p, a port of node_file.cc MKDirpSync (same error choices, and the first created path is a prefix of the INPUT string)
  function mkdirp(s, mode) {
    const paths = [s];
    let first = null;
    for (let guard = 0; paths.length > 0; guard++) {
      if (guard > 100000) return { code: "ENOENT" };
      const next = paths.pop();
      let err = mkdirOne(next, mode);
      for (;;) {
        if (err === 0) {
          if (first === null) first = next;
          if (paths.length === 0) return { code: 0, first };
          break;
        }
        if (err === "ENOTDIR" || err === "EPERM" || err === "EACCES" || err === "ENOSPC") return { code: err };
        if (err === "ENOENT") {
          const i = next.lastIndexOf("/");
          const dn = i === -1 ? next : next.slice(0, i);
          if (dn !== next) { paths.push(next, dn); } else if (paths.length === 0) { err = "EEXIST"; continue; }
          break;
        }
        const st = resolve(next, true);
        if (st.code === 0 && st.node !== null && st.node.t !== T_DIR) return { code: err === "EEXIST" && paths.length > 0 ? "ENOTDIR" : "EEXIST" };
        if (st.code) return { code: st.code };
        if (st.node === null) return { code: "ENOENT" };
        break;
      }
    }
    return { code: 0, first };
  }
  function mkdirSync(p, options) {
    const s = pathArg(p);
    let recursive = false;
    let mode = 0o777;
    if (typeof options === "number") mode = options;
    else if (typeof options === "string") mode = parseInt(options, 8);
    else if (options !== null && typeof options === "object") {
      recursive = options.recursive === true;
      if (typeof options.mode === "number") mode = options.mode;
    }
    mode = dirMode(mode);
    if (!recursive) {
      const code = mkdirOne(s, mode);
      if (code) throw fsError(code, "mkdir", p);
      return undefined;
    }
    const { code, first } = mkdirp(s, mode);
    if (code) throw fsError(code, "mkdir", p);
    return first ?? undefined;
  }
  function mkdtempSync(prefix) {
    const pre = pathArg(prefix);
    const A = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    for (let tries = 0; tries < 1000; tries++) {
      let suffix = "";
      for (let i = 0; i < 6; i++) suffix += A[(Math.random() * A.length) | 0];
      const code = mkdirOne(pre + suffix, 0o700);
      if (code === 0) return pre + suffix;
      if (code !== "EEXIST") throw fsError(code, "mkdtemp", `${pre}XXXXXX`);
    }
    throw fsError("EEXIST", "mkdtemp", `${pre}XXXXXX`);
  }

  function symlinkSync(target, p /* , type */) {
    const t = typeof target === "string" ? target : pathArg(target);
    if (t.includes("\0")) throw argError("ERR_INVALID_ARG_VALUE", "The argument 'target' must be a string without null bytes");
    const r = resolve(pathArg(p), false);
    fail(r, "symlink", target, p);
    if (r.node !== null) throw fsError("EEXIST", "symlink", target, p);
    if (t === "") throw fsError("ENOENT", "symlink", target, p);
    setOv(r.path, newEntry(T_LINK, undefined, t, now(), 0o777));
  }

  function unlinkSync(p) {
    const r = need(resolve(pathArg(p), false), "unlink", p);
    if (r.node.t === T_DIR) throw fsError("EISDIR", "unlink", p);
    removeNode(r.path, r.blocked);
  }
  function rmdirSync(p) {
    const r = need(resolve(pathArg(p), false), "rmdir", p);
    if (r.node.t !== T_DIR) throw fsError("ENOTDIR", "rmdir", p);
    if (r.path === "/") throw fsError("EBUSY", "rmdir", p);
    if (children(r.path, r.kidsBlocked).size > 0) throw fsError("ENOTEMPTY", "rmdir", p);
    removeTree(r.path, r.blocked);
  }
  function rmSync(p, options) {
    const recursive = options?.recursive === true;
    const force = options?.force === true;
    const r = resolve(pathArg(p), false);
    if (r.code || r.node === null) {
      const code = r.code || "ENOENT";
      if (force && code === "ENOENT") return;
      throw fsError(code, "lstat", p);
    }
    if (r.node.t === T_DIR) {
      if (!recursive) {
        const e = new Error(`Path is a directory: rm returned EISDIR (is a directory) ${p}`);
        e.name = "SystemError";
        e.code = "ERR_FS_EISDIR";
        e.errno = 21;
        e.syscall = "rm";
        e.path = p;
        throw e;
      }
      if (r.path === "/") throw fsError("EBUSY", "rm", p);
      removeTree(r.path, r.blocked);
    } else removeNode(r.path, r.blocked);
  }

  function renameSync(oldPath, newPath) {
    const a = need(resolve(pathArg(oldPath), false), "rename", oldPath, newPath);
    const b = resolve(pathArg(newPath), false);
    fail(b, "rename", oldPath, newPath);
    if (a.path === b.path) return;
    if (a.path === "/" || b.path === "/") throw fsError("EBUSY", "rename", oldPath, newPath);
    const aDir = a.node.t === T_DIR;
    if (aDir && b.path.startsWith(a.path + "/")) throw fsError("EINVAL", "rename", oldPath, newPath);
    if (b.node !== null) {
      if (aDir) {
        if (b.node.t !== T_DIR) throw fsError("ENOTDIR", "rename", oldPath, newPath);
        if (children(b.path, b.kidsBlocked).size > 0) throw fsError("ENOTEMPTY", "rename", oldPath, newPath);
      } else if (b.node.t === T_DIR) throw fsError("EISDIR", "rename", oldPath, newPath);
    }
    const clone = (e) => ({ t: e.t, data: e.data, target: e.target, opaque: false, mtimeMs: e.mtimeMs, mode: e.mode, ino: e.base ? inoCounter++ : e.ino, base: false });
    if (!aDir) {
      setOv(b.path, clone(a.node)); // one Map.set: an existing destination is replaced atomically
      removeNode(a.path, a.blocked);
      return;
    }
    // a directory: materialize its merged subtree at the destination (payload arrays are shared, not copied), then drop the source.
    // The new directory is OPAQUE: everything below it is explicit, nothing of a base entry that was hidden there may show through.
    const items = collectTree(a.path, a.kidsBlocked, [], "");
    dropSubtree(b.path);
    const dir = clone(a.node);
    dir.opaque = true;
    setOv(b.path, dir);
    for (const [rel, e] of items) setOv(`${b.path}/${rel}`, clone(e));
    removeTree(a.path, a.blocked);
  }

  function chdir(p) {
    const r = need(resolve(pathArg(p), true), "chdir", p);
    if (r.node.t !== T_DIR) throw fsError("ENOTDIR", "chdir", p);
    cwd = r.path;
  }

  const fs = {
    readFileSync, existsSync, statSync, lstatSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, appendFileSync, copyFileSync,
    renameSync, unlinkSync, rmSync, rmdirSync, symlinkSync, readlinkSync, realpathSync, openSync, readSync, closeSync, fstatSync, accessSync,
    chdir,
    constants: Object.freeze({ F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, COPYFILE_EXCL: 1 }),
    Stats,
    Dirent,
  };
  // the working directory relative paths resolve against (assign to change it, like chdir)
  Object.defineProperty(fs, "cwd", { get: () => cwd, set: (p) => chdir(p), enumerable: true });
  return fs;
}
