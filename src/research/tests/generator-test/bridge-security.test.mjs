// Who may talk to the telemetry bridge (bridge/security.js, wired in bridge/index.js).
//
// The bridge streams the player's seed and position, so it must (1) listen on the loopback interface only — never 0.0.0.0 — and
// (2) refuse a WebSocket handshake whose Origin is a foreign web page (any page can make a browser dial ws://127.0.0.1:8080).
// The policy is tested as a table, then through a real `ws` handshake, then against the real bridge process (its bound address,
// its answers to good and bad origins, the telemetry it relays, and a connection to the machine's own LAN address).
// The integration part needs the bridge's own dependencies (`cd bridge && npm install`) and skips without them.

import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_HOST,
  SITE_ORIGINS,
  isLoopbackHost,
  normalizeOrigin,
  parseAllowedOrigins,
  isOriginAllowed,
  makeVerifyClient,
} from "../../../../bridge/security.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const SITE = SITE_ORIGINS[0];

describe("origin policy (a table)", () => {
  test("loopback names: localhost, 127.x.x.x and ::1 — and nothing that merely contains them", () => {
    for (const h of ["localhost", "LOCALHOST", "127.0.0.1", "127.1.2.3", "::1", "[::1]"]) expect(isLoopbackHost(h), h).toBe(true);
    for (const h of ["0.0.0.0", "::", "192.168.1.20", "localhost.evil.example", "127.0.0.1.evil.example", "", undefined]) expect(isLoopbackHost(h), String(h)).toBe(false);
    expect(DEFAULT_HOST).toBe("127.0.0.1");
  });

  test("an origin is canonical scheme://host[:port]; only http(s) URLs are origins", () => {
    expect(normalizeOrigin("https://MarronFrui.github.io/noita-livemap/genmap.html?seed=1")).toBe("https://marronfrui.github.io");
    expect(normalizeOrigin("http://localhost:8082")).toBe("http://localhost:8082");
    expect(normalizeOrigin("https://example.org:443")).toBe("https://example.org");
    for (const bad of ["null", "file:///C:/x.html", "ws://localhost:8080", "", "not a url"]) expect(normalizeOrigin(bad), bad).toBeNull();
  });

  test("BRIDGE_ALLOWED_ORIGINS adds to the site's origin; entries that are not http(s) origins are reported, not trusted", () => {
    expect(parseAllowedOrigins(undefined)).toEqual({ origins: SITE_ORIGINS, invalid: [] });
    const { origins, invalid } = parseAllowedOrigins(" https://maps.example.org/app , http://192.168.1.7:8082,nonsense,https://marronfrui.github.io ");
    expect(origins).toEqual([...SITE_ORIGINS, "https://maps.example.org", "http://192.168.1.7:8082"]);
    expect(invalid).toEqual(["nonsense"]);
  });

  test("accepted: any localhost page (every dev-server port, http or https) and the project's own site", () => {
    const ok = ["http://localhost:8082", "http://localhost", "https://localhost:4173", "http://127.0.0.1:5173", "http://[::1]:8082", SITE];
    for (const o of ok) expect(isOriginAllowed(o, SITE_ORIGINS), o).toBe(true);
    expect(isOriginAllowed("https://maps.example.org", parseAllowedOrigins("https://maps.example.org").origins)).toBe(true);
  });

  test("refused: foreign pages, look-alike hosts, other schemes, a LAN address, the opaque null origin", () => {
    const bad = [
      "https://evil.example",
      "http://localhost.evil.example", // starts like localhost
      "http://127.0.0.1.evil.example",
      "http://127.0.0.1@evil.example", // userinfo trick: the host is evil.example
      "https://marronfrui.github.io.evil.example",
      "http://marronfrui.github.io", // the site, but not over https
      "https://marronfrui.github.io:8443", // the site's host on another port is another origin
      "http://192.168.1.20:8082", // a LAN address is not loopback
      "null", // a sandboxed iframe / file:// page
      "file://",
      "chrome-extension://abcdef",
    ];
    for (const o of bad) expect(isOriginAllowed(o, SITE_ORIGINS), o).toBe(false);
  });

  test("no Origin header = not a browser (a script / wscat): accepted — the socket is loopback-only", () => {
    expect(isOriginAllowed(undefined, SITE_ORIGINS)).toBe(true);
    expect(isOriginAllowed("", SITE_ORIGINS)).toBe(true);
  });

  test("verifyClient: accept → done(true); refuse → done(false, 403) and the rejected origin is reported", () => {
    const rejected = [];
    const verify = makeVerifyClient(SITE_ORIGINS, (o) => rejected.push(o));
    const calls = [];
    verify({ origin: SITE }, (...a) => calls.push(a));
    verify({ origin: "https://evil.example" }, (...a) => calls.push(a));
    verify({}, (...a) => calls.push(a)); // no Origin header
    expect(calls).toEqual([[true], [false, 403, "Forbidden origin"], [true]]);
    expect(rejected).toEqual(["https://evil.example"]);
  });
});

// ---- through real sockets (needs bridge/node_modules) ----------------------------------------------------------------------
const bridgeRequire = createRequire(path.join(ROOT, "bridge", "package.json"));
let WebSocket = null;
let WebSocketServer = null;
try {
  ({ WebSocket, WebSocketServer } = bridgeRequire("ws"));
  bridgeRequire("chokidar"); // the bridge process needs it too
} catch {
  WebSocket = null;
}

