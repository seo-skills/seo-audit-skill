import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { assetCachePolicyRule } from './asset-cache-policy.js';
import { assetCompressionRule } from './asset-compression.js';
import { http2Rule } from './http2.js';
import { minifyJsRule } from './minify-js.js';
import { minifyCssRule } from './minify-css.js';
import { downloadWeightRule } from './download-weight.js';
import { privateStaticCacheRule } from './private-static-cache.js';
import { preconnectUnusedRule } from './preconnect-unused.js';
import { failedRequestsRule } from '../js/failed-requests.js';
import { resourceChainRedirectRule } from '../redirect/resource-chain.js';
import type { AssetInfo, AuditContext, ResourceLedger } from '../../types.js';
import type { CodeCoverage } from '../../render/coverage.js';

const HTML = '<html><head><title>t</title></head><body><p>Fixture</p></body></html>';

function ledger(overrides: Partial<ResourceLedger> = {}): ResourceLedger {
  return {
    totals: { requests: 12, transferBytes: 900_000, decodedBytes: 2_000_000 },
    byType: {
      script: { requests: 5, transferBytes: 400_000, decodedBytes: 1_200_000 },
      image: { requests: 4, transferBytes: 300_000, decodedBytes: 300_000 },
    },
    failedRequests: 0,
    origins: ['https://example.com', 'https://cdn.example.com'],
    document: { url: 'https://example.com/', transferBytes: 20_000, decodedBytes: 80_000, protocol: 'h2' },
    rows: 11,
    droppedRows: 0,
    ...overrides,
  };
}

function asset(overrides: Partial<AssetInfo> = {}): AssetInfo {
  return {
    url: 'https://example.com/app.js',
    resourceType: 'script',
    statusCode: 200,
    headers: {},
    redirectChain: [],
    redirectLoop: false,
    ...overrides,
  };
}

function context(
  options: { assets?: AssetInfo[]; ledger?: ResourceLedger; coverage?: CodeCoverage; html?: string; rendered?: string } = {}
): AuditContext {
  const html = options.html ?? HTML;
  return {
    url: 'https://example.com/',
    html,
    $: cheerio.load(html),
    headers: {},
    links: [],
    images: [],
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
    renderedHtml: options.rendered ?? html,
    rendered$: cheerio.load(options.rendered ?? html),
    now: Date.parse('2026-12-08T00:00:00Z'),
    ...(options.assets && { assets: options.assets }),
    ...(options.ledger && { resourceLedger: options.ledger }),
    ...(options.coverage && { coverage: options.coverage }),
  };
}

