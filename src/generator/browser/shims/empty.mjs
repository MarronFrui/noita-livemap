// Modules that a dependency requires but the browser build never calls (fengari's io / os libraries: tmp, child_process,
// readline-sync). A call fails loudly instead of silently doing nothing.
const unavailable = new Proxy(function () {}, {
  get: (_, k) => (k === "__esModule" || k === "then" ? undefined : unavailable),
  apply: () => { throw new Error("not available in the browser build"); },
  construct: () => { throw new Error("not available in the browser build"); },
});
export default unavailable;
