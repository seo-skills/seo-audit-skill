/**
 * `scripts/verdict-diff.mjs`, run as a child process on hand-written audit
 * JSON, the way a release runs it on two builds' output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const script = path.resolve(__dirname, '../scripts/verdict-diff.mjs');

interface Row {
  status?: 'pass' | 'warn' | 'fail' | 'not-measured';
  score?: number;
  weight?: number;
  advisory?: boolean;
  message?: string;
}

type Pages = Record<string, Record<string, Row>>;

const SCORES = { pass: 100, warn: 50, fail: 0, 'not-measured': 50 } as const;

/** A per-page audit: page URL, then rule id, then the result */
function audit(pages: Pages, extra: Record<string, unknown> = {}) {
  const results = Object.entries(pages).flatMap(([pageUrl, rules]) =>
    Object.entries(rules).map(([ruleId, row]) => {
      const status = row.status ?? 'pass';
      return {
        ruleId,
        status,
        message: row.message ?? `${ruleId} ${status}`,
        score: row.score ?? SCORES[status],
        weight: row.weight ?? (status === 'not-measured' ? 0 : 5),
        ...(row.advisory && { advisory: true }),
        details: { pageUrl },
      };
    })
  );
  return {
    schemaVersion: 4,
    url: Object.keys(pages)[0],
    overallScore: 80,
    categoryResults: [{ categoryId: 'core', score: 80, results }],
    timestamp: '2026-12-05T00:00:00.000Z',
    crawledPages: Object.keys(pages).length,
    coverage: { pages: Object.keys(pages), detail: 'per-page' },
    gate: { failUnder: 70, score: 80, failedCiRules: [], unevaluated: [], exitCode: 0 },
    ...extra,
  };
}

let dir: string;
let counter = 0;

function write(contents: unknown, name = `run-${++counter}.json`): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return file;
}

type Miss = string | { url: string; purposes: string[] };

/** A replay manifest beside `file`; a bare URL is a page miss */
function manifest(file: string, misses: Miss[], extra: Record<string, unknown> = {}): void {
  const listed = misses.map((miss) => (typeof miss === 'string' ? { method: 'GET', url: miss, purposes: ['page'] } : { method: 'GET', ...miss }));
  fs.writeFileSync(
    file.replace(/\.json$/, '.replay-manifest.json'),
    JSON.stringify({ version: 1, mode: 'playback', recordings: '/rec', misses: listed, ...extra })
  );
}

const renderMiss = (url: string): Miss => ({ url, purposes: ['render'] });

