// The browser build's in-memory filesystem (src/generator/browser/vfs.mjs) against the real `node:fs`.
//   (a) DIFFERENTIAL: the same call sequence on a real temp dir and on the VFS must give the same results, the same error
//       codes / syscalls / messages, and the same final tree — files, directories, symlinks (file / directory, relative /
//       absolute, chains, dangling, loops, into the read-only base), rename, rm, mkdir -p, errors.
//   (b) the base is read-only and shared: overlay writes never touch it; a tombstone hides a base file, a later write resurrects it.
//   (c) the Nightmare overlay pattern (game-mode.mjs ensureModeOverlay's exact fs call sequence) on a game-data-like base.
//   (d) the real shipped pack (public/game-data/noita-data.pack) mounted at /install.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createVfs, fromPackFiles, posix } from "../../../generator/browser/vfs.mjs";
import { readPackFile } from "../../../generator/tools/data-pack.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const PACK = path.join(ROOT, "public/game-data/noita-data.pack");
const enc = (s) => new TextEncoder().encode(s);
const hex = (b) => Buffer.from(b).toString("hex");
const join = (d, n) => (d.endsWith("/") ? d + n : `${d}/${n}`);

// ---------------------------------------------------------------------------------------------------------------------
// the two sides of a differential run. The VFS is mounted at "/"; the real tree lives under a temp dir T. P(rel) is the
// absolute path of `rel` on a side, norm() maps a side's strings back to the VFS spelling (T removed).
// ---------------------------------------------------------------------------------------------------------------------
const BASE = new Map([
  ["/base/data/a.xml", enc("<A/>")],
  ["/base/data/sub/b.xml", enc("<B/>")],
  ["/base/data/sub/deep/c.txt", enc("ccc")],
  ["/base/data/only/only.txt", enc("only")],
  ["/base/mods/m/mod.xml", enc("<Mod/>")],
  ["/base/mods/m/data/x.lua", enc("x = 1\n")],
  ["/base/bin.dat", Uint8Array.from([0, 1, 2, 253, 254, 255])],
  ["/base/bom.txt", Uint8Array.from([0xef, 0xbb, 0xbf, 0x68, 0x69])],
  ["/base/bad-utf8.txt", Uint8Array.from([0x68, 0xff, 0xc3, 0x28, 0x69, 0xe2, 0x82])],
  ["/base/empty.bin", new Uint8Array(0)],
]);

function realSide(T) {
  return { name: "node", fs, P: (rel) => (rel ? `${T}/${rel}` : T), norm: (s) => s.split(`${T}/`).join("/").split(T).join("/") }; // T/x -> /x, a bare T -> /
}
function vfsSide(base) {
  return { name: "vfs", fs: createVfs(base), P: (rel) => `/${rel}`, norm: (s) => s };
}
function materialize(T, base) {
  for (const [k, v] of base) {
    fs.mkdirSync(path.dirname(T + k), { recursive: true });
    fs.writeFileSync(T + k, v);
  }
}

const kindOf = (x) => (x.isSymbolicLink() ? "link" : x.isDirectory() ? "dir" : x.isFile() ? "file" : "other");
// anything a call returned -> a plain value comparable across the two sides
function norm(side, v) {
  if (v === undefined) return { undefined: true };
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return side.norm(v);
  if (ArrayBuffer.isView(v)) return { bytes: hex(v), buffer: typeof Buffer !== "undefined" && Buffer.isBuffer(v) };
  if (Array.isArray(v)) return v.map((x) => norm(side, x));
  if (typeof v.isFile === "function" && typeof v.isDirectory === "function") {
    if ("parentPath" in v) return { dirent: v.name, kind: kindOf(v), parentPath: side.norm(v.parentPath) };
    const k = kindOf(v);
    // (a dir's size is the filesystem's business; a link's size is its target's length, which differs for absolute targets: see "stat sizes")
    return { stats: k, size: k === "file" ? v.size : -1, typeBits: v.mode & 0o170000, mtime: v.mtime instanceof Date && typeof v.mtimeMs === "number" };
  }
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(side, x)]));
}
function outcome(side, fn) {
  try {
    return { ok: norm(side, fn(side)) };
  } catch (e) {
    const info = { code: e.code, syscall: e.syscall, errno: e.errno, name: e.name, message: side.norm(String(e.message)) };
    if (e.path !== undefined) info.path = side.norm(e.path);
    if (e.dest !== undefined) info.dest = side.norm(e.dest);
    return { err: info };
  }
}
// snapshot of a whole tree (lstat-based: symlinks are listed, not followed)
function snapshot(side, dir = side.P(""), out = []) {
  for (const name of side.fs.readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = side.fs.lstatSync(full);
    if (st.isSymbolicLink()) out.push(`L ${side.norm(full)} -> ${side.norm(side.fs.readlinkSync(full))}`);
    else if (st.isDirectory()) { out.push(`D ${side.norm(full)}`); snapshot(side, full, out); }
    else out.push(`F ${side.norm(full)} ${hex(side.fs.readFileSync(full))}`);
  }
  return out;
}

let T;
let real;
let virt;
// runs every step on both sides; asserts the same outcome each time. -> the outcomes of the real side
function run(steps) {
  const results = [];
  for (const [name, fn, opts = {}] of steps) {
    const a = outcome(real, fn);
    const b = outcome(virt, fn);
    if (opts.codeOnly) {
      expect(b.err?.code, name).toEqual(a.err?.code);
      if (!a.err) expect(b.ok, name).toEqual(a.ok);
    } else expect(b, name).toEqual(a);
    results.push(a);
  }
  return results;
}
const sameTree = () => expect(snapshot(virt)).toEqual(snapshot(real));

beforeAll(() => {
  T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vfs-test-")));
  materialize(T, BASE);
  real = realSide(T);
  virt = vfsSide(BASE);
});
afterAll(() => fs.rmSync(T, { recursive: true, force: true }));

