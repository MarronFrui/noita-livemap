// The Node-module shims of the browser bundle (src/generator/browser/shims): each is checked against the real Node module it stands in for.
import nodeCrypto from "node:crypto";
import { describe, expect, test } from "vitest";
import { createHash } from "../../../generator/browser/shims/crypto.mjs";
import fsShim, { setFsImpl } from "../../../generator/browser/shims/fs.mjs";
import { fileURLToPath, pathToFileURL } from "../../../generator/browser/shims/url.mjs";
import nodeUrl from "node:url";
import os from "../../../generator/browser/shims/os.mjs";
import empty from "../../../generator/browser/shims/empty.mjs";
import { PNG } from "../../../generator/browser/shims/pngjs.mjs";

describe("crypto shim = node:crypto", () => {
  const inputs = ["", "a", "abc", "The quick brown fox jumps over the lazy dog", "é€𝄞 unicode", "x".repeat(55), "x".repeat(56), "x".repeat(63), "x".repeat(64), "x".repeat(65), "y".repeat(1000)];
  for (const algo of ["sha1", "sha256"]) {
    test(`${algo}: strings of every padding boundary, and chunked updates`, () => {
      for (const s of inputs) expect(createHash(algo).update(s).digest("hex"), JSON.stringify(s).slice(0, 20)).toBe(nodeCrypto.createHash(algo).update(s).digest("hex"));
      expect(createHash(algo).update("ab").update("c").digest("hex")).toBe(nodeCrypto.createHash(algo).update("abc").digest("hex"));
    });
    test(`${algo}: random bytes (Uint8Array and Buffer), 0..300 long`, () => {
      for (let n = 0; n <= 300; n += 7) {
        const b = nodeCrypto.randomBytes(n);
        expect(createHash(algo).update(new Uint8Array(b)).digest("hex")).toBe(nodeCrypto.createHash(algo).update(b).digest("hex"));
        expect(createHash(algo).update(b).digest("hex")).toBe(nodeCrypto.createHash(algo).update(b).digest("hex"));
      }
    });
  }
  test("the overlay-signature call shape used by game-mode.mjs works", () => {
    const sig = JSON.stringify([1, [["a", 1], ["b", 2]]]);
    expect(createHash("sha1").update(sig).digest("hex").slice(0, 12)).toBe(nodeCrypto.createHash("sha1").update(sig).digest("hex").slice(0, 12));
  });
  test("an unsupported algorithm or encoding fails loudly", () => {
    expect(() => createHash("md4")).toThrow(/unsupported/);
    expect(() => createHash("sha1").update("x").digest("base64")).toThrow(/hex/);
  });
});

describe("fs shim", () => {
  test("it throws a clear error until a filesystem is installed, then delegates (incl. realpathSync.native)", () => {
    expect(() => fsShim.readFileSync("/x")).toThrow(/no filesystem installed/);
    const calls = [];
    setFsImpl({ readFileSync: (...a) => (calls.push(["read", a]), "data"), realpathSync: (...a) => (calls.push(["real", a]), "/r") });
    expect(fsShim.readFileSync("/x", "utf8")).toBe("data");
    expect(fsShim.realpathSync.native("/y")).toBe("/r");
    expect(calls).toEqual([["read", ["/x", "utf8"]], ["real", ["/y"]]]);
    setFsImpl(null);
  });
});

describe("url / os / empty / pngjs shims", () => {
  test("fileURLToPath / pathToFileURL agree with node:url on POSIX paths", () => {
    for (const p of ["/a/b/c.mjs", "/home/user/with space/x.png", "/é/ü.txt"]) {
      expect(fileURLToPath(pathToFileURL(p))).toBe(p);
      expect(fileURLToPath(nodeUrl.pathToFileURL(p).href)).toBe(p);
    }
    expect(fileURLToPath("https://example.org/noita-livemap/generator-worker.js")).toBe("/noita-livemap/generator-worker.js");
  });
  test("os gives the values path discovery asks for", () => {
    expect(os.homedir()).toBe("/home/user");
    expect(os.platform()).toBe("browser");
  });
  test("modules the browser never calls fail loudly when called; PNG encoding is unavailable", () => {
    expect(() => empty.readSync()).toThrow(/not available/);
    expect(() => new PNG()).toThrow(/not available/);
    expect(() => PNG.sync.write({})).toThrow(/not available/);
  });
});