function run(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-verdict-diff-'));
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('verdict-diff: the diff', () => {
  const A = 'https://example.com/a';
  const shared = { 'core-same': {}, 'core-unstable': {} };

  function sides() {
    const base = {
      [A]: { ...shared, 'core-changed': { status: 'pass' }, 'core-advisory': { status: 'warn' }, 'core-removed': {} },
      'https://example.com/q?b=2&a=1': { ...shared, 'core-changed': { status: 'pass' } },
      'https://example.com/only-base': { ...shared },
    } as Pages;
    const head = {
      [`${A}/`]: { ...shared, 'core-changed': { status: 'fail', message: 'now broken' }, 'core-advisory': { status: 'warn', advisory: true }, 'core-added': {} },
      'https://example.com/q?a=1&b=2&utm_source=x': { ...shared, 'core-changed': { status: 'pass' } },
    } as Pages;
    return { base, head };
  }

  it('lists a changed verdict, an advisory turn, a removed and an added rule, a one-sided page and an unstable rule', () => {
    const { base, head } = sides();
    const head2 = structuredClone(head);
    head2[`${A}/`]['core-unstable'] = { status: 'fail' };
    const result = run(
      '--base', write(audit(base)), '--base', write(audit(base)),
      '--head', write(audit(head)), '--head', write(audit(head2))
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const out = result.stdout;

    // Summary columns: worse, better, other, unstable, base only, head only
    expect(out).toMatch(/core-changed\s+1\s+0\s+0\s+0\s+0\s+0/);
    expect(out).toMatch(/core-advisory\s+0\s+0\s+1\s+0\s+0\s+0/);
    expect(out).toMatch(/core-removed\s+0\s+0\s+0\s+0\s+1\s+0/);
    expect(out).toMatch(/core-added\s+0\s+0\s+0\s+0\s+0\s+1/);
    expect(out).toMatch(/core-unstable\s+0\s+0\s+0\s+1\s+0\s+0/);
    expect(out).not.toMatch(/core-same\s+\d/);

    // Both sides' exact URLs and both messages on the moved row
    expect(out).toContain('base  pass 100 w5  https://example.com/a  "core-changed pass"');
    expect(out).toContain('head  fail 0 w5  https://example.com/a/  "now broken"');
    expect(out).toContain('base  warn 50 w5  https://example.com/a');
    expect(out).toContain('head  warn 50 w5 advisory  https://example.com/a/');

    // The page whose query order differs (and gained a tracking parameter) matched
    expect(out).toContain('Pages: 2 on both sides, 1 base only, 0 head only');
    expect(out).toContain('base only  https://example.com/only-base');
    expect(out).not.toContain('q?b=2&a=1  ');

    // The unstable rule shows each run instead of counting as moved
    expect(out).toContain('core-unstable  unstable');
    expect(out).toMatch(/head run 2 {2}fail 0 w5 {2}https:\/\/example\.com\/a\//);

    // Section order
    const order = ['Per-rule summary', 'Gate', 'Page x rule changes', 'Pages on one side only', 'Scores (base -> head)', 'Replay'].map((s) => out.indexOf(s));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('says nothing moved when both sides agree', () => {
    const page = { 'https://example.com/': { 'core-x': {} } };
    const result = run('--base', write(audit(page)), '--head', write(audit(page)));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('no verdict moved');
    expect(result.stdout).toContain('unchanged (exit 0, fail under 70)');
  });

  it('prints gate changes and the score change', () => {
    const page = { 'https://example.com/': { 'core-x': {} } };
    const head = audit(page, {
      overallScore: 64,
      gate: { failUnder: 70, score: 64, failedCiRules: [{ ruleId: 'core-x', pages: ['https://example.com/'] }], unevaluated: [{ ruleId: 'core-y', reason: 'x' }], exitCode: 1 },
    });
    const result = run('--base', write(audit(page)), '--head', write(head));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('exit code: base 0, head 1');
    expect(result.stdout).toContain('fail_ci failed: + core-x (1 pages) (head only)');
    expect(result.stdout).toContain('not evaluated: + core-y (head only)');
    expect(result.stdout).toMatch(/overall\s+80\s+->\s+64\s+\(-16\)/);
  });

  it('never prints userinfo from a requested URL', () => {
    const base: Pages = { 'https://user:secret@example.com/a': { 'core-x': { status: 'pass' } } };
    const head: Pages = { 'https://user:secret@example.com/a': { 'core-x': { status: 'fail' } } };
    const result = run('--base', write(audit(base)), '--head', write(audit(head)));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('https://example.com/a');
    expect(result.stdout).not.toContain('secret');
  });

  it('lists misses that only one side has, and leaves timing rules out of render replays', () => {
    const page: Pages = { 'https://example.com/': { 'core-x': {}, 'cwv-lcp': { status: 'pass' } } };
    const slower: Pages = { 'https://example.com/': { 'core-x': {}, 'cwv-lcp': { status: 'fail' } } };
    const base = write(audit(page));
    const head = write(audit(slower));
    manifest(base, ['https://example.com/gone'], { render: true });
    manifest(head, ['https://example.com/gone', 'https://example.com/new-probe'], { render: true });
    const result = run('--base', base, '--head', head);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('head only  GET https://example.com/new-probe');
    expect(result.stdout).toContain('1 misses on both sides, 0 base only, 1 head only');
    expect(result.stdout).toContain('Left out: timing rules');
    expect(result.stdout).toContain('no verdict moved');
  });

  describe('rules a played-back render cannot judge', () => {
    const U = 'https://example.com/';
    const distorted = [
      'perf-http2',
      'perf-download-weight',
      'perf-asset-compression',
      'perf-minify-css',
      'perf-minify-js',
      'perf-image-encoding',
      'images-oversized-delivery',
      'redirect-resource-chain',
      'redirect-resource-broken',
      'redirect-resource-loop',
    ];
    const timing = ['cwv-lcp', 'perf-response-time', 'perf-lcp-subparts', 'perf-cls-unsized-image'];
    const ids = [...distorted, ...timing, 'js-failed-requests', 'core-x'];
    const side = (status: 'pass' | 'fail'): Pages => ({ [U]: Object.fromEntries(ids.map((id) => [id, { status }])) });
    const failing = { failUnder: 70, score: 80, failedCiRules: [{ ruleId: 'perf-http2', pages: [U] }, { ruleId: 'core-x', pages: [U] }], unevaluated: [], exitCode: 1 };
    const summaryRow = (id: string) => new RegExp(`^\\s+${id}\\s+\\d`, 'm');

    function pair(extra: Record<string, unknown>, misses: Miss[]): string[] {
      const base = write(audit(side('pass')));
      const head = write(audit(side('fail'), { gate: failing }));
      manifest(base, misses, extra);
      manifest(head, misses, extra);
      return ['--base', base, '--head', head];
    }

    it('leaves them out of a played-back render, says why, and marks them in the gate', () => {
      const result = run(...pair({ render: true, mode: 'playback' }, [renderMiss(`${U}beacon?id=1`)]));
      expect(result.status).toBe(0);
      const out = result.stdout;
      expect(out).toMatch(/core-x\s+1\s+0/);
      for (const id of [...distorted, ...timing, 'js-failed-requests']) expect(out).not.toMatch(summaryRow(id));
      expect(out).toContain('Left out: timing rules (cwv-*, perf-response-time, perf-lcp-subparts, perf-cls-unsized-image), since a replayed render has no real timing');
      expect(out).toContain('Left out: perf-http2, since the browser reports every played-back response as HTTP/1.1');
      expect(out).toContain('Left out: perf-download-weight, since');
      expect(out).toContain('Left out: perf-asset-compression, perf-minify-css, perf-minify-js, perf-image-encoding, images-oversized-delivery, since they read content-length');
      expect(out).toContain('Left out: redirect-resource-chain, redirect-resource-broken, redirect-resource-loop, since');
      expect(out).toContain('Left out: js-failed-requests, since playback aborts each request its recording lacks');
      expect(out).toContain('fail_ci failed: + perf-http2 (1 pages) [left out above] (head only)');
      expect(out).toContain('fail_ci failed: + core-x (1 pages) (head only)');
    });

    it('keeps js-failed-requests when no render missed a request', () => {
      const out = run(...pair({ render: true, mode: 'playback' }, [])).stdout;
      expect(out).toMatch(/js-failed-requests\s+1\s+0/);
      expect(out).not.toMatch(summaryRow('perf-http2'));
      expect(out).not.toContain('Left out: js-failed-requests');
    });

    it('leaves out only the timing rules when the render was recorded live', () => {
      const out = run(...pair({ render: true, mode: 'record' }, [renderMiss(`${U}beacon?id=1`)])).stdout;
      for (const id of [...distorted, 'js-failed-requests']) expect(out).toMatch(summaryRow(id));
      for (const id of timing) expect(out).not.toMatch(summaryRow(id));
      expect(out).not.toContain('Left out: perf-http2');
      expect(out).toContain('fail_ci failed: + perf-http2 (1 pages) (head only)');
    });

    it('leaves out nothing on live runs', () => {
      const base = write(audit(side('pass')));
      const head = write(audit(side('fail')));
      const out = run('--base', base, '--head', head).stdout;
      for (const id of ids) expect(out).toMatch(summaryRow(id));
      expect(out).not.toContain('Left out');
    });
  });

  it('compares render misses by origin and path, and never refuses on them', () => {
    const page: Pages = { 'https://example.com/': { 'core-x': {} } };
    const [base1, base2, head1, head2] = [1, 2, 3, 4].map(() => write(audit(page)));
    const probe = 'https://example.com/nonexistent-probe';
    manifest(base1, [probe, renderMiss('https://example.com/beacon?id=1'), renderMiss('https://example.com/a.js')], { render: true });
    manifest(base2, [probe, renderMiss('https://example.com/beacon?id=2'), renderMiss('https://example.com/b.js')], { render: true });
    manifest(head1, [probe, renderMiss('https://example.com/beacon?id=3')], { render: true });
    manifest(head2, [probe, renderMiss('https://example.com/beacon?id=4#x')], { render: true });

    const result = run('--base', base1, '--base', base2, '--head', head1, '--head', head2);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('page and check misses: 1 misses on both sides, 0 base only, 0 head only');
    expect(result.stdout).toContain('render misses, by origin and path: base 2|2 and head 1|1 per run; 1 on both sides, 2 base only, 0 head only');
    expect(result.stdout).toContain('render, base only  GET https://example.com/a.js');
    expect(result.stdout).toContain('render, base only  GET https://example.com/b.js');
    expect(result.stdout).not.toContain('id=');
  });

  it('still refuses two runs whose page misses differ, also when a render made the same request', () => {
    const page: Pages = { 'https://example.com/': { 'core-x': {} } };
    const one = write(audit(page));
    const two = write(audit(page));
    manifest(one, [{ url: 'https://example.com/x', purposes: ['page', 'render'] }], { render: true });
    manifest(two, [], { render: true });
    const result = run('--base', one, '--base', two, '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('list different page and check misses');
    expect(result.stderr).toContain('https://example.com/x');
  });
});

describe('verdict-diff: exit codes and refusals', () => {
  const page = { 'https://example.com/': { 'core-x': {} } };

  it('prints usage on --help (exit 0)', () => {
    const result = run('--help');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: node scripts/verdict-diff.mjs --base');
  });

  it.each([
    ['no arguments', []],
    ['an unknown flag', ['--base', 'a.json', '--head', 'b.json', '--json']],
    ['three runs on one side', ['--base', 'a.json', '--base', 'b.json', '--base', 'c.json', '--head', 'd.json']],
    ['a flag without its file', ['--base', '--head', 'b.json']],
  ])('exits 2 on a usage error: %s', (_name, args) => {
    const result = run(...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage:');
    expect(result.stdout).toBe('');
  });

  it('exits 2 when a file cannot be read, naming it', () => {
    const missing = path.join(dir, 'missing.json');
    const result = run('--base', missing, '--head', write(audit(page)));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`cannot read ${missing}`);
  });

  it('refuses an error envelope from a run that exited 2, naming the file and code (exit 1)', () => {
    const envelope = write({ error: true, code: 'dns', message: 'Could not resolve the hostname', timestamp: 'x' });
    const result = run('--base', write(audit(page)), '--head', envelope);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(envelope);
    expect(result.stderr).toContain('error envelope (code dns');
    expect(result.stdout).toBe('');
  });

  it('refuses a saved report, whose rows are aggregated (exit 1)', () => {
    const saved = write(audit(page, { coverage: { pages: ['https://example.com/'], detail: 'aggregated' } }));
    const result = run('--base', saved, '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not a per-page audit');
  });

  it('refuses a file that is not JSON (exit 1)', () => {
    const result = run('--base', write('not json'), '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is not JSON');
  });

  it('refuses two URLs of one audit that map to one key, naming both (exit 1)', () => {
    const colliding = write(audit({ 'https://example.com/a?x=1': { 'core-x': {} }, 'https://example.com/a/?x=1': { 'core-x': {} } }));
    const result = run('--base', colliding, '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('https://example.com/a?x=1');
    expect(result.stderr).toContain('https://example.com/a/?x=1');
  });

  it('refuses two runs of one side whose manifests differ with equal counts (exit 1)', () => {
    const one = write(audit(page));
    const two = write(audit(page));
    manifest(one, ['https://example.com/x']);
    manifest(two, ['https://example.com/y']);
    const result = run('--base', one, '--base', two, '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('replay manifests');
    expect(result.stderr).toContain('https://example.com/x');
    expect(result.stderr).toContain('https://example.com/y');
  });

  it('refuses a side that mixes a replayed run with a live one (exit 1)', () => {
    const replayed = write(audit(page));
    manifest(replayed, []);
    const result = run('--base', replayed, '--base', write(audit(page)), '--head', write(audit(page)));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('ran under replay');
  });

  it.each([
    ['base', 'head'],
    ['head', 'base'],
  ])('refuses a %s that ran under replay against a %s that ran live (exit 1)', (replayedSide, liveSide) => {
    const replayed = [write(audit(page)), write(audit(page))];
    for (const file of replayed) manifest(file, []);
    const live = [write(audit(page)), write(audit(page))];
    const files: Record<string, string[]> = { [replayedSide]: replayed, [liveSide]: live };
    const result = run('--base', files.base[0], '--base', files.base[1], '--head', files.head[0], '--head', files.head[1]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`refused: ${replayedSide} ran under replay and ${liveSide} ran live`);
    expect(result.stderr).toContain(live[0].replace(/\.json$/, '.replay-manifest.json'));
    expect(result.stdout).toBe('');
  });

  it('exits 3 with a stack on an unexpected failure', () => {
    const broken = write({ ...audit(page), categoryResults: [null] });
    const result = run('--base', broken, '--head', write(audit(page)));
    expect(result.status).toBe(3);
    expect(result.stderr).toContain('unexpected failure');
    expect(result.stderr).toMatch(/\n\s+at /);
  });
});