// ---------------------------------------------------------------------------------------------------------------------
// (a) differential vs node:fs
// ---------------------------------------------------------------------------------------------------------------------
describe("differential vs node:fs", () => {
  test("setup: mkdir -p, files, symlinks (file / dir, relative / absolute, chain, dangling, loop, into the base)", () => {
    const w = (rel, data, opts) => (s) => s.fs.writeFileSync(s.P(rel), data, opts);
    const ln = (target, rel) => (s) => s.fs.symlinkSync(typeof target === "function" ? target(s) : target, s.P(rel));
    const out = run([
      ["mkdir -p returns the first created dir", (s) => s.fs.mkdirSync(s.P("w/d1/sub/deep"), { recursive: true })],
      ["a.txt", w("w/d1/a.txt", "alpha")],
      ["b.bin", w("w/d1/sub/b.bin", Buffer.from([0, 1, 2, 255]))],
      ["c.txt", w("w/d1/sub/deep/c.txt", "gamma")],
      ["empty", w("w/d1/empty", "")],
      ["file link (relative)", ln("a.txt", "w/d1/flink")],
      ["dir link (relative)", ln("sub", "w/d1/dlink_rel")],
      ["dir link (absolute)", ln((s) => s.P("w/d1/sub/deep"), "w/d1/dlink_abs")],
      ["chain 1", ln("flink", "w/d1/chain1")],
      ["chain 2", ln("chain1", "w/d1/chain2")],
      ["chain 3", ln("chain2", "w/d1/chain3")],
      ["dangling", ln("missing", "w/d1/dangling")],
      ["loop A", ln("loopB", "w/d1/loopA")],
      ["loop B", ln("loopA", "w/d1/loopB")],
      ["link with .. in its target", ln("../d1/sub/../a.txt", "w/d1/sub/updot")],
      ["link to a base dir (absolute)", ln((s) => s.P("base/data"), "w/d1/tobase")],
      ["link to a base file (absolute)", ln((s) => s.P("base/data/a.xml"), "w/d1/tobase_file")],
      ["link to a base dir (relative)", ln("../../base/data/sub", "w/d1/relbase")],
      ["link to a link to a dir", ln("dlink_rel", "w/d1/dd")],
      ["link chain of 40 (the limit) and 41 (one too many)", (s) => {
        s.fs.mkdirSync(s.P("w/chain"));
        s.fs.symlinkSync("../d1/a.txt", s.P("w/chain/l0"));
        for (let i = 1; i <= 41; i++) s.fs.symlinkSync(`l${i - 1}`, s.P(`w/chain/l${i}`));
      }],
    ]);
    expect(out.every((o) => !o.err)).toBe(true);
    sameTree();
  });

  const PATHS = [
    "w/d1/a.txt", "w/d1/flink", "w/d1/chain3", "w/d1/dlink_rel", "w/d1/dlink_rel/b.bin", "w/d1/dlink_abs/c.txt", "w/d1/dlink_rel/../a.txt",
    "w/d1/sub/updot", "w/d1/dangling", "w/d1/loopA", "w/d1/nope", "w/d1/a.txt/x", "w/d1/tobase", "w/d1/tobase/a.xml", "w/d1/tobase_file",
    "w/d1/relbase", "w/d1/relbase/deep/c.txt", "w/d1/dd", "w/d1/dd/deep", "w/d1/./sub/../a.txt", "w/d1/", "w/d1/a.txt/", "w/d1/dlink_rel/",
    "w/d1/flink/", "w/d1/dangling/x", "w/d1/empty", "w/chain/l40", "w/chain/l41", "base/data/a.xml", "base/data/sub", "base/data/sub/",
    "base/mods/m/data/x.lua", "base/bin.dat", "base/bom.txt", "base/bad-utf8.txt", "base/empty.bin", "base/nope", "base/data/a.xml/x",
    "base/data/../mods/m/mod.xml", "w/d1/tobase/../../d1/a.txt", "", "w/nope/deeper/still",
  ];
  const READ_OPS = {
    readFile: (s, p) => s.fs.readFileSync(p),
    readFileUtf8: (s, p) => s.fs.readFileSync(p, "utf8"),
    exists: (s, p) => s.fs.existsSync(p),
    stat: (s, p) => s.fs.statSync(p),
    lstat: (s, p) => s.fs.lstatSync(p),
    statNoThrow: (s, p) => s.fs.statSync(p, { throwIfNoEntry: false }),
    lstatNoThrow: (s, p) => s.fs.lstatSync(p, { throwIfNoEntry: false }),
    readdir: (s, p) => s.fs.readdirSync(p).sort(),
    readdirTypes: (s, p) => s.fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)),
    readlink: (s, p) => s.fs.readlinkSync(p),
    realpath: (s, p) => s.fs.realpathSync(p),
    realpathNative: (s, p) => s.fs.realpathSync.native(p),
    access: (s, p) => s.fs.accessSync(p),
    open: (s, p) => { const fd = s.fs.openSync(p, "r"); try { const st = s.fs.fstatSync(fd); const b = Buffer.alloc(4); const n = s.fs.readSync(fd, b, 0, 4, 0); return [kindOf(st), n, b]; } finally { s.fs.closeSync(fd); } },
  };
  test("reads: every read API x a table of paths (symlinks, base, .., trailing slashes, errors)", () => {
    const steps = [];
    for (const rel of PATHS) for (const [op, fn] of Object.entries(READ_OPS)) steps.push([`${op}(${JSON.stringify(rel)})`, (s) => fn(s, s.P(rel))]);
    const out = run(steps);
    // sanity: the table really exercises both successes and failures
    expect(out.filter((o) => o.ok).length).toBeGreaterThan(150);
    expect(out.filter((o) => o.err).length).toBeGreaterThan(100);
    expect(new Set(out.filter((o) => o.err).map((o) => o.err.code))).toEqual(new Set(["ENOENT", "ENOTDIR", "EISDIR", "ELOOP", "EINVAL"]));
  });

  test("reads: encodings", () => {
    const steps = [];
    for (const rel of ["base/bin.dat", "base/bom.txt", "base/bad-utf8.txt", "base/empty.bin", "w/d1/a.txt"]) {
      for (const e of ["utf8", "utf-8", "latin1", "binary", "ascii", "hex", "base64", "base64url", "utf16le", "ucs2", "UTF8"]) steps.push([`${e} ${rel}`, (s) => s.fs.readFileSync(s.P(rel), e)]);
      steps.push([`{encoding} ${rel}`, (s) => s.fs.readFileSync(s.P(rel), { encoding: "utf8" })]);
      steps.push([`{encoding: null} ${rel}`, (s) => s.fs.readFileSync(s.P(rel), { encoding: null })]);
      steps.push([`{flag} ${rel}`, (s) => s.fs.readFileSync(s.P(rel), { encoding: "hex", flag: "r" })]);
    }
    steps.push(["bad encoding", (s) => s.fs.readFileSync(s.P("w/d1/a.txt"), "nope"), { codeOnly: true }]);
    steps.push(["bad path type", (s) => s.fs.readFileSync(42.5), { codeOnly: true }]);
    steps.push(["nul in path", (s) => s.fs.readFileSync(s.P("w/d1/a\0.txt")), { codeOnly: true }]);
    run(steps);
    // the BOM and an invalid sequence survive exactly like Buffer#toString
    expect(virt.fs.readFileSync("/base/bom.txt", "utf8")).toBe("\ufeffhi");
    expect(virt.fs.readFileSync("/base/bad-utf8.txt", "utf8")).toBe(fs.readFileSync(path.join(T, "base/bad-utf8.txt"), "utf8"));
  });

  test("file descriptors: cursor reads, positional reads, option-object form, errors", () => {
    const steps = [
      ["cursor reads", (s) => {
        const fd = s.fs.openSync(s.P("base/data/sub/deep/c.txt"));
        const b = Buffer.alloc(8, 0x2e);
        const r = [s.fs.readSync(fd, b, 0, 2), s.fs.readSync(fd, b, 2, 5), s.fs.readSync(fd, b, 0, 4), hex(b)];
        s.fs.closeSync(fd);
        return r;
      }],
      ["positional reads do not move the cursor", (s) => {
        const fd = s.fs.openSync(s.P("w/d1/a.txt"), "r");
        const b = Buffer.alloc(3);
        const r = [s.fs.readSync(fd, b, 0, 3, 2), hex(b), s.fs.readSync(fd, b, 0, 3, null), hex(b), s.fs.readSync(fd, b, 0, 3, 100)];
        s.fs.closeSync(fd);
        return r;
      }],
      ["options form + defaults", (s) => {
        const fd = s.fs.openSync(s.P("w/d1/a.txt"), "r");
        const b = Buffer.alloc(10, 0x2e);
        const r = [s.fs.readSync(fd, b, { offset: 1, length: 3, position: 1 }), s.fs.readSync(fd, b), hex(b)];
        s.fs.closeSync(fd);
        return r;
      }],
      ["readFileSync(fd)", (s) => { const fd = s.fs.openSync(s.P("w/d1/a.txt"), "r"); const r = s.fs.readFileSync(fd, "utf8"); s.fs.closeSync(fd); return r; }],
      ["read a directory fd", (s) => { const fd = s.fs.openSync(s.P("w/d1"), "r"); try { return s.fs.readSync(fd, Buffer.alloc(4), 0, 4, 0); } finally { s.fs.closeSync(fd); } }],
      ["closed fd", (s) => { const fd = s.fs.openSync(s.P("w/d1/a.txt"), "r"); s.fs.closeSync(fd); return s.fs.readSync(fd, Buffer.alloc(1), 0, 1, 0); }],
      ["closing twice", (s) => { const fd = s.fs.openSync(s.P("w/d1/a.txt"), "r"); s.fs.closeSync(fd); s.fs.closeSync(fd); }],
      ["fstat of a bad fd", (s) => s.fs.fstatSync(987654)],
      ["open missing", (s) => s.fs.openSync(s.P("w/nope"), "r")],
    ];
    run(steps);
  });

  test("mkdir / mkdir -p / mkdtemp: return values and errors", () => {
    const md = (rel, o) => (s) => s.fs.mkdirSync(s.P(rel), o);
    const R = { recursive: true };
    run([
      ["existing dir", md("w/d1/sub")],
      ["existing via a dir link", md("w/d1/dlink_rel")],
      ["over a file", md("w/d1/a.txt")],
      ["over a dangling link", md("w/d1/dangling")],
      ["missing parent", md("w/q/r")],
      ["under a file", md("w/d1/a.txt/x")],
      ["through a dir link", md("w/d1/dlink_rel/newdir")],
      ["trailing slash", md("w/newd1/")],
      ["mode option", md("w/m1", { mode: 0o700 })],
      ["-p on an existing dir -> undefined", md("w/d1/sub/deep", R)],
      ["-p partially existing -> the first created", md("w/d1/sub/deep/x/y/z", R)],
      ["-p a single new level", md("w/p1", R)],
      ["-p trailing slash", md("w/t2/u/", R)],
      ["-p through a dir link", md("w/d1/dlink_rel/n1/n2", R)],
      ["-p over a file", md("w/d1/a.txt", R)],
      ["-p under a file", md("w/d1/a.txt/q/r", R)],
      ["-p over a dangling link", md("w/d1/dangling", R)],
      ["-p under a dangling link", md("w/d1/dangling/x", R)],
      ["-p through a loop", md("w/d1/loopA/x", R)],
      ["-p inside the base", md("base/data/newdir/sub", R)],
      ["-p on a base dir -> undefined", md("base/data/sub", R)],
      ["-p with ..", md("w/d1/../d1/zz/yy", R)],
      ["-p over a file link", md("w/d1/flink", R)],
      ["-p over a dir link", md("w/d1/dd", R)],
      ["mkdtemp", (s) => {
        const prefix = s.P("w/tmp-");
        const r = s.fs.mkdtempSync(prefix);
        const info = [r.length - prefix.length, r.startsWith(prefix), s.fs.statSync(r).isDirectory(), s.fs.readdirSync(r)];
        s.fs.rmdirSync(r);
        return info;
      }],
      ["mkdtemp, missing parent", (s) => s.fs.mkdtempSync(s.P("w/nope/tmp-"))],
    ]);
    sameTree();
  });

  test("writeFileSync / appendFileSync: through links, into the base, flags, data types", () => {
    const w = (rel, data, o) => (s) => s.fs.writeFileSync(s.P(rel), data, o);
    const a = (rel, data, o) => (s) => s.fs.appendFileSync(s.P(rel), data, o);
    const rd = (rel, e) => (s) => s.fs.readFileSync(s.P(rel), e);
    run([
      ["overwrite", w("w/d1/a.txt", "alpha2")], ["read back", rd("w/d1/a.txt", "utf8")],
      ["through a file link", w("w/d1/flink", "via link")], ["the link's target changed", rd("w/d1/a.txt", "utf8")], ["link still a link", (s) => s.fs.lstatSync(s.P("w/d1/flink")).isSymbolicLink()],
      ["through a dir link", w("w/d1/dlink_rel/new.txt", "n")], ["read via the other name", rd("w/d1/sub/new.txt", "utf8")],
      ["through a dangling link creates the target", w("w/d1/dangling", "created")], ["target now exists", rd("w/d1/missing", "utf8")],
      ["onto a directory", w("w/d1/sub", "x")], ["onto a dir link", w("w/d1/dlink_rel", "x")],
      ["missing parent", w("w/q/x", "x")], ["under a file", w("w/d1/a.txt/x", "x")], ["through a loop", w("w/d1/loopA", "x")],
      ["wx on an existing file", w("w/d1/a.txt", "x", { flag: "wx" })], ["wx on a new file", w("w/wx.txt", "x", { flag: "wx" })],
      ["wx on a link", w("w/d1/flink", "x", { flag: "wx" })], ["ax", w("w/wx.txt", "y", { flag: "ax" })], ["flag a", w("w/wx.txt", "z", { flag: "a" })], ["read", rd("w/wx.txt", "utf8")],
      ["Buffer", w("w/buf.bin", Buffer.from([1, 2, 3]))], ["Uint8Array", w("w/u8.bin", Uint8Array.from([4, 5, 6]))],
      ["Uint16Array (raw bytes)", w("w/u16.bin", Uint16Array.from([0x0102, 0x0304]))], ["DataView", w("w/dv.bin", new DataView(new Uint8Array([7, 8]).buffer))],
      ["read buf", rd("w/buf.bin")], ["read u16", rd("w/u16.bin")], ["read dv", rd("w/dv.bin")],
      ["a number is refused", w("w/num", 5), { codeOnly: true }], ["undefined is refused", w("w/undef", undefined), { codeOnly: true }],
      ["hex string", w("w/hex.bin", "68656c6c6f", "hex")], ["read hex", rd("w/hex.bin", "utf8")],
      ["base64 option object", w("w/b64.bin", "aGVsbG8=", { encoding: "base64" })], ["read b64", rd("w/b64.bin", "utf8")],
      ["latin1", w("w/l1.bin", "caf\u00e9", "latin1")], ["read l1", rd("w/l1.bin", "hex")],
      ["utf16le", w("w/u16le.bin", "h\u00e9", "utf16le")], ["read u16le", rd("w/u16le.bin", "hex")],
      ["utf8 multibyte + lone surrogate", w("w/utf.txt", "\u00e9\u20ac\ud83d\ude00\ud800x")], ["read utf", rd("w/utf.txt", "hex")],
      ["empty", w("w/empty.txt", "")], ["empty read", rd("w/empty.txt")],
      ["overwrite a base file", w("base/data/a.xml", "<changed/>")], ["read it (also through a link into the base)", rd("w/d1/tobase_file", "utf8")], ["its sibling is untouched", rd("base/data/sub/b.xml", "utf8")],
      ["new file in a base dir", w("base/data/new.xml", "<new/>")], ["listed", (s) => s.fs.readdirSync(s.P("base/data")).sort()],
      ["new file through a link into a base dir", w("w/d1/tobase/via.xml", "v")], ["read it", rd("base/data/via.xml", "utf8")],
      ["append, new file", a("w/ap.txt", "one")], ["append, existing", a("w/ap.txt", "-two")], ["append via link", a("w/d1/flink", "+")],
      ["append a Buffer", a("w/ap.txt", Buffer.from("-buf"))], ["append to a base file", a("base/data/sub/b.xml", "<!--c-->")],
      ["append, missing parent", a("w/q/x", "x")], ["append to a dir", a("w/d1/sub", "x")],
      ["read ap", rd("w/ap.txt", "utf8")], ["read appended base file", rd("base/data/sub/b.xml", "utf8")], ["read a.txt", rd("w/d1/a.txt", "utf8")],
      ["mode option is accepted", w("w/modefile", "m", { mode: 0o600 })],
    ]);
    sameTree();
  });

  test("copyFileSync", () => {
    const cp = (a, b, m) => (s) => s.fs.copyFileSync(s.P(a), s.P(b), m);
    const rd = (rel) => (s) => s.fs.readFileSync(s.P(rel), "utf8");
    run([
      ["to a new file", cp("w/d1/sub/b.bin", "w/cp1")], ["read", (s) => hex(s.fs.readFileSync(s.P("w/cp1")))],
      ["over an existing file", cp("w/d1/a.txt", "w/cp1")], ["read", rd("w/cp1")],
      ["EXCL over an existing file", cp("w/d1/a.txt", "w/cp1", fs.constants.COPYFILE_EXCL)],
      ["EXCL to a new file", cp("w/d1/a.txt", "w/cp2", fs.constants.COPYFILE_EXCL)],
      ["from a link", cp("w/d1/chain3", "w/cp3")], ["read", rd("w/cp3")],
      ["to a dangling link (creates its target)", cp("w/d1/a.txt", "w/d1/dangling")],
      ["from a base file", cp("base/data/a.xml", "w/cp4")], ["read", rd("w/cp4")],
      ["onto a base file", cp("w/d1/a.txt", "base/data/sub/b.xml")], ["read", rd("base/data/sub/b.xml")],
      ["source is a directory", cp("w/d1", "w/cp5")], ["destination is a directory", cp("w/d1/a.txt", "w/d1/sub")],
      ["missing source", cp("w/nope", "w/cp6")], ["missing destination dir", cp("w/d1/a.txt", "w/q/cp7")],
    ]);
    sameTree();
  });

  test("renameSync: files, links, dirs, atomic overwrite, base entries, errors", () => {
    const mv = (a, b) => (s) => s.fs.renameSync(s.P(a), s.P(b));
    const rd = (rel, e = "utf8") => (s) => s.fs.readFileSync(s.P(rel), e);
    const ex = (rel) => (s) => s.fs.existsSync(s.P(rel));
    run([
      ["file to a new name", mv("w/d1/empty", "w/d1/empty2")], ["old gone", ex("w/d1/empty")], ["new there", ex("w/d1/empty2")],
      ["a link to a file that moved now dangles", (s) => { s.fs.renameSync(s.P("w/d1/a.txt"), s.P("w/d1/a2.txt")); return [s.fs.existsSync(s.P("w/d1/flink")), s.fs.existsSync(s.P("w/d1/a2.txt"))]; }],
      ["and back", mv("w/d1/a2.txt", "w/d1/a.txt")],
      ["over an existing file (atomic)", (s) => {
        s.fs.writeFileSync(s.P("w/r1"), "one"); s.fs.writeFileSync(s.P("w/r2"), "two");
        s.fs.renameSync(s.P("w/r1"), s.P("w/r2"));
        return [s.fs.readFileSync(s.P("w/r2"), "utf8"), s.fs.existsSync(s.P("w/r1"))];
      }],
      ["a symlink is moved as a symlink", mv("w/d1/flink", "w/d1/flink2")], ["lstat", (s) => s.fs.lstatSync(s.P("w/d1/flink2")).isSymbolicLink()], ["readlink", (s) => s.fs.readlinkSync(s.P("w/d1/flink2"))], ["read through it", rd("w/d1/flink2")],
      ["a dir link", mv("w/d1/dlink_rel", "w/d1/dlink_rel2")], ["read through it", rd("w/d1/dlink_rel2/b.bin", "hex")], ["old name gone", ex("w/d1/dlink_rel")],
      ["a dir with content", mv("w/d1/sub/deep", "w/deep_moved")], ["its listing", (s) => s.fs.readdirSync(s.P("w/deep_moved")).sort()],
      ["an absolute link into it dangles", (s) => s.fs.existsSync(s.P("w/d1/dlink_abs"))], ["the old place is gone", ex("w/d1/sub/deep")],
      ["a dir over an empty dir", (s) => { s.fs.mkdirSync(s.P("w/empty1")); s.fs.renameSync(s.P("w/deep_moved"), s.P("w/empty1")); return s.fs.readdirSync(s.P("w/empty1")).sort(); }],
      ["a dir over a non-empty dir", (s) => { s.fs.mkdirSync(s.P("w/ne1")); s.fs.mkdirSync(s.P("w/ne2")); s.fs.writeFileSync(s.P("w/ne1/x"), "x"); s.fs.renameSync(s.P("w/ne2"), s.P("w/ne1")); }],
      ["a file over a dir", mv("w/d1/a.txt", "w/ne1")], ["a dir over a file", mv("w/ne1", "w/d1/a.txt")],
      ["a dir into itself", mv("w/ne1", "w/ne1/inner")], ["a dir into its own descendant via a link", mv("w/d1", "w/d1/sub/x")],
      ["onto itself", mv("w/ne1", "w/ne1")], ["missing source", mv("w/nope", "w/x")], ["missing destination parent", mv("w/ne1", "w/q/x")],
      ["a base file out", mv("base/data/a.xml", "w/moved.xml")], ["read it", rd("w/moved.xml")], ["the base spot is empty", ex("base/data/a.xml")], ["listing", (s) => s.fs.readdirSync(s.P("base/data")).sort()],
      ["a base dir out", mv("base/data/sub", "w/subcopy")], ["listing", (s) => s.fs.readdirSync(s.P("w/subcopy")).sort()], ["read below it", rd("w/subcopy/deep/c.txt")],
      ["the base dir is gone", ex("base/data/sub")], ["the link into it dangles", ex("w/d1/relbase")],
      ["into the base (re-creating a hidden name)", mv("w/moved.xml", "base/data/a.xml")], ["read", rd("base/data/a.xml")],
      ["make the moved dir differ from the base dir it will land on", (s) => s.fs.unlinkSync(s.P("w/subcopy/b.xml"))],
      ["a dir into the base (re-creating a hidden dir)", mv("w/subcopy", "base/data/sub")], ["read below it", rd("base/data/sub/deep/c.txt")], ["listing", (s) => s.fs.readdirSync(s.P("base/data")).sort()],
      ["nothing of the hidden base dir shows through the moved one", (s) => [s.fs.readdirSync(s.P("base/data/sub")), s.fs.existsSync(s.P("base/data/sub/b.xml"))]],
      ["a whole base subtree", mv("base/mods", "w/mods_moved")], ["read below it", rd("w/mods_moved/m/data/x.lua")], ["gone", ex("base/mods")],
    ]);
    sameTree();
  });

  test("unlinkSync / rmdirSync / rmSync", () => {
    const rd = (rel, e = "utf8") => (s) => s.fs.readFileSync(s.P(rel), e);
    const ex = (rel) => (s) => s.fs.existsSync(s.P(rel));
    const rm = (rel, o) => (s) => s.fs.rmSync(s.P(rel), o);
    run([
      ["unlink a file", (s) => s.fs.unlinkSync(s.P("w/cp1"))], ["gone", ex("w/cp1")],
      ["unlink a link: the target survives", (s) => { s.fs.unlinkSync(s.P("w/d1/chain3")); return [s.fs.existsSync(s.P("w/d1/chain3")), s.fs.existsSync(s.P("w/d1/chain2"))]; }],
      ["unlink a dir link: the dir survives", (s) => { s.fs.unlinkSync(s.P("w/d1/dd")); return s.fs.existsSync(s.P("w/d1/sub/b.bin")); }],
      ["unlink a dir", (s) => s.fs.unlinkSync(s.P("w/d1/sub"))], ["unlink a missing", (s) => s.fs.unlinkSync(s.P("w/nope"))],
      ["unlink through a dir link", (s) => s.fs.unlinkSync(s.P("w/d1/dlink_rel2/b.bin"))], ["gone from the real dir", ex("w/d1/sub/b.bin")],
      ["unlink a dangling link", (s) => s.fs.unlinkSync(s.P("w/d1/loopA"))],
      ["unlink under a file", (s) => s.fs.unlinkSync(s.P("w/d1/a.txt/x"))],
      ["unlink a base file", (s) => s.fs.unlinkSync(s.P("base/data/only/only.txt"))], ["gone", ex("base/data/only/only.txt")],
      ["its dir is now empty but still there", (s) => [s.fs.existsSync(s.P("base/data/only")), s.fs.readdirSync(s.P("base/data/only"))]],
      ["write it again (resurrect)", (s) => s.fs.writeFileSync(s.P("base/data/only/only.txt"), "back")], ["read", rd("base/data/only/only.txt")],
      ["rmdir a non-empty dir", (s) => s.fs.rmdirSync(s.P("w/d1"))], ["rmdir a file", (s) => s.fs.rmdirSync(s.P("w/d1/a.txt"))],
      ["rmdir a dir link", (s) => s.fs.rmdirSync(s.P("w/d1/dlink_rel2"))], ["rmdir missing", (s) => s.fs.rmdirSync(s.P("w/nope"))],
      ["rmdir an empty dir", (s) => { s.fs.mkdirSync(s.P("w/e1")); s.fs.rmdirSync(s.P("w/e1")); return s.fs.existsSync(s.P("w/e1")); }],
      ["rmdir a base dir once emptied", (s) => { s.fs.unlinkSync(s.P("base/data/only/only.txt")); s.fs.rmdirSync(s.P("base/data/only")); return s.fs.existsSync(s.P("base/data/only")); }],
      ["a dir re-created over it is EMPTY (opaque)", (s) => { s.fs.mkdirSync(s.P("base/data/only")); return s.fs.readdirSync(s.P("base/data/only")); }],
      ["rm a file", rm("w/cp3")], ["rm missing", rm("w/nope")], ["rm missing, force", rm("w/nope", { force: true })], ["rm recursive missing", rm("w/nope", { recursive: true })],
      ["rm under a file", rm("w/d1/a.txt/x")], ["rm under a file, force", rm("w/d1/a.txt/x", { force: true })],
      ["rm a dir without recursive", rm("w/empty1")], ["rm a non-empty dir without recursive", rm("w/d1")],
      ["rm a dir link: removes only the link", (s) => { s.fs.rmSync(s.P("w/d1/dlink_rel2"), { recursive: true }); return s.fs.existsSync(s.P("w/d1/sub")); }],
      ["rm -r a tree", rm("w/d1/sub", { recursive: true })], ["gone", ex("w/d1/sub")], ["a link into it dangles", ex("w/d1/updot")],
      ["rm -r a dir holding links into the base: the base survives", (s) => {
        s.fs.mkdirSync(s.P("w/holder/in"), { recursive: true });
        s.fs.symlinkSync(s.P("base/data"), s.P("w/holder/in/lnk"));
        s.fs.rmSync(s.P("w/holder"), { recursive: true, force: true });
        return [s.fs.existsSync(s.P("w/holder")), s.fs.existsSync(s.P("base/data/a.xml"))];
      }],
      ["rm -r a base dir", rm("base/data/sub", { recursive: true })], ["gone", ex("base/data/sub")], ["listing", (s) => s.fs.readdirSync(s.P("base/data")).sort()],
      ["re-create it: it is empty", (s) => { s.fs.mkdirSync(s.P("base/data/sub")); return s.fs.readdirSync(s.P("base/data/sub")); }],
      ["a base file written below it", (s) => { s.fs.writeFileSync(s.P("base/data/sub/b.xml"), "fresh"); return [s.fs.readFileSync(s.P("base/data/sub/b.xml"), "utf8"), s.fs.readdirSync(s.P("base/data/sub"))]; }],
      ["the old deep dir stayed hidden", ex("base/data/sub/deep")],
      ["rm -r a base dir with overlay content mixed in", (s) => {
        s.fs.writeFileSync(s.P("base/mods_extra.txt"), "x");
        s.fs.mkdirSync(s.P("base/data/zz"), { recursive: true });
        s.fs.writeFileSync(s.P("base/data/zz/new.txt"), "n");
        s.fs.rmSync(s.P("base/data"), { recursive: true });
        return [s.fs.existsSync(s.P("base/data")), s.fs.readdirSync(s.P("base")).sort()];
      }],
    ]);
    sameTree();
  });

  test("symlinkSync / readlinkSync errors and symlink resolution limits", () => {
    const ln = (t, rel) => (s) => s.fs.symlinkSync(t, s.P(rel));
    run([
      ["onto an existing file", ln("x", "w/d1/a.txt")], ["onto an existing dir", ln("x", "w/d1")], ["onto a dangling link", ln("x", "w/d1/dangling")],
      ["missing parent", ln("x", "w/q/lnk")], ["under a file", ln("x", "w/d1/a.txt/lnk")],
      ["a relative link to a dir, followed in the middle of a path", (s) => { s.fs.mkdirSync(s.P("w/lk/real/inner"), { recursive: true }); s.fs.writeFileSync(s.P("w/lk/real/inner/f"), "F"); s.fs.symlinkSync("real", s.P("w/lk/L")); return s.fs.readFileSync(s.P("w/lk/L/inner/f"), "utf8"); }],
      ["`..` after a dir link is the PARENT OF THE TARGET", (s) => { s.fs.symlinkSync("inner", s.P("w/lk/real/J")); s.fs.writeFileSync(s.P("w/lk/real/sibling"), "S"); return s.fs.readFileSync(s.P("w/lk/L/J/../sibling"), "utf8"); }],
      ["an absolute link restarts at the root", (s) => { s.fs.symlinkSync(s.P("w/lk/real"), s.P("w/lk/real/inner/up")); return s.fs.readFileSync(s.P("w/lk/L/inner/up/inner/f"), "utf8"); }],
      ["a link whose target is a path with a trailing slash", (s) => { s.fs.symlinkSync("real/", s.P("w/lk/T")); return s.fs.readdirSync(s.P("w/lk/T")); }],
      ["realpath through all of it", (s) => s.fs.realpathSync(s.P("w/lk/L/J/../inner/up/inner/f")), { codeOnly: false }],
      ["a link to the root", (s) => { s.fs.symlinkSync("/", s.P("w/lk/toroot")); return s.fs.statSync(s.P("w/lk/toroot")).isDirectory(); }],
      ["a link to ..", (s) => { s.fs.symlinkSync("..", s.P("w/lk/toparent")); return s.fs.realpathSync(s.P("w/lk/toparent/lk/real")); }],
      ["readlink on a file", (s) => s.fs.readlinkSync(s.P("w/d1/a.txt"))], ["readlink on a dir", (s) => s.fs.readlinkSync(s.P("w/d1"))],
      ["readlink, buffer encoding", (s) => s.fs.readlinkSync(s.P("w/lk/L"), "buffer")],
      ["an empty target is refused", (s) => s.fs.symlinkSync("", s.P("w/lk/empty")), { codeOnly: true }],
    ]);
    sameTree();
  });

  test("the final trees are identical (every entry, every byte, every link target)", () => {
    const a = snapshot(real);
    const b = snapshot(virt);
    expect(b).toEqual(a);
    expect(a.length).toBeGreaterThan(50);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// (b) the base is read-only and shared
// ---------------------------------------------------------------------------------------------------------------------
describe("the base is never mutated", () => {
  const mk = () => {
    const base = new Map([
      ["/data/a.xml", enc("<A/>")],
      ["/data/sub/b.xml", enc("<B/>")],
      ["/data/sub/c.xml", enc("<C/>")],
      ["/other/z.txt", enc("zzz")],
    ]);
    const copies = new Map([...base].map(([k, v]) => [k, Uint8Array.from(v)]));
    const intact = () => [...base].every(([k, v]) => hex(v) === hex(copies.get(k))) && base.size === copies.size;
    return { base, intact, fs: createVfs(base) };
  };

  test("a read is a zero-copy view of the stored bytes", () => {
    const { base, fs: v } = mk();
    const buf = v.readFileSync("/data/a.xml");
    expect(Buffer.isBuffer(buf)).toBe(true);
    const stored = base.get("/data/a.xml");
    expect(buf.buffer).toBe(stored.buffer);
    expect(buf.byteOffset).toBe(stored.byteOffset);
    expect(buf.length).toBe(stored.length);
  });

  test("writes, appends, deletes, renames and recursive removals leave the base Map and its bytes untouched", () => {
    const { base, intact, fs: v } = mk();
    const keys = [...base.keys()];
    v.writeFileSync("/data/a.xml", "<changed/>");
    v.appendFileSync("/data/sub/b.xml", "<!--x-->");
    v.copyFileSync("/data/sub/c.xml", "/data/c-copy.xml");
    v.renameSync("/other/z.txt", "/other/y.txt");
    v.unlinkSync("/data/sub/c.xml");
    v.mkdirSync("/new/dir", { recursive: true });
    v.writeFileSync("/new/dir/f", "f");
    v.rmSync("/data/sub", { recursive: true });
    expect(intact()).toBe(true);
    expect([...base.keys()]).toEqual(keys);
    // ... and the overlay shows the new state
    expect(v.readFileSync("/data/a.xml", "utf8")).toBe("<changed/>");
    expect(v.readFileSync("/data/c-copy.xml", "utf8")).toBe("<C/>");
    expect(v.existsSync("/other/z.txt")).toBe(false);
    expect(v.readFileSync("/other/y.txt", "utf8")).toBe("zzz");
    expect(v.existsSync("/data/sub")).toBe(false);
    expect(v.readdirSync("/data")).toEqual(["a.xml", "c-copy.xml"]);
  });

  test("two filesystems over the same base are independent", () => {
    const { base } = mk();
    const a = createVfs(base);
    const b = createVfs(base);
    a.writeFileSync("/data/a.xml", "A-only");
    a.unlinkSync("/other/z.txt");
    expect(b.readFileSync("/data/a.xml", "utf8")).toBe("<A/>");
    expect(b.existsSync("/other/z.txt")).toBe(true);
  });

  test("a tombstone hides a base file; a later write resurrects it; deleting again re-hides it", () => {
    const { intact, fs: v } = mk();
    v.unlinkSync("/data/a.xml");
    expect(v.existsSync("/data/a.xml")).toBe(false);
    expect(() => v.readFileSync("/data/a.xml")).toThrowError(expect.objectContaining({ code: "ENOENT" }));
    expect(() => v.statSync("/data/a.xml")).toThrowError(expect.objectContaining({ code: "ENOENT" }));
    expect(v.readdirSync("/data")).toEqual(["sub"]);
    v.writeFileSync("/data/a.xml", "again");
    expect(v.readFileSync("/data/a.xml", "utf8")).toBe("again");
    expect(v.readdirSync("/data")).toEqual(["a.xml", "sub"]);
    v.unlinkSync("/data/a.xml");
    expect(v.existsSync("/data/a.xml")).toBe(false);
    expect(intact()).toBe(true);
  });

  test("a removed base directory stays removed; a directory re-created over it is empty (nothing of the base shows through)", () => {
    const { fs: v } = mk();
    v.rmSync("/data/sub", { recursive: true });
    expect(v.readdirSync("/data")).toEqual(["a.xml"]);
    v.mkdirSync("/data/sub");
    expect(v.readdirSync("/data/sub")).toEqual([]);
    expect(v.existsSync("/data/sub/b.xml")).toBe(false);
    v.writeFileSync("/data/sub/new.xml", "n");
    expect(v.readdirSync("/data/sub")).toEqual(["new.xml"]);
    // a file standing where a base dir was, then a dir again
    v.rmSync("/data/sub", { recursive: true });
    v.writeFileSync("/data/sub", "now a file");
    expect(v.statSync("/data/sub").isFile()).toBe(true);
    expect(() => v.readFileSync("/data/sub/b.xml")).toThrowError(expect.objectContaining({ code: "ENOTDIR" }));
    v.unlinkSync("/data/sub");
    v.mkdirSync("/data/sub");
    expect(v.readdirSync("/data/sub")).toEqual([]);
  });

  test("rmdir of a base dir that was emptied one file at a time", () => {
    const { fs: v } = mk();
    v.unlinkSync("/data/sub/b.xml");
    v.unlinkSync("/data/sub/c.xml");
    expect(v.readdirSync("/data/sub")).toEqual([]);
    v.rmdirSync("/data/sub");
    expect(v.existsSync("/data/sub")).toBe(false);
  });

  test("symlinks into the base: reads see the base bytes; shadowing the base file changes what the link reads, not the base", () => {
    const { base, intact, fs: v } = mk();
    v.symlinkSync("/data/sub", "/lnk");
    v.symlinkSync("/data/a.xml", "/flnk");
    expect(v.readFileSync("/lnk/b.xml", "utf8")).toBe("<B/>");
    expect(v.readFileSync("/lnk/b.xml").buffer).toBe(base.get("/data/sub/b.xml").buffer);
    expect(v.realpathSync("/lnk/b.xml")).toBe("/data/sub/b.xml");
    v.writeFileSync("/flnk", "via link"); // follows the link: shadows /data/a.xml
    expect(v.readFileSync("/data/a.xml", "utf8")).toBe("via link");
    expect(v.lstatSync("/flnk").isSymbolicLink()).toBe(true);
    expect(intact()).toBe(true);
  });

  test("no Buffer global: readFileSync falls back to the Uint8Array itself", () => {
    const { base, fs: v } = mk();
    const saved = globalThis.Buffer;
    try {
      globalThis.Buffer = undefined;
      const r = v.readFileSync("/data/a.xml");
      expect(r).toBe(base.get("/data/a.xml"));
      expect(v.readFileSync("/data/a.xml", "utf8")).toBe("<A/>");
    } finally {
      globalThis.Buffer = saved;
    }
  });

  test("stat sizes: a file's length, a link's target length in BYTES; fstat agrees; every stat has the Date fields", () => {
    const { fs: v } = mk();
    v.symlinkSync("/data/sub", "/lnk");
    v.symlinkSync("caf\u00e9", "/u");
    expect(v.statSync("/data/a.xml").size).toBe(4);
    expect(v.lstatSync("/lnk").size).toBe(9);
    expect(v.lstatSync("/u").size).toBe(5);
    expect(v.statSync("/lnk").isDirectory()).toBe(true);
    const fd = v.openSync("/data/sub/b.xml");
    expect(v.fstatSync(fd).size).toBe(4);
    v.closeSync(fd);
    const st = v.statSync("/data/a.xml");
    for (const k of ["atime", "mtime", "ctime", "birthtime"]) expect(st[k]).toBeInstanceOf(Date);
    for (const k of ["atimeMs", "mtimeMs", "ctimeMs", "birthtimeMs", "mode", "ino", "dev", "nlink"]) expect(typeof st[k]).toBe("number");
    // overlay entries are stamped by the injected clock
    const clocked = createVfs(new Map(), { now: () => 1234567 });
    clocked.writeFileSync("/f", "x");
    expect(clocked.statSync("/f").mtimeMs).toBe(1234567);
    expect(clocked.statSync("/f").mtime.getTime()).toBe(1234567);
  });

  test("relative paths resolve against cwd; chdir / cwd setter", () => {
    const { fs: v } = mk();
    expect(v.cwd).toBe("/");
    expect(v.readFileSync("data/a.xml", "utf8")).toBe("<A/>");
    v.chdir("/data/sub");
    expect(v.cwd).toBe("/data/sub");
    expect(v.readFileSync("b.xml", "utf8")).toBe("<B/>");
    expect(v.readFileSync("../a.xml", "utf8")).toBe("<A/>");
    v.cwd = "/other";
    expect(v.readdirSync(".")).toEqual(["z.txt"]);
    expect(v.realpathSync("z.txt")).toBe("/other/z.txt");
    expect(() => v.chdir("/data/a.xml")).toThrowError(expect.objectContaining({ code: "ENOTDIR" }));
    expect(() => v.chdir("/nope")).toThrowError(expect.objectContaining({ code: "ENOENT" }));
    expect(createVfs(new Map(), { root: "/x" }).cwd).toBe("/x");
  });

  test("the error shape: Error with errno / code / syscall / path / dest and Node's message", () => {
    const { fs: v } = mk();
    let e;
    try { v.readFileSync("/data/nope.xml"); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(Error);
    expect({ code: e.code, errno: e.errno, syscall: e.syscall, path: e.path, message: e.message }).toEqual({
      code: "ENOENT", errno: -2, syscall: "open", path: "/data/nope.xml", message: "ENOENT: no such file or directory, open '/data/nope.xml'",
    });
    try { v.renameSync("/data/nope.xml", "/x"); } catch (x) { e = x; }
    expect({ code: e.code, path: e.path, dest: e.dest, message: e.message }).toEqual({
      code: "ENOENT", path: "/data/nope.xml", dest: "/x", message: "ENOENT: no such file or directory, rename '/data/nope.xml' -> '/x'",
    });
  });

  test("readdir is sorted by plain string comparison, in every flavour", () => {
    const base = new Map([["/d/b", enc("")], ["/d/B", enc("")], ["/d/a", enc("")], ["/d/_x", enc("")], ["/d/10", enc("")], ["/d/9", enc("")], ["/d/\u00e9", enc("")]]);
    const v = createVfs(base);
    const want = ["10", "9", "B", "_x", "a", "b", "\u00e9"];
    expect(v.readdirSync("/d")).toEqual(want);
    v.writeFileSync("/d/Z", "");
    v.writeFileSync("/d/aa", "");
    expect(v.readdirSync("/d")).toEqual([...want, "Z", "aa"].sort());
    expect(v.readdirSync("/d", { withFileTypes: true }).map((e) => e.name)).toEqual([...want, "Z", "aa"].sort());
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// (c) the Nightmare overlay pattern: game-mode.mjs ensureModeOverlay's fs calls, re-created by hand
// ---------------------------------------------------------------------------------------------------------------------
// These are the fs-touching helpers of game-mode.mjs (walkFiles / addToTree / mirror / rewrite / mergeMagicNumbers),
// parameterized over `fsx` and `pth`, and the call sequence of ensureModeOverlay minus the Lua run and the hashing.
function overlayRecipe(fsx, pth, { dataDir, modDir, root, mod, appends, magicNumbers }) {
  const dataRel = (p) => p.replace(/^data\//, "");
  const walkFiles = (dir, rel = "") => {
    const out = [];
    for (const e of fsx.readdirSync(pth.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...walkFiles(dir, r));
      else { const st = fsx.statSync(pth.join(dir, r)); out.push([r, st.size, Math.floor(st.mtimeMs)]); }
    }
    return out;
  };
  const addToTree = (tree, rel, leaf) => {
    const parts = rel.split("/");
    let t = tree;
    for (const p of parts.slice(0, -1)) { if (typeof t[p] !== "object") t[p] = {}; t = t[p]; }
    t[parts.at(-1)] = leaf;
  };
  const mirror = (baseDir, outDir, tree) => {
    fsx.mkdirSync(outDir, { recursive: true });
    let base = [];
    try { base = baseDir ? fsx.readdirSync(baseDir) : []; } catch { /* the mod adds a directory the base lacks */ }
    for (const name of new Set([...base, ...Object.keys(tree ?? {})])) {
      const m = tree?.[name];
      const baseP = baseDir ? pth.join(baseDir, name) : null;
      if (m && typeof m === "object") mirror(baseP && fsx.existsSync(baseP) ? baseP : null, pth.join(outDir, name), m);
      else if (typeof m === "string") fsx.symlinkSync(m, pth.join(outDir, name));
      else if (baseP && fsx.existsSync(baseP)) fsx.symlinkSync(baseP, pth.join(outDir, name));
    }
  };
  const rewrite = (outDir, rel, fn) => {
    const file = pth.join(outDir, rel);
    const parent = fsx.realpathSync(pth.dirname(file));
    if (!parent.startsWith(fsx.realpathSync(outDir) + pth.sep) && parent !== fsx.realpathSync(outDir)) throw new Error(`overlay: ${rel} would be written outside the overlay`);
    const text = fn(fsx.readFileSync(file, "utf-8"));
    try { fsx.rmSync(file); } catch { /* not there */ }
    fsx.writeFileSync(file, text);
  };
  const mergeMagicNumbers = (baseText, addText) => {
    let out = baseText;
    for (const m of addText.matchAll(/([A-Z0-9_]+)\s*=\s*"([^"]*)"/g)) {
      const re = new RegExp(`(\\b${m[1]}\\s*=\\s*")[^"]*(")`);
      out = re.test(out) ? out.replace(re, `$1${m[2]}$2`) : out.replace(/<MagicNumbers\b/, `<MagicNumbers ${m[1]}="${m[2]}"`);
    }
    return out;
  };

  const files = walkFiles(modDir);
  const targets = appends.map((a) => dataRel(a.target));
  const dir = pth.join(root, `${mod}-sig123456`);
  const tmp = `${dir}.tmp.4242.abc`;
  fsx.mkdirSync(root, { recursive: true });
  // an older overlay of this mod (stale) and a foreign entry that must survive the cleanup
  fsx.mkdirSync(pth.join(root, `${mod}-oldsig00000`, "scripts"), { recursive: true });
  fsx.symlinkSync(pth.join(dataDir, "scripts/a.lua"), pth.join(root, `${mod}-oldsig00000`, "scripts/a.lua"));
  fsx.symlinkSync(dataDir, pth.join(root, `${mod}-oldsig00000`, "whole"));
  fsx.mkdirSync(pth.join(root, "other-keep"), { recursive: true });

  const tree = {};
  for (const [rel] of files) if (rel.startsWith("data/")) addToTree(tree, dataRel(rel), pth.join(modDir, rel));
  for (const t of targets) if (typeof tree[t.split("/")[0]] !== "string") addToTree(tree, t, tree[t] ?? true);
  const sub = (rel) => rel.split("/").reduce((t, p) => (t && typeof t === "object" ? t[p] : undefined), tree);
  for (const t of targets) { const v = sub(t); if (v === undefined) addToTree(tree, t, true); }
  addToTree(tree, "magic_numbers.xml", sub("magic_numbers.xml") ?? true);
  mirror(dataDir, tmp, tree);
  fsx.mkdirSync(pth.join(tmp, "mods"), { recursive: true });
  fsx.symlinkSync(modDir, pth.join(tmp, "mods", mod));
  for (const a of appends) {
    const src = fsx.readFileSync(pth.join(modDir, ...a.source.replace(/^mods\/[^/]+\//, "").split("/")), "utf-8");
    rewrite(tmp, dataRel(a.target), (text) => `${text}\n${src}\n`);
  }
  for (const m of magicNumbers) {
    const src = fsx.readFileSync(pth.join(modDir, ...m.replace(/^mods\/[^/]+\//, "").split("/")), "utf-8");
    rewrite(tmp, "magic_numbers.xml", (text) => mergeMagicNumbers(text, src));
  }
  fsx.writeFileSync(pth.join(tmp, "mode.json"), JSON.stringify({ mod, targets }, null, 1));
  fsx.renameSync(tmp, dir);
  for (const d of fsx.readdirSync(root)) if (d.startsWith(`${mod}-`) && d !== pth.basename(dir) && !d.includes(".tmp.")) fsx.rmSync(pth.join(root, d), { recursive: true, force: true });
  return dir;
}

describe("the Nightmare-overlay pattern (ensureModeOverlay's fs call sequence)", () => {
  const files = new Map([
    ["/install/data/materials.xml", enc("<Materials/>")],
    ["/install/data/magic_numbers.xml", enc('<MagicNumbers FOO="1" BAR="2" />')],
    ["/install/data/scripts/a.lua", enc("-- a base\n")],
    ["/install/data/scripts/biome_map.lua", enc("-- biome map\n")],
    ["/install/data/scripts/init/x.lua", enc("-- x base\n")],
    ["/install/data/biome/_biomes_all.xml", enc("<Biomes/>")],
    ["/install/data/biome/sub/deep.xml", enc("<Deep base/>")],
    ["/install/data/entities/e.xml", enc("<E/>")],
    ["/install/data/entities/animals/boss.xml", enc("<Boss/>")],
    ["/install/mods/nightmare/mod.xml", enc('<Mod is_game_mode="1"/>')],
    ["/install/mods/nightmare/init.lua", enc("-- init\n")],
    ["/install/mods/nightmare/files/x_append.lua", enc("-- appended to x\n")],
    ["/install/mods/nightmare/files/a_append.lua", enc("-- appended to a\n")],
    ["/install/mods/nightmare/files/magic.xml", enc('<MagicNumbers BAR="9" BAZ="7" />')],
    ["/install/mods/nightmare/data/scripts/a.lua", enc("-- a from the mod\n")],
    ["/install/mods/nightmare/data/biome/sub/deep.xml", enc("<Deep mod/>")],
    ["/install/mods/nightmare/data/biome/new_biome.xml", enc("<New/>")],
    ["/install/mods/nightmare/data/scripts/newdir/n.lua", enc("-- n\n")],
  ]);
  const opts = (dataDir, modDir, root) => ({
    dataDir, modDir, root, mod: "nightmare",
    appends: [
      { target: "data/scripts/init/x.lua", source: "mods/nightmare/files/x_append.lua" }, // an untouched base file gets text appended
      { target: "data/scripts/a.lua", source: "mods/nightmare/files/a_append.lua" }, // a file the mod overrides AND appends to
    ],
    magicNumbers: ["mods/nightmare/files/magic.xml"],
  });
  const text = (s) => Buffer.from(s).toString("utf8");

  let T2;
  let dirV;
  let v;
  let vside;
  beforeAll(() => {
    T2 = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vfs-overlay-")));
    materialize(T2, files);
    v = createVfs(files);
    vside = { name: "vfs", fs: v, P: (rel) => `/${rel}`, norm: (s) => s };
    dirV = overlayRecipe(v, path.posix, opts("/install/data", "/install/mods/nightmare", "/cache/modfs"));
  });
  afterAll(() => fs.rmSync(T2, { recursive: true, force: true }));

  test("the same sequence on node:fs and on the VFS builds the same overlay (every link target, every byte)", () => {
    const dirR = overlayRecipe(fs, path, opts(`${T2}/install/data`, `${T2}/install/mods/nightmare`, `${T2}/cache/modfs`));
    expect(dirR).toBe(`${T2}/cache/modfs/nightmare-sig123456`);
    expect(dirV).toBe("/cache/modfs/nightmare-sig123456");
    const a = snapshot(realSide(T2), `${T2}/cache`);
    const b = snapshot(vside, "/cache");
    expect(b).toEqual(a);
    // the stale overlay is gone, the foreign dir stayed, the temp dir was renamed away
    expect(v.readdirSync("/cache/modfs")).toEqual(["nightmare-sig123456", "other-keep"]);
    // the cleanup of a tree full of links into the base never touched the base
    expect(v.existsSync("/install/data/scripts/a.lua")).toBe(true);
    expect(v.readFileSync("/install/data/entities/e.xml", "utf8")).toBe("<E/>");
  });

  test("reads through the overlay: untouched entries return the BASE bytes, shadowed ones the new bytes", () => {
    const o = dirV;
    // untouched: symlinks straight into the base (same stored array: zero copy through the link)
    expect(text(v.readFileSync(`${o}/materials.xml`))).toBe("<Materials/>");
    expect(v.readFileSync(`${o}/materials.xml`).buffer).toBe(files.get("/install/data/materials.xml").buffer);
    expect(v.readFileSync(`${o}/scripts/biome_map.lua`, "utf8")).toBe("-- biome map\n");
    expect(v.lstatSync(`${o}/materials.xml`).isSymbolicLink()).toBe(true);
    expect(v.realpathSync(`${o}/materials.xml`)).toBe("/install/data/materials.xml");
    expect(v.realpathSync(`${o}/entities`)).toBe("/install/data/entities"); // a whole untouched directory is one symlink
    expect(v.lstatSync(`${o}/entities`).isSymbolicLink()).toBe(true);
    expect(v.readFileSync(`${o}/entities/animals/boss.xml`, "utf8")).toBe("<Boss/>");
    expect(v.readFileSync(`${o}/biome/_biomes_all.xml`, "utf8")).toBe("<Biomes/>");
    // the mod's own files, symlinked over / next to the base's
    expect(v.readFileSync(`${o}/biome/sub/deep.xml`, "utf8")).toBe("<Deep mod/>");
    expect(v.realpathSync(`${o}/biome/sub/deep.xml`)).toBe("/install/mods/nightmare/data/biome/sub/deep.xml");
    expect(v.readFileSync(`${o}/biome/new_biome.xml`, "utf8")).toBe("<New/>");
    expect(v.readFileSync(`${o}/scripts/newdir/n.lua`, "utf8")).toBe("-- n\n");
    // rewritten files are REAL files holding the original text + the appended text; the base is untouched
    expect(v.lstatSync(`${o}/scripts/init/x.lua`).isFile()).toBe(true);
    expect(v.readFileSync(`${o}/scripts/init/x.lua`, "utf8")).toBe("-- x base\n\n-- appended to x\n\n");
    expect(v.readFileSync("/install/data/scripts/init/x.lua", "utf8")).toBe("-- x base\n");
    // (a file the mod overrides AND appends to: whichever text the recipe starts from, it is a real file ending with the append)
    expect(v.lstatSync(`${o}/scripts/a.lua`).isFile()).toBe(true);
    expect(v.readFileSync(`${o}/scripts/a.lua`, "utf8")).toMatch(/^-- a (base|from the mod)\n\n-- appended to a\n\n$/);
    expect(v.readFileSync("/install/mods/nightmare/data/scripts/a.lua", "utf8")).toBe("-- a from the mod\n");
    expect(v.readFileSync("/install/data/scripts/a.lua", "utf8")).toBe("-- a base\n");
    expect(v.readFileSync(`${o}/magic_numbers.xml`, "utf8")).toBe('<MagicNumbers BAZ="7" FOO="1" BAR="9" />');
    expect(v.readFileSync("/install/data/magic_numbers.xml", "utf8")).toBe('<MagicNumbers FOO="1" BAR="2" />');
    // the mods/<mod> link and mode.json
    expect(v.readFileSync(`${o}/mods/nightmare/mod.xml`, "utf8")).toBe('<Mod is_game_mode="1"/>');
    expect(v.realpathSync(`${o}/mods/nightmare`)).toBe("/install/mods/nightmare");
    expect(JSON.parse(v.readFileSync(`${o}/mode.json`, "utf8")).mod).toBe("nightmare");
  });

  test("readdir of the overlay: every game-data entry (links) + the real directories + mods + mode.json", () => {
    const o = dirV;
    expect(v.readdirSync(o)).toEqual(["biome", "entities", "magic_numbers.xml", "materials.xml", "mode.json", "mods", "scripts"]);
    expect(v.readdirSync(`${o}/biome`)).toEqual(["_biomes_all.xml", "new_biome.xml", "sub"]);
    expect(v.readdirSync(`${o}/biome/sub`)).toEqual(["deep.xml"]);
    expect(v.readdirSync(`${o}/scripts`)).toEqual(["a.lua", "biome_map.lua", "init", "newdir"]);
    expect(v.readdirSync(`${o}/entities`)).toEqual(["animals", "e.xml"]); // through the link: the base dir's own listing
    expect(v.readdirSync(`${o}/scripts`, { withFileTypes: true }).map((e) => `${e.name}:${e.isSymbolicLink() ? "L" : e.isDirectory() ? "D" : "F"}`)).toEqual(["a.lua:F", "biome_map.lua:L", "init:D", "newdir:D"]);
  });

  test("writing into the overlay never reaches the base, even through a link into it", () => {
    const o = dirV;
    const before = hex(files.get("/install/data/scripts/biome_map.lua"));
    // the rewrite() guard: a file whose parent is a symlinked directory is refused (it would write into the game data)
    expect(v.realpathSync(`${o}/entities`).startsWith("/install/data/")).toBe(true);
    // the recipe's own pattern: rmSync the would-be link, then write a real file over its name
    v.rmSync(`${o}/scripts/biome_map.lua`);
    v.writeFileSync(`${o}/scripts/biome_map.lua`, "shadow");
    expect(v.readFileSync(`${o}/scripts/biome_map.lua`, "utf8")).toBe("shadow");
    expect(hex(files.get("/install/data/scripts/biome_map.lua"))).toBe(before);
    expect(v.readFileSync("/install/data/scripts/biome_map.lua", "utf8")).toBe("-- biome map\n");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// the posix helper (the `node:path` stand-in) against node:path.posix
// ---------------------------------------------------------------------------------------------------------------------
describe("posix path helper", () => {
  const P = path.posix;
  const relativeWithCwd = (a, b) => P.relative(P.resolve("/work/dir", a), P.resolve("/work/dir", b));
  const inputs = ["", ".", "..", "/", "//", "a", "a/", "a/b", "a//b", "a/./b", "a/../b", "../a", "../../a/b", "/a/b/../../..", "/a/b/", "a/b/..", "a/b/../", "./a", "./", "a/.b", ".hidden", ".hidden.txt", "a.b.c", "/x/y.z/", "...", "a/...", "/a//b//", "a/b/c/../../..", "/.", "/..", "/a/./", "foo/bar.txt", "foo.bar/"];
  test("normalize / dirname / basename / extname / isAbsolute", () => {
    for (const i of inputs) {
      expect(posix.normalize(i), `normalize ${JSON.stringify(i)}`).toBe(P.normalize(i));
      expect(posix.dirname(i), `dirname ${JSON.stringify(i)}`).toBe(P.dirname(i));
      expect(posix.basename(i), `basename ${JSON.stringify(i)}`).toBe(P.basename(i));
      expect(posix.extname(i), `extname ${JSON.stringify(i)}`).toBe(P.extname(i));
      expect(posix.isAbsolute(i)).toBe(P.isAbsolute(i));
      for (const ext of [".txt", "txt", "a", i]) expect(posix.basename(i, ext), `basename ${JSON.stringify(i)} ${JSON.stringify(ext)}`).toBe(P.basename(i, ext));
    }
  });
  test("join / resolve / relative", () => {
    const saved = posix.cwd;
    posix.cwd = () => "/work/dir";
    try {
      for (const a of inputs) {
        expect(posix.join(a), `join ${JSON.stringify(a)}`).toBe(P.join(a));
        for (const b of ["", "x", "x/y", "../x", "/abs", "./y/", ".."]) {
          expect(posix.join(a, b), `join ${JSON.stringify([a, b])}`).toBe(P.join(a, b));
          expect(posix.resolve("/base", a, b), `resolve ${JSON.stringify(["/base", a, b])}`).toBe(path.posix.resolve("/base", a, b));
          expect(posix.relative(a, b), `relative ${JSON.stringify([a, b])}`).toBe(relativeWithCwd(a, b));
        }
        expect(posix.resolve(a), `resolve ${JSON.stringify(a)}`).toBe(P.resolve("/work/dir", a));
      }
      expect(posix.join()).toBe(".");
      expect(posix.sep).toBe("/");
    } finally {
      posix.cwd = saved;
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// (d) the shipped game-data pack mounted at /install
// ---------------------------------------------------------------------------------------------------------------------
describe.skipIf(!fs.existsSync(PACK))("the shipped data pack", () => {
  let parsed;
  let base;
  let v;
  beforeAll(() => {
    parsed = readPackFile(PACK);
    base = fromPackFiles(parsed.files, "/install");
    v = createVfs(base);
  });

  test("fromPackFiles mounts every file at /install/<pack path> without copying a payload", () => {
    expect(base.size).toBe(parsed.files.size);
    for (const [k, bytes] of parsed.files) expect(base.get(`/install/${k}`)).toBe(bytes);
    const other = fromPackFiles(new Map([["data/x.xml", enc("x")]]), "/mnt/game/");
    expect([...other.keys()]).toEqual(["/mnt/game/data/x.xml"]);
    expect([...fromPackFiles(new Map([["data/x.xml", enc("x")]]), "/").keys()]).toEqual(["/data/x.xml"]);
  });

  test("real reads: materials.xml, the install layout, sizes, the Nightmare mod", () => {
    const materials = v.readFileSync("/install/data/materials.xml", "utf8");
    expect(materials.startsWith("<Materials>")).toBe(true);
    expect(v.readdirSync("/install")).toEqual(["data", "mods", "noita-tools"]);
    const tops = new Set();
    for (const k of parsed.files.keys()) if (k.startsWith("data/")) tops.add(k.split("/")[1]);
    expect(v.readdirSync("/install/data")).toEqual([...tops].sort());
    expect(v.readdirSync("/install/data", { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)).toEqual(
      [...tops].filter((t) => ![...parsed.files.keys()].includes(`data/${t}`)).sort(),
    );
    // every file: exists, is a file, stat size = the pack entry length, a read returns those very bytes (zero copy)
    let n = 0;
    for (const [k, bytes] of parsed.files) {
      const p = `/install/${k}`;
      const st = v.statSync(p);
      if (!st.isFile() || st.size !== bytes.length || !v.existsSync(p)) throw new Error(`mismatch at ${p}`);
      if (n++ % 97 === 0) {
        const b = v.readFileSync(p);
        if (b.buffer !== bytes.buffer || b.byteOffset !== bytes.byteOffset || b.length !== bytes.length) throw new Error(`not a zero-copy view: ${p}`);
      }
    }
    expect(n).toBe(parsed.files.size);
    expect(v.existsSync("/install/mods/nightmare/mod.xml")).toBe(true);
    expect(v.existsSync("/install/mods/nightmare/init.lua")).toBe(true);
    expect(v.existsSync("/install/noita-tools/coalmine_overlay.bin")).toBe(true);
    expect(v.existsSync("/install/data/translations/common.csv")).toBe(true);
    expect(v.statSync("/install/data/biome").isDirectory()).toBe(true);
    expect(v.existsSync("/install/data/nope.xml")).toBe(false);
    expect(Buffer.from(v.readFileSync("/install/data/magic_numbers.xml")).equals(Buffer.from(parsed.files.get("data/magic_numbers.xml")))).toBe(true);
  });

  test("the whole Nightmare overlay over the real pack, and 20,000 small reads (timings are printed, not asserted)", () => {
    const fx = createVfs(base);
    let t = performance.now();
    const names = fx.readdirSync("/install/data");
    expect(names.length).toBeGreaterThan(10);
    console.log(`vfs: readdir /install/data ${(performance.now() - t).toFixed(1)} ms (includes the one-time directory index of ${base.size} files)`);

    // a real overlay: mirror the whole data dir with symlinks (one per top-level entry) + a shadowed file + the mod link
    t = performance.now();
    fx.mkdirSync("/ov", { recursive: true });
    for (const name of names) fx.symlinkSync(`/install/data/${name}`, `/ov/${name}`);
    fx.mkdirSync("/ov/mods", { recursive: true });
    fx.symlinkSync("/install/mods/nightmare", "/ov/mods/nightmare");
    expect(fx.readFileSync("/ov/materials.xml", "utf8")).toBe(fx.readFileSync("/install/data/materials.xml", "utf8"));
    expect(fx.readFileSync("/ov/mods/nightmare/mod.xml").length).toBe(fx.statSync("/install/mods/nightmare/mod.xml").size);
    console.log(`vfs: built a ${names.length}-link overlay ${(performance.now() - t).toFixed(1)} ms`);

    const keys = [...base.keys()];
    const rel = keys.filter((k) => k.startsWith("/install/data/")).map((k) => `/ov/${k.slice("/install/data/".length)}`);
    for (const set of [{ label: "direct", paths: keys }, { label: "through the overlay's symlinks", paths: rel }]) {
      t = performance.now();
      let bytes = 0;
      for (let i = 0; i < 20000; i++) bytes += fx.readFileSync(set.paths[(i * 7919) % set.paths.length]).length;
      console.log(`vfs: 20,000 readFileSync, ${set.label}: ${(performance.now() - t).toFixed(1)} ms (${(bytes / 1e6).toFixed(1)} MB viewed, none copied)`);
      expect(bytes).toBeGreaterThan(0);
    }
    t = performance.now();
    let misses = 0;
    for (let i = 0; i < 20000; i++) if (!fx.existsSync(`/ov/biome/nope-${i}.xml`)) misses++;
    console.log(`vfs: 20,000 existsSync misses: ${(performance.now() - t).toFixed(1)} ms`);
    expect(misses).toBe(20000);
  });
});
