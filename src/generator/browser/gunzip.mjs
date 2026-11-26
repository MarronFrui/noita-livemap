// gzip -> bytes with the platform's DecompressionStream (every browser the site supports; Node 18+ too). Shared by the page and the worker.
// Bytes that are not gzip are returned as they are: a static host (or a proxy) that applies `Content-Encoding: gzip` to the pack makes the
// browser hand us the already-decoded bytes, and decoding twice would fail.
export async function gunzip(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!(u8[0] === 0x1f && u8[1] === 0x8b)) return u8;
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
