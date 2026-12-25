import * as fs from 'fs';

/**
 * The lines of a file, decoded one at a time. Split on the newline byte, so
 * no string ever holds more than one line (a UTF-8 sequence never contains
 * that byte).
 */
export function* readLines(file: string): Generator<string> {
  const fd = fs.openSync(file, 'r');
  const chunk = Buffer.alloc(1 << 20);
  let parts: Buffer[] = [];
  try {
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      let start = 0;
      for (;;) {
        const newline = chunk.indexOf(0x0a, start);
        if (newline === -1 || newline >= read) {
          // The chunk is reused for the next read: keep a copy of the rest
          if (start < read) parts.push(Buffer.from(chunk.subarray(start, read)));
          break;
        }
        parts.push(chunk.subarray(start, newline));
        const text = Buffer.concat(parts).toString('utf-8');
        parts = [];
        start = newline + 1;
        if (text.length > 0) yield text;
      }
    }
    const last = Buffer.concat(parts).toString('utf-8');
    if (last.length > 0) yield last;
  } finally {
    fs.closeSync(fd);
  }
}
