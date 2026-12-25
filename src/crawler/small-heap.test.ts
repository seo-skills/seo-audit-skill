/**
 * A crawl in a process with a small heap stops near the old generation's
 * limit, scores what it fetched and writes its report, instead of dying with
 * "JavaScript heap out of memory" and nothing to show.
 *
 * The CLI is bundled from source into a temporary folder under
 * node_modules/.cache (so its packages resolve), then run with
 * `--max-old-space-size=128` against a local site with no end: page n links
 * to pages 10n+1 to 10n+10. The guard stops it after a few hundred pages;
 * the whole test takes a few seconds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'tsup';
import type { Plugin } from 'esbuild';

const root = resolve(__dirname, '../..');
let bundleDir: string;
let work: string;
let server: http.Server;
let base: string;

/** `import x from 'pkg/file.woff2?inline'` as a data URL, as the CLI build reads it */
const inlineAssets: Plugin = {
  name: 'inline-assets',
  setup(esbuild) {
    const require = createRequire(join(root, 'package.json'));
    esbuild.onResolve({ filter: /\?inline$/ }, (args) => ({
      path: require.resolve(args.path.replace(/\?inline$/, ''), { paths: [args.resolveDir] }),
      namespace: 'inline-asset',
    }));
    esbuild.onLoad({ filter: /.*/, namespace: 'inline-asset' }, (args) => ({
      contents: `export default ${JSON.stringify(`data:font/woff2;base64,${readFileSync(args.path).toString('base64')}`)};`,
      loader: 'js',
    }));
  },
};

beforeAll(async () => {
  const cache = join(root, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  bundleDir = mkdtempSync(join(cache, 'seomator-small-heap-'));
  // Read as ES modules, as the package's own folder is: nothing under
  // node_modules inherits its "type", and Node before 22.7 does not guess
  writeFileSync(join(bundleDir, 'package.json'), '{"type":"module"}');
  work = mkdtempSync(join(tmpdir(), 'seomator-small-heap-'));
  await build({
    config: false,
    silent: true,
    entry: { cli: join(root, 'src/cli.ts') },
    format: ['esm'],
    platform: 'node',
    outDir: bundleDir,
    dts: false,
    clean: false,
    esbuildPlugins: [inlineAssets],
  });

  const words = 'Plain words on a small page of the test site, unique to it by its number. '.repeat(40);
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/robots.txt') return void res.writeHead(404).end();
    const match = path === '/' ? ['', '0'] : /^\/p\/(\d+)$/.exec(path);
    if (!match) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not found</title>');
    const n = Number(match[1]);
    const links = Array.from({ length: 10 }, (_, i) => `<li><a href="/p/${n * 10 + i + 1}">Page ${n * 10 + i + 1}</a></li>`).join('');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${n} of the small heap site</title>` +
        `<meta name="description" content="What page ${n} of the small heap site is about, in its own words.">` +
        `<meta name="viewport" content="width=device-width, initial-scale=1"></head>` +
        `<body><header><a href="/">Home</a></header><main><h1>Page ${n}</h1><p>${words}</p><ul>${links}</ul></main></body></html>`
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}, 60_000);

afterAll(() => {
  server?.close();
  if (bundleDir) rmSync(bundleDir, { recursive: true, force: true });
  if (work) rmSync(work, { recursive: true, force: true });
});

/** Run the bundled CLI in a child process with this old-generation limit */
function runCli(oldSpaceMiB: number, args: string[]): Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }> {
  const home = mkdtempSync(join(work, 'home-'));
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${oldSpaceMiB}`, join(bundleDir, 'cli.js'), ...args], {
      cwd: home,
      env: { ...process.env, NODE_OPTIONS: '', SEOMATOR_HOME: home, SEOMATOR_NO_UPDATE_CHECK: '1', NO_COLOR: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code, signal) => done({ code, signal, stderr }));
  });
}

describe('a crawl in a small heap', () => {
  it('stops near the old generation limit, scores what it fetched and writes its report', async () => {
    const config = join(work, 'seomator.toml');
    writeFileSync(
      config,
      '[crawler]\nconcurrency = 5\nper_host_concurrency = 5\ndelay_ms = 0\nper_host_delay_ms = 0\n\n[external_links]\nenabled = false\n'
    );
    const report = join(work, 'report.json');
    const run = await runCli(128, ['audit', base, '--crawl', '-m', '5000', '--format', 'json', '-o', report, '--no-save', '--config', config]);

    // Not killed, not "heap out of memory" (exit 134): a run that finished, its gate decided
    expect(run.stderr).not.toMatch(/heap out of memory/i);
    expect(run.signal).toBeNull();
    expect([0, 1]).toContain(run.code);
    expect(existsSync(report)).toBe(true);

    const result = JSON.parse(readFileSync(report, 'utf8'));
    expect(result.extras.crawl.stoppedByMemory).toBe(true);
    expect(result.completionState).toBe('completed-with-gaps');
    // It got well past the start page, and every page fetched was scored
    expect(result.crawledPages).toBeGreaterThan(50);
    expect(result.crawledPages).toBeLessThan(5000);
    expect(result.coverage.measured).toBe(result.crawledPages);
    expect(result.coverage.notFetched).toBeGreaterThan(0);
    const scoredPages = new Set(
      result.categoryResults.flatMap((category: { results: Array<{ details?: { pageUrl?: string } }> }) =>
        category.results.map((rule) => rule.details?.pageUrl)
      )
    );
    expect(scoredPages.size).toBeGreaterThanOrEqual(result.crawledPages);
    expect(result.overallScore).toBeGreaterThan(0);
  }, 180_000);
});
