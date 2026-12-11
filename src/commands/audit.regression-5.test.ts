// Regression: a streamed report's temporary file followed a planted link
// Found by a security review of the 2026-12-11 push
//
// A streamed JSON report is written to a temporary file beside the report path
// and renamed into place. The file was named `<path>.<pid>.partial`, which
// anyone can guess, and opened with 'w', which follows a symbolic link. Someone
// who can create files in the report's folder (`-o /tmp/report.json` on a
// shared machine) could put a link at that name pointing to one of the user's
// files: the run overwrote that file with the report, then renamed the link
// over the report path. The name is now random and the file is opened with
// 'wx', which refuses any existing path, a link included.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeReport } from './audit.js';
import { streamJson } from '../reporters/json.js';

describe.skipIf(process.platform === 'win32')('writeReport temporary file', () => {
  let dir = '';
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('does not write through a link planted at the old predictable name', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-partial-'));
    const victim = path.join(dir, 'victim.txt');
    const out = path.join(dir, 'report.json');
    fs.writeFileSync(victim, 'keep me');
    fs.symlinkSync(victim, `${out}.${process.pid}.partial`);
    const value = { pages: [1, 2, 3] };

    writeReport(out, (write) => streamJson(value, write), 'Report');

    expect(fs.readFileSync(victim, 'utf-8')).toBe('keep me');
    expect(fs.lstatSync(out).isFile()).toBe(true);
    expect(fs.readFileSync(out, 'utf-8')).toBe(JSON.stringify(value, null, 2));
  });

  it('leaves no temporary file behind', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-partial-'));
    const out = path.join(dir, 'report.json');
    writeReport(out, (write) => streamJson({ ok: true }, write), 'Report');
    expect(fs.readdirSync(dir)).toEqual(['report.json']);
  });
});
