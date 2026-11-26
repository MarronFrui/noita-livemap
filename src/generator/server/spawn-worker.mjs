// The spawn-report worker thread: runs buildReportJob off the server's main thread (HTTP + tile responses stay live
// during a 10-20 s build). One persistent worker: its process-wide data caches (entity XMLs, Lua sources, scene
// PNGs: lib/data-cache.mjs) stay warm across jobs, so the second seed builds faster than the first.
// Protocol — in: { id, job: { seed, ng, pw, gameMode, flags: string[] } }
//            out: { id, type: "progress", stage, frac } | { id, type: "done", report } | { id, type: "error", message }
import { parentPort, workerData } from "node:worker_threads";
import { buildReportJob } from "./spawn-job.mjs";
import { loadPack, savePackIfGrown } from "../lib/data-cache.mjs";

// the game files a build reads come from the pack on disk when there is one (one read instead of ~1,100 9p opens)
const { packFile } = workerData;
if (packFile) loadPack(packFile);

parentPort.on("message", async ({ id, job }) => {
  try {
    const report = await buildReportJob({
      ...job,
      flags: new Set(job.flags),
      dataDir: workerData.dataDir,
      cacheDir: workerData.cacheDir,
      onProgress: (p) => parentPort.postMessage({ id, type: "progress", ...p }),
    });
    parentPort.postMessage({ id, type: "done", report });
    if (packFile) { try { savePackIfGrown(packFile); } catch { /* the pack is an accelerator only */ } }
  } catch (e) {
    parentPort.postMessage({ id, type: "error", message: String(e?.stack ?? e) });
  }
});
