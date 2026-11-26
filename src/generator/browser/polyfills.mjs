// The Node globals the generator's code expects (`Buffer`, `process`, `setImmediate`), defined before any generator module runs.
// MUST be the first import of every browser entry: ES modules evaluate in import order, and `Buffer` / `process` are free
// globals in the generator, not imports. A no-op in Node (nothing is overwritten).
import { Buffer } from "buffer/"; // the npm `buffer` package (the trailing slash keeps bundlers from treating it as the Node builtin)

globalThis.Buffer ??= Buffer;

const proc = (globalThis.process ??= {});
proc.env ??= {};
proc.platform ??= "browser";
proc.pid ??= 1;
proc.argv ??= [];
proc.versions ??= {};
proc.cwd ??= () => "/";
proc.nextTick ??= (fn, ...args) => queueMicrotask(() => fn(...args));

// setImmediate: one macrotask per call (the generator yields between areas so the worker stays responsive to messages)
if (typeof globalThis.setImmediate !== "function") {
  const queue = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { const job = queue.shift(); if (job && !job.cancelled) job.fn(...job.args); };
  globalThis.setImmediate = (fn, ...args) => { const job = { fn, args, cancelled: false }; queue.push(job); channel.port2.postMessage(0); return job; };
  globalThis.clearImmediate = (job) => { if (job) job.cancelled = true; };
}
