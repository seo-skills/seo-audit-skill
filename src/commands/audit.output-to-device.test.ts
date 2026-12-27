// Regression: ISSUE-001 — `--format json -o /dev/stdout` failed with EPERM
// Found by /qa on 2026-12-11
// Report: .gstack/qa-reports/run-20261211T064948Z/qa-report-seomator-cli-2026-12-11.md
//
// A streamed JSON report is written to a temporary file beside the report path
// and renamed into place. /dev/stdout is a link inside /dev, where no file can
// be created, so `seomator audit <url> --format json -o /dev/stdout > out.json`
// exited 2 with "EPERM ... /dev/stdout.<pid>.partial", where 8.0.1 wrote the
// report. The rename also replaced a report path that is a symbolic link with a
// plain file, so the file the link points to was never updated.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeReport } from './audit.js';
import { streamJson } from '../reporters/json.js';

const value = { pages: Array.from({ length: 50 }, (_, i) => ({ i, url: `https://example.com/${i}` })) };
const expected = JSON.stringify(value, null, 2);

describe.skipIf(process.platform === 'win32')('writeReport to a path that is not a plain file', () => {
  let dir = '';
  afterEach(() => {
    if (!dir) return;
    const locked = path.join(dir, 'locked');
    if (fs.existsSync(locked)) fs.chmodSync(locked, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('writes through a symbolic link and keeps the link', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-link-'));
    const target = path.join(dir, 'target.json');
    const link = path.join(dir, 'report.json');
    fs.writeFileSync(target, '{"previous":true}');
    fs.symlinkSync(target, link);

    writeReport(link, (write) => streamJson(value, write), 'Report');

    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf-8')).toBe(expected);
  });

  // The shape of /dev/stdout: a link in a directory no file can be created in.
  // Root may create files anywhere, so the test means nothing there.
  it.skipIf(process.getuid?.() === 0)('writes through a link in a directory it cannot create files in', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-link-'));
    const locked = path.join(dir, 'locked');
    const target = path.join(dir, 'target.json');
    const link = path.join(locked, 'stdout');
    fs.mkdirSync(locked);
    fs.symlinkSync(target, link);
    fs.chmodSync(locked, 0o555);

    writeReport(link, (write) => streamJson(value, write), 'Report');

    expect(fs.readFileSync(target, 'utf-8')).toBe(expected);
    expect(fs.readdirSync(locked)).toEqual(['stdout']);
  });
});
