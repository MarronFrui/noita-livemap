// gzip -> bytes with the platform's DecompressionStream (every browser the site supports; Node 18+ too). Shared by the page and the worker.
export async function gunzip(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
