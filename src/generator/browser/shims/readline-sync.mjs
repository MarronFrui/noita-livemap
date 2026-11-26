// `readline-sync` in the browser bundle. fengari's debug library loads it when `process` exists (our polyfill defines one) and calls
// setDefaultOptions at import time; reading a line from a terminal is meaningless in a worker, so that part throws.
export const setDefaultOptions = () => {};
export const prompt = () => { throw new Error("readline-sync is not available in the browser build"); };
export default { setDefaultOptions, prompt };
