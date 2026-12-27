/**
 * Writing a report to the path a user named with `-o`, which need not be a
 * file: `/dev/stdout`, a named pipe or a process substitution (`>(jq .)`).
 */
import * as fs from 'node:fs';

/** How long to wait for the reader of a full pipe before trying again */
const PIPE_FULL_WAIT_MS = 5;
const never = new Int32Array(new SharedArrayBuffer(4));

/**
 * Write all of `text` to an open file.
 *
 * Node makes its own stdout pipe non-blocking, and `/dev/stdout` is that pipe:
 * once the reader is 64 KB behind, a write takes a part or fails with EAGAIN.
 * `writeFileSync` gives up there, so the report was cut off. Waiting for the
 * reader is what a write to a pipe does everywhere else.
 */
export function writeAll(fd: number, text: string): void {
  const bytes = Buffer.from(text, 'utf-8');
  for (let written = 0; written < bytes.length; ) {
    try {
      written += fs.writeSync(fd, bytes, written);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error;
      Atomics.wait(never, 0, 0, PIPE_FULL_WAIT_MS);
    }
  }
}

/** Open `path` to replace its contents, hand it over, and close it */
export function withOutput(path: string, use: (fd: number) => void): void {
  let fd: number;
  try {
    fd = fs.openSync(path, 'w');
  } catch (error) {
    // Linux does not open a socket by name, and a program that starts this one
    // often gives it a socket as stdout (Node's `spawn` does). It is open already
    const own = /^\/(?:dev\/fd|proc\/self\/fd)\/([12])$/.exec(path)?.[1] ?? { '/dev/stdout': 1, '/dev/stderr': 2 }[path];
    if ((error as NodeJS.ErrnoException).code !== 'ENXIO' || own === undefined) throw error;
    return use(Number(own));
  }
  try {
    use(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Replace the contents of `path`, in one text or in pieces */
export function writeOutput(path: string, contents: string | Iterable<string>): void {
  withOutput(path, (fd) => {
    for (const piece of typeof contents === 'string' ? [contents] : contents) writeAll(fd, piece);
  });
}
