import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { build } from 'esbuild';
import { writeOutput } from './write-file.js';

let dir = '';
afterEach(() => {
  vi.restoreAllMocks();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = '';
});

describe('writeOutput', () => {
  it('replaces the file with every piece, in order', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-write-'));
    const file = path.join(dir, 'out.txt');
    fs.writeFileSync(file, 'an older and longer text');
    writeOutput(file, ['é', 'a', '\n']);
    expect(fs.readFileSync(file, 'utf-8')).toBe('éa\n');
    writeOutput(file, 'one');
    expect(fs.readFileSync(file, 'utf-8')).toBe('one');
  });

  it('names a folder that is not there', () => {
    expect(() => writeOutput('/nonexistent-folder/x', 'a')).toThrow(/ENOENT/);
  });

  // `-o /dev/stdout | jq`: a pipe takes 64 KB, then says EAGAIN until it is read
  it.skipIf(process.platform === 'win32')('waits for the reader of a full pipe', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-write-'));
    const size = 400_000;
    const script = path.join(dir, 'write.mjs');
    await build({
      stdin: {
        // Reading `process.stdout` first is what makes the pipe non-blocking
        contents: `import { writeOutput } from './write-file.ts';\nprocess.stdout.isTTY;\nwriteOutput('/dev/stdout', 'x'.repeat(${size}));`,
        resolveDir: __dirname,
        loader: 'ts',
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      outfile: script,
    });
    const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let got = 0;
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => (errors += chunk));
    const closed = new Promise((resolve) => child.on('close', resolve));
    await new Promise((resolve) => setTimeout(resolve, 300));
    child.stdout.on('data', (chunk: Buffer) => (got += chunk.length));
    const code = await closed;
    expect(errors).toBe('');
    expect(code).toBe(0);
    expect(got).toBe(size);
  }, 20_000);
});
