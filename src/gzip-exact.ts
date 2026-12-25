import { gzipSync, type InputType } from 'node:zlib';

/**
 * `text` gzipped at the fastest level, in memory of exactly its size.
 *
 * `gzipSync` writes into 64 KB blocks and returns a view of the first one
 * when the output fits it, so 2 KB kept for later holds 64 KB. Something kept
 * for every page of a crawl has to own only its own bytes.
 */
export function gzipExact(text: InputType): Buffer {
  const packed = gzipSync(text, { level: 1 });
  if (packed.buffer.byteLength === packed.length) return packed;
  const exact = Buffer.allocUnsafeSlow(packed.length);
  packed.copy(exact);
  return exact;
}
