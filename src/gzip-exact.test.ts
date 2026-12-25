import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { gzipExact } from './gzip-exact.js';

describe('gzipExact', () => {
  it('gives the text back, and holds no more memory than its bytes', () => {
    // A short text, one past zlib's 64 KB block, and one that ends on neither
    for (const text of ['', 'a', 'şeker '.repeat(400), randomBytes(50_000).toString('hex'), randomBytes(150_000).toString('hex')]) {
      const packed = gzipExact(text);
      expect(gunzipSync(packed).toString('utf8')).toBe(text);
      expect(packed.buffer.byteLength).toBe(packed.length);
    }
  });
});