describe('perf-asset-cache-policy reads Expires', () => {
  it('passes a file whose Expires is a year after its Date', async () => {
    const headers = { expires: 'Wed, 08 Dec 2027 00:00:00 GMT', date: 'Tue, 08 Dec 2026 00:00:00 GMT' };
    expect((await assetCachePolicyRule.run(context({ assets: [asset({ headers })] }))).status).toBe('pass');
  });

  it('warns on a short Expires and says how the lifetime was stated', async () => {
    const headers = { expires: 'Tue, 08 Dec 2026 00:05:00 GMT', date: 'Tue, 08 Dec 2026 00:00:00 GMT' };
    const result = await assetCachePolicyRule.run(context({ assets: [asset({ headers })] }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('(expires after 300s)');
  });

  it('leaves a no-cache file alone: it revalidates on purpose', async () => {
    const result = await assetCachePolicyRule.run(context({ assets: [asset({ headers: { 'cache-control': 'no-cache' } })] }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('opt out of long caching');
  });
});

describe('perf-asset-compression sizes files the browser decoded', () => {
  it('flags an uncompressed script with no content-length from its decoded size', async () => {
    const result = await assetCompressionRule.run(context({ assets: [asset({ decodedBytes: 40_000 })] }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('(40000 bytes)');
    expect(result.details?.['unsizedCount']).toBe(0);
  });

  it('passes a small one and still cannot size a file nobody counted', async () => {
    expect((await assetCompressionRule.run(context({ assets: [asset({ decodedBytes: 900 })] }))).status).toBe('pass');
    expect((await assetCompressionRule.run(context({ assets: [asset()] }))).status).toBe('not-measured');
  });
});

describe('perf-http2 judges the protocols the files arrived over', () => {
  const files = (count: number, overrides: Partial<AssetInfo>) =>
    Array.from({ length: count }, (_, i) => asset({ url: `https://static.example.com/${i}.js`, ...overrides }));

  it('warns when one of the site origins serves 6 static files over HTTP/1.1', async () => {
    const result = await http2Rule.run(context({ assets: files(6, { protocol: 'http/1.1' }), ledger: ledger() }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('https://static.example.com (6)');
    expect(result.details?.['http1Origins']).toEqual({ 'https://static.example.com': 6 });
  });

  it('passes 5, other sites, localhost and files over h2 or h3', async () => {
    const five = await http2Rule.run(context({ assets: files(5, { protocol: 'http/1.1' }), ledger: ledger() }));
    expect(five.status).toBe('pass');
    // A pass with HTTP/1.x files says why they do not count
    expect(five.message).toBe(
      'The page arrived over h2; 0 of its 5 own static file(s) arrived over HTTP/2 or HTTP/3, and the 5 over HTTP/1.x come from a local host or from origins serving fewer than 6 each'
    );
    const thirdParty = Array.from({ length: 8 }, (_, i) => asset({ url: `https://widgets.other.net/${i}.js`, protocol: 'http/1.1' }));
    expect((await http2Rule.run(context({ assets: thirdParty, ledger: ledger() }))).status).toBe('pass');
    const modern = await http2Rule.run(context({ assets: files(9, { protocol: 'h3' }), ledger: ledger() }));
    expect(modern).toMatchObject({ status: 'pass', message: 'The page arrived over h2, and all 9 of its own static file(s) over HTTP/2 or HTTP/3' });
  });

  it('does not count localhost', async () => {
    const local = Array.from({ length: 7 }, (_, i) => asset({ url: `http://localhost:8080/${i}.js`, protocol: 'http/1.1' }));
    const result = await http2Rule.run({ ...context({ assets: local, ledger: ledger() }), url: 'http://localhost:8080/' });
    expect(result.status).toBe('pass');
  });

  it('takes no reading when the render reported no protocol at all, and says why', async () => {
    const result = await http2Rule.run(context({ assets: [], ledger: ledger({ document: { url: 'https://example.com/' } }) }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

describe('perf-minify-js and perf-minify-css judge external files from their text', () => {
  const coverage = (js: CodeCoverage['js'], css: CodeCoverage['css'] = []): CodeCoverage => ({ js, css });

  it('warns on a script whose comments and whitespace are over 2 KiB and 10% of it', async () => {
    const result = await minifyJsRule.run(
      context({ assets: [], coverage: coverage([{ url: 'https://example.com/app.js', totalBytes: 30_000, unusedBytes: 0, minifiableBytes: 6_000 }]) })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('https://example.com/app.js (~6000 bytes)');
  });

  it('applies the 2 KiB to the bytes downloaded, as Lighthouse does', async () => {
    // Half the text is removable, but the file arrived gzipped in 1,301 bytes:
    // the saving on the network is ~650 bytes
    const css = { url: 'https://example.com/style.css', totalBytes: 12_179, unusedBytes: 0, minifiableBytes: 6_089 };
    const gzipped = asset({ url: css.url, resourceType: 'stylesheet', transferBytes: 1_301, decodedBytes: 12_179, protocol: 'h2' });
    const light = await minifyCssRule.run(context({ assets: [gzipped], coverage: coverage([], [css]) }));
    expect(light.status).toBe('pass');

    // The same file sent uncompressed saves ~6 KB on the network
    const plain = { ...gzipped, transferBytes: 12_400 };
    const heavy = await minifyCssRule.run(context({ assets: [plain], coverage: coverage([], [css]) }));
    expect(heavy.status).toBe('warn');
    expect(heavy.message).toContain('https://example.com/style.css (~6199 bytes)');
    expect(heavy.details?.['externalUnminified']).toEqual([
      { url: css.url, totalBytes: 12_179, minifiableBytes: 6_089, transferSavingsBytes: 6199 },
    ]);
  });

  it('estimates the download from the other stylesheets when the file has no counted row', async () => {
    const css = { url: 'https://example.com/late.css', totalBytes: 12_179, unusedBytes: 0, minifiableBytes: 6_089 };
    // The page's stylesheets arrived at a fifth of their size: ~1,218 bytes saved
    const fifth = ledger({ byType: { stylesheet: { requests: 3, transferBytes: 20_000, decodedBytes: 100_000 } } });
    expect((await minifyCssRule.run(context({ assets: [], ledger: fifth, coverage: coverage([], [css]) }))).status).toBe('pass');
  });

  it('uses 10% for scripts and 5% for stylesheets', async () => {
    const file = { url: 'https://example.com/x', totalBytes: 30_000, unusedBytes: 0, minifiableBytes: 2_400 };
    expect((await minifyJsRule.run(context({ assets: [], coverage: coverage([file]) }))).status).toBe('pass');
    expect((await minifyCssRule.run(context({ assets: [], coverage: coverage([], [file]) }))).status).toBe('warn');
  });

  it('no longer flags a large file for its URL alone', async () => {
    const big = asset({ url: 'https://example.com/bundle.js', headers: { 'content-length': '90000' } });
    const result = await minifyJsRule.run(
      context({ assets: [big], coverage: coverage([{ url: big.url, totalBytes: 90_000, unusedBytes: 0, minifiableBytes: 40 }]) })
    );
    expect(result.status).toBe('pass');
    expect(result.details?.['externalChecked']).toBe(1);
  });

  it('takes no reading on a file too large to read', async () => {
    const result = await minifyJsRule.run(
      context({ assets: [], coverage: coverage([{ url: 'https://example.com/huge.js', totalBytes: 9_000_000, unusedBytes: 0 }]) })
    );
    expect(result.status).toBe('not-measured');
    expect(result.details?.['externalTooLargeToRead']).toEqual(['https://example.com/huge.js']);
  });
});

describe('perf-download-weight (advisory)', () => {
  /** A row the render's network count sized */
  const counted = (overrides: Partial<AssetInfo> = {}) => asset({ transferBytes: 400, decodedBytes: 1000, protocol: 'h2', ...overrides });

  it('passes a light page whose files were all sized', async () => {
    const result = await downloadWeightRule.run(context({ ledger: ledger(), assets: [counted()] }));
    expect(result.status).toBe('pass');
    expect(result.message).toBe('The page downloads 879 KiB in 12 requests, and no file is over 2 MB decoded');
    expect(result.details?.['byType']).toHaveProperty('script');
    expect(downloadWeightRule.advisory).toBe(true);
  });

  it('leaves out redirect hops, which the asset list keeps as rows with no body', async () => {
    const hop = asset({ url: 'https://example.com/old.js', statusCode: 301 });
    const final = counted({ url: 'https://example.com/new.js', redirectChain: [{ url: hop.url, statusCode: 301 }] });
    const result = await downloadWeightRule.run(context({ ledger: ledger(), assets: [hop, final] }));
    expect(result.status).toBe('pass');
    expect(result.details).not.toHaveProperty('unsizedFiles');
  });

  it('counts files the network count never saw (a worker, a frame from another site) and still passes', async () => {
    const inFrame = asset({ url: 'https://widgets.other.net/embed.js', headers: { 'content-encoding': 'br' } });
    const result = await downloadWeightRule.run(context({ ledger: ledger(), assets: [counted(), inFrame] }));
    expect(result.status).toBe('pass');
    expect(result.details?.['uncountedFiles']).toBe(1);
    expect(result.message).toContain('(1 script or stylesheet file(s) loaded by a web worker or in a frame from another site were not counted)');
  });

  it('warns over 4,000 KiB in all', async () => {
    const heavy = ledger({ totals: { requests: 300, transferBytes: 5_000_000, decodedBytes: 9_000_000 } });
    const result = await downloadWeightRule.run(context({ ledger: heavy, assets: [] }));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^The page downloads 4,883 KiB in 300 requests/);
  });

  it('warns when the page or a script is over 2 MB decoded, and never fails', async () => {
    const bigDoc = ledger({ document: { url: 'https://example.com/', decodedBytes: 2_500_000, protocol: 'h2' } });
    const result = await downloadWeightRule.run(
      context({ ledger: bigDoc, assets: [counted({ url: 'https://example.com/huge.js', decodedBytes: 3_200_000 })] })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('2 file(s) are over 2 MB decoded');
    expect(result.message).toContain('https://example.com/huge.js (3.1 MB)');
  });

  it('does not hold images to the 2 MB limit', async () => {
    const result = await downloadWeightRule.run(
      context({ ledger: ledger(), assets: [counted({ resourceType: 'image', url: 'https://example.com/big.png', decodedBytes: 6_000_000 })] })
    );
    expect(result.status).toBe('pass');
  });

  it('cannot clear a script the network count saw but did not size (still arriving)', async () => {
    const arriving = asset({ protocol: 'h2', headers: { 'content-encoding': 'br' } });
    const result = await downloadWeightRule.run(context({ ledger: ledger(), assets: [arriving] }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { unsizedFiles: 1 } });
  });

  it('is unsupported without a ledger', async () => {
    expect(await downloadWeightRule.run(context({ assets: [] }))).toMatchObject({ status: 'not-measured', reason: 'unsupported' });
  });
});

describe('perf-private-static-cache (advisory)', () => {
  it('warns on a static file marked private and passes a public one', async () => {
    const result = await privateStaticCacheRule.run(
      context({ assets: [asset({ headers: { 'cache-control': 'private, max-age=86400' } }), asset({ url: 'https://example.com/b.css', resourceType: 'stylesheet', headers: { 'cache-control': 'public, max-age=86400' } })] })
    );
    expect(result).toMatchObject({ status: 'warn', details: { files: ['https://example.com/app.js'] } });
    expect(
      (await privateStaticCacheRule.run(context({ assets: [asset({ headers: { 'cache-control': 'public' } })] }))).status
    ).toBe('pass');
  });

  it("judges the site's own files only, and leaves no-store to the cache policy rule", async () => {
    const pixel = asset({
      url: 'https://www.tracker.example.net/tr?id=1',
      resourceType: 'image',
      headers: { 'cache-control': 'private, max-age=86400' },
    });
    const ownNoStore = asset({ url: 'https://cdn.example.com/a.js', headers: { 'cache-control': 'private, no-cache, no-store' } });
    const result = await privateStaticCacheRule.run(context({ assets: [pixel, ownNoStore] }));
    expect(result).toMatchObject({ status: 'pass', details: { staticFiles: 1, privateFiles: 0 } });

    const own = asset({ url: 'https://cdn.example.com/b.js', headers: { 'cache-control': 'private, max-age=86400' } });
    const warned = await privateStaticCacheRule.run(context({ assets: [pixel, own] }));
    expect(warned).toMatchObject({ status: 'warn', details: { files: ['https://cdn.example.com/b.js'] } });
    expect(warned.message).toMatch(/^1 of the site's static file\(s\) are sent with Cache-Control: private/);
  });

  it('leaves a private API response alone', async () => {
    const api = asset({ url: 'https://example.com/api/me', resourceType: 'fetch', headers: { 'cache-control': 'private' } });
    expect((await privateStaticCacheRule.run(context({ assets: [api] }))).status).toBe('pass');
  });

  it('is unsupported without asset rows', async () => {
    expect(await privateStaticCacheRule.run(context())).toMatchObject({ status: 'not-measured', reason: 'unsupported' });
  });
});

describe('perf-preconnect-unused (advisory)', () => {
  const head = (links: string) => `<html><head>${links}</head><body></body></html>`;

  it('warns on a hint to an origin the page never requested', async () => {
    const html = head('<link rel="preconnect" href="https://fonts.example.net"><link rel="preconnect" href="https://cdn.example.com">');
    const result = await preconnectUnusedRule.run(context({ ledger: ledger(), html }));
    expect(result).toMatchObject({ status: 'warn', details: { unused: ['https://fonts.example.net'] } });
  });

  it('reads hints a script added, in any letter case', async () => {
    const rendered = head('<link rel="Preconnect" href="https://late.example.org/">');
    const result = await preconnectUnusedRule.run(context({ ledger: ledger(), rendered }));
    expect(result.details?.['unused']).toEqual(['https://late.example.org']);
  });

  it('passes used hints and pages without any', async () => {
    const html = head('<link rel="preconnect" href="https://cdn.example.com" crossorigin>');
    expect((await preconnectUnusedRule.run(context({ ledger: ledger(), html }))).status).toBe('pass');
    expect((await preconnectUnusedRule.run(context({ ledger: ledger() }))).status).toBe('pass');
  });

  it('counts an origin only a worker or a frame from another site requested', async () => {
    const html = head('<link rel="preconnect" href="https://api.example.org">');
    // The row is there, with no sizes: the network count did not see it
    const fromWorker = asset({ url: 'https://api.example.org/feed.json', resourceType: 'fetch' });
    const result = await preconnectUnusedRule.run(context({ ledger: ledger(), html, assets: [fromWorker] }));
    expect(result.status).toBe('pass');
  });

  it('cannot call a hint unused once the origin list was cut', async () => {
    const html = head('<link rel="preconnect" href="https://fonts.example.net">');
    const result = await preconnectUnusedRule.run(context({ ledger: ledger({ originsTruncated: true }), html }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('is unsupported without a ledger', async () => {
    expect(await preconnectUnusedRule.run(context())).toMatchObject({ status: 'not-measured', reason: 'unsupported' });
  });
});

describe('rules that list ledger rows', () => {
  it('js-failed-requests gives the ledger count beside its capped list', async () => {
    const failure = { url: 'https://example.com/pixel.gif', resourceType: 'image', method: 'GET', failure: 'HTTP 404', statusCode: 404 };
    const result = await failedRequestsRule.run({
      ...context({ ledger: ledger({ failedRequests: 120 }) }),
      renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests: Array.from({ length: 50 }, () => failure) },
    });
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ failedCount: 50, totalFailedRequests: 120 });
    expect(result.message).toMatch(/^120 non-critical/);
  });

  it('a redirect rule says its pass covers only the rows it kept', async () => {
    const result = await resourceChainRedirectRule.run(context({ assets: [asset()], ledger: ledger({ rows: 500, droppedRows: 37 }) }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('among the first 500 resources (37 more were counted, not inspected)');
    expect(result.details?.['rowsNotInspected']).toBe(37);
  });
});
