// a fake spawn worker for src/research/tests/generator-test/spawn-service.test.mjs: seed 13 = crash, seed 7 = error, else a report after 2 progress ticks
import { parentPort } from "node:worker_threads";
parentPort.on("message", ({ id, job }) => {
  if (job.seed === 13) process.exit(3);
  if (job.seed === 7) return parentPort.postMessage({ id, type: "error", message: "boom\n  at x" });
  parentPort.postMessage({ id, type: "progress", stage: "lanes", frac: 0.1 });
  parentPort.postMessage({ id, type: "progress", stage: "report", frac: 0.9 });
  parentPort.postMessage({ id, type: "done", report: { seed: job.seed, count: job.flags.length, spawns: [] } });
});