// open a handshake with the given Origin (undefined = none) and report what the server did
const attempt = (url, origin) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, origin === undefined ? {} : { origin });
    const timer = setTimeout(() => { ws.terminate(); resolve({ outcome: "timeout" }); }, 5000);
    ws.on("open", () => { clearTimeout(timer); ws.close(); resolve({ outcome: "open" }); });
    ws.on("unexpected-response", (_req, res) => { clearTimeout(timer); res.resume(); resolve({ outcome: "refused", status: res.statusCode }); });
    ws.on("error", (e) => { clearTimeout(timer); resolve({ outcome: "error", code: e.code }); });
  });

const matrix = [
  ["the project's site", SITE, "open"],
  ["a localhost page", "http://localhost:8082", "open"],
  ["no Origin header", undefined, "open"],
  ["a foreign page", "https://evil.example", "refused"],
  ["the opaque null origin", "null", "refused"],
  ["a look-alike host", "http://localhost.evil.example", "refused"],
];

describe.skipIf(!WebSocket)("a real ws handshake on the loopback address", () => {
  test("the server is bound to 127.0.0.1 and applies the origin policy", async () => {
    const rejected = [];
    const wss = new WebSocketServer({ port: 0, host: DEFAULT_HOST, verifyClient: makeVerifyClient(SITE_ORIGINS, (o) => rejected.push(o)) });
    await new Promise((resolve) => wss.on("listening", resolve));
    try {
      const { address, port } = wss.address();
      expect(address).toBe("127.0.0.1");
      for (const [what, origin, outcome] of matrix) {
        const got = await attempt(`ws://127.0.0.1:${port}`, origin);
        expect(got.outcome, what).toBe(outcome);
        if (outcome === "refused") expect(got.status, what).toBe(403);
      }
      expect(rejected).toEqual(["https://evil.example", "null", "http://localhost.evil.example"]);
    } finally {
      wss.close();
    }
  });
});

describe.skipIf(!WebSocket)("the bridge process (bridge/index.js)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-security-"));
  const telemetryFile = path.join(dir, "noita-live-map-telemetry.json");
  const payload = { seed: 78633191, x: -2869, y: -7892, biome: "coalmine", ts: 1700000000 };
  let child = null;
  let log = "";
  let port = 0;

  beforeAll(async () => {
    fs.writeFileSync(telemetryFile, JSON.stringify(payload));
    // a free port: let the OS pick one, then release it for the bridge
    port = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.on("error", reject);
      probe.listen(0, "127.0.0.1", () => { const { port: p } = probe.address(); probe.close(() => resolve(p)); });
    });
    const env = { ...process.env, BRIDGE_PORT: String(port), TELEMETRY_PATH: telemetryFile };
    delete env.BRIDGE_HOST; // the default must be what is tested, whatever the developer's shell exports
    delete env.BRIDGE_ALLOWED_ORIGINS;
    child = spawn(process.execPath, [path.join(ROOT, "bridge", "index.js")], { cwd: path.join(ROOT, "bridge"), env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (d) => { log += d; });
    child.stderr.on("data", (d) => { log += d; });
    const deadline = Date.now() + 15000;
    while (!/Listening on /.test(log)) {
      if (child.exitCode !== null) throw new Error(`the bridge exited early:\n${log}`);
      if (Date.now() > deadline) throw new Error(`the bridge did not start:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });

  afterAll(() => {
    child?.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("it reports the address it really bound: loopback, never the wildcard", () => {
    expect(log).toContain(`Listening on 127.0.0.1:${port}`);
    expect(log).not.toMatch(/0\.0\.0\.0|WARNING/);
  });

  test("it answers each Origin as the policy says", async () => {
    for (const [what, origin, outcome] of matrix) {
      const got = await attempt(`ws://127.0.0.1:${port}`, origin);
      expect(got.outcome, what).toBe(outcome);
      if (outcome === "refused") expect(got.status, what).toBe(403);
    }
    expect(log).toContain('Refused a connection from origin "https://evil.example"');
  });

  test("an accepted page receives the telemetry file's content", async () => {
    const received = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: SITE });
      const timer = setTimeout(() => { ws.terminate(); reject(new Error("no telemetry within 5 s")); }, 5000);
      ws.on("message", (data) => { clearTimeout(timer); ws.close(); resolve(JSON.parse(String(data))); });
      ws.on("error", reject);
    });
    expect(received).toEqual(payload);
  });

  test("the machine's own LAN address is refused (when it has one) — only the loopback interface listens", async () => {
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
    if (!lan) return; // a machine with no network: nothing to dial; the bound-address test above already pins it
    const code = await new Promise((resolve) => {
      const sock = net.connect({ host: lan.address, port });
      sock.once("connect", () => { sock.destroy(); resolve("CONNECTED"); });
      sock.once("error", (e) => resolve(e.code));
      setTimeout(() => { sock.destroy(); resolve("TIMEOUT"); }, 3000);
    });
    expect(code).toBe("ECONNREFUSED");
  });
});

describe("the wiring stays hardened", () => {
  test("bridge/index.js never names the wildcard address and always sets host + verifyClient", () => {
    const src = fs.readFileSync(path.join(ROOT, "bridge", "index.js"), "utf8");
    expect(src).not.toMatch(/0\.0\.0\.0|["']::["']/);
    expect(src).toMatch(/host:\s*BRIDGE_HOST/);
    expect(src).toMatch(/verifyClient:\s*makeVerifyClient\(/);
  });

  test("the viewer dials the loopback address, not its own host name (on the Pages site that is github.io)", () => {
    const html = fs.readFileSync(path.join(ROOT, "public", "genmap.html"), "utf8");
    expect(html).toMatch(/url:\s*"ws:\/\/127\.0\.0\.1:8080"/);
    expect(html).not.toMatch(/ws:\/\/\$\{location\.hostname/);
  });
});
