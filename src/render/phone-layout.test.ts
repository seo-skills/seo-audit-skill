/**
 * The phone-layout probes in a real browser's mobile render, against pages
 * served on the loopback address. Skipped when no Chromium build can be
 * launched.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initBrowser, closeBrowser } from '../crawler/playwright-fetcher.js';
import { Auditor } from '../audit/auditor.js';
import type { AuditResult, RuleResult } from '../types.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

// Each test opens pages in a real browser, which is slow while the whole suite runs beside it
vi.setConfig({ testTimeout: 30_000 });

const available = await initBrowser().then(
  () => true,
  () => false
);

const TEXT = 'Readable text for the sample, long enough to count. '.repeat(20);
const DEVICE_WIDTH = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const ICON = 'display:inline-block;width:30px;height:30px';
const ICONS = `<nav><a href="/a" style="${ICON}" aria-label="First"></a><a href="/b" style="${ICON}" aria-label="Second"></a></nav>`;
const page = (body: string, head = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Phone fixture</title>${head}</head><body style="margin:0;font:16px/1.5 sans-serif">${body}</body></html>`;

const SMALL_LINKS = '<div style="line-height:16px;font-size:12px"><a href="/x">Alpha</a> <a href="/y">Beta</a></div>';

const LONG_MENU = `<nav>${Array.from({ length: 900 }, (_, i) => `<a href="/${i}" style="display:block;height:40px">Topic ${i}</a>`).join('')}</nav>`;

const PAGES: Record<string, string> = {
  // Small text, an element wider than a phone, and two tiny links side by side
  '/phone': page(
    `<p style="font-size:9px">${TEXT}</p><p>Readable text.</p>
     <div id="wide" style="width:900px;height:20px">wide</div>
     <nav><a href="/a" style="display:inline-block;width:14px;height:14px;font-size:9px">a</a><a href="/b" style="display:inline-block;width:14px;height:14px;font-size:9px">b</a></nav>`,
    DEVICE_WIDTH
  ),
  // The same 16px text and 30px icon links side by side, once with a
  // device-width viewport and once without
  '/fits': page(`<p>${TEXT}</p>${ICONS}`, DEVICE_WIDTH),
  // Skip links (one a pixel wide and a line high) and the radio inputs behind colour swatches, hidden from sight beside a real link
  '/hidden-targets': page(
    `<a href="#main" style="position:absolute;clip:rect(1px,1px,1px,1px);width:1px;height:1px;overflow:hidden">Skip to content</a>
     <a href="#topics" style="left:-999px;position:absolute;width:1px;height:1px;min-height:20px;overflow:hidden">Jump to all topics</a>
     <input type="radio" name="colour" aria-label="Red" style="position:absolute;width:1px;height:1px;margin:0"><input type="radio" name="colour" aria-label="Blue" style="position:absolute;width:1px;height:1px;margin:0">
     ${ICONS}<p>${TEXT}</p>`,
    DEVICE_WIDTH
  ),
  // Links in a sentence a page builder wrote in elements of its own, and a
  // checkbox in a label a finger can meet
  '/built': page(
    `<p style="margin:0"><span>From co-founding a workshop </span><a href="/a">Alpha</a><span> and co-founding </span><b><a href="/b">Beta</a></b><span>, he wrote on.</span></p>
     <label style="display:block;height:44px;margin:0"><input type="checkbox" style="width:16px;height:16px;margin:0"> <span>Remember me</span></label><button style="height:30px">Send</button>`,
    DEVICE_WIDTH
  ),
  // The same small targets without either: a line of links, and a checkbox whose label is as small
  '/crowded': page(
    `<div style="line-height:18px"><a href="/a">Alpha</a><span> | </span><a href="/b">Beta</a><span> New </span><a href="/c">Gamma</a></div>
     <div style="line-height:18px"><a href="/d">Delta</a></div>`,
    DEVICE_WIDTH
  ),
  '/checkbox': page(
    `<label for="c" style="font-size:12px;line-height:16px">Yes</label><div style="display:flex"><input id="c" type="checkbox" style="width:16px;height:16px;margin:0"><button style="width:16px;height:16px;padding:0">x</button></div>`,
    DEVICE_WIDTH
  ),
  // A long menu before the footer, whose links are small and close together or have room
  '/long-menu': page(`${LONG_MENU}<footer>${SMALL_LINKS}</footer>`, DEVICE_WIDTH),
  '/long-menu-roomy': page(`${LONG_MENU}<footer>${ICONS}</footer>`, DEVICE_WIDTH),
  '/no-viewport': page(`<p>${TEXT}</p>${ICONS}`),
  // No viewport, and content wider than the 980px layout
  '/no-viewport-wide': page(`<p>${TEXT}</p><div style="width:1200px;height:20px">wide</div>`),
  // A device-width viewport without initial-scale=1 and a table wider than
  // the phone: the phone zooms out until the table fits
  '/shrink': page(
    `<p>${TEXT}</p><table id="wide" style="width:620px"><tr><td>wide table</td></tr></table>${ICONS}`,
    '<meta name="viewport" content="width=device-width">'
  ),
  // Links in a closed <details>, and in an accordion item folded to no height
  '/folded': page(`<details><summary style="padding:9px">Question</summary>${SMALL_LINKS}</details><div style="height:0;overflow:hidden">${SMALL_LINKS}</div><p>${TEXT}</p>`, DEVICE_WIDTH),
  '/unfolded': page(`<details open><summary style="padding:9px">Question</summary>${SMALL_LINKS}</details><div style="overflow:hidden">${SMALL_LINKS}</div><p>${TEXT}</p>`, DEVICE_WIDTH),
  // Text for screen readers positioned against the page, not against the box that scrolls the table
  '/escapes': page(
    `<div class="scroller" style="overflow-x:auto"><table style="width:900px"><tr><td>One</td><td style="text-align:right"><span class="unseen" style="position:absolute;width:1px;height:1px;overflow:hidden">Included</span></td></tr></table></div><p>${TEXT}</p>`,
    DEVICE_WIDTH
  ),
  '/held': page(
    `<div class="scroller" style="overflow-x:auto;position:relative"><table style="width:900px"><tr><td>One</td><td style="text-align:right"><span class="unseen" style="position:absolute;width:1px;height:1px;overflow:hidden">Included</span></td></tr></table></div><p>${TEXT}</p>`,
    DEVICE_WIDTH
  ),
};

const STORE_BADGE = '<img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'144\' height=\'38\'/%3E" alt="Store" style="width:144px;height:38px">';
/** Links around pictures: the line of text is lower than what a finger meets */
Object.assign(PAGES, {
  '/pictures': page(`<div style="font-size:12px;line-height:14px"><a href="/a">${STORE_BADGE}</a> <a href="/b">${STORE_BADGE}</a></div><p>${TEXT}</p>`, DEVICE_WIDTH),
  '/late-pictures': page(
    `<div style="font-size:12px;line-height:14px"><a href="/a"><img class="lazyload" data-src="/a.png" alt="A"></a> <a href="/b"><img class="lazyload" data-src="/b.png" alt="B"></a></div>${ICONS}<p>${TEXT}</p>`,
    DEVICE_WIDTH
  ),
  // The name of a person pushed out of the box that shows the picture, and small text in a row to swipe
  '/pushed-away': page(`<p>Readable text.</p><a href="/a" style="display:inline-block;width:40px;height:40px;font-size:9px;text-indent:-9999px">${TEXT}</a>`, DEVICE_WIDTH),
  '/to-swipe': page(`<p>Readable text.</p><div style="display:flex;overflow-x:auto"><p style="flex:none;width:400px">One</p><p style="flex:none;width:300px;font-size:9px">${TEXT}</p></div>`, DEVICE_WIDTH),
});

/** A desktop menu that a phone's width slides out of sight, over links with room around them */
const slidingMenu = (after: string): string =>
  page(
    `<div class="menu"><a href="/1">One</a><a href="/2">Two</a></div><p style="margin:0;padding:30px"><a class="icon" href="/3" aria-label="Three"></a></p><p>${TEXT}</p>`,
    `${DEVICE_WIDTH}<style>
      .menu{position:fixed;left:0;top:0;width:220px;height:100%} .menu a{display:block;height:12px;line-height:12px;font-size:9px}
      .icon{display:inline-block;width:16px;height:16px}
      @media (max-width:900px){${after}}
    </style>`
  );

const MENUS: Record<string, string> = {
  '/menu-slides': slidingMenu('.menu{transform:translateX(-100%);visibility:hidden;transition:transform .22s,visibility 0s linear .22s}'),
  '/menu-stays': slidingMenu('.menu{opacity:.9;transition:opacity .22s}'),
  // An animation without end, and a transition longer than the wait
  '/menu-endless': slidingMenu('.menu{visibility:hidden} .icon{animation:turn 1s infinite;transition:margin 60s;margin-left:9px} @keyframes turn{to{opacity:.5}}'),
};

let server: http.Server;
let origin = '';
let home = '';

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-phone-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
    const html = PAGES[pathname] ?? MENUS[pathname];
    res.writeHead(html ? 200 : 404, { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain' });
    res.end(html ?? 'not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await closeBrowser();
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const find = (result: AuditResult, ruleId: string): RuleResult => {
  const found = allResults(result).find((r) => r.ruleId === ruleId);
  if (!found) throw new Error(`no result for ${ruleId}`);
  return found;
};

const phoneAudit = (path: string) =>
  new Auditor({ measureCwv: true, mobileParity: true, categories: ['mobile', 'a11y'] }).audit(`${origin}${path}`);

describe.skipIf(!available)('the phone-layout probes', () => {
  it('report small text, a wide element and crowded targets from a single-page render', async () => {
    const result = await phoneAudit('/phone');
    const font = find(result, 'mobile-font-size');
    expect(font.details?.['measured']).toBe('phone-width render');
    expect(['warn', 'fail']).toContain(font.status);
    expect(font.message).toContain('9px');

    const width = find(result, 'mobile-horizontal-scroll');
    expect(width.status).toBe('fail');
    expect(width.message).toContain('#wide');

    const taps = find(result, 'a11y-touch-targets');
    expect(taps.status).toBe('fail');
    expect(taps.details?.['measured']).toBe('phone-width render');
  }, 60_000);

  it('pass a page that fits the phone', async () => {
    const result = await phoneAudit('/fits');
    for (const id of ['mobile-font-size', 'mobile-horizontal-scroll', 'a11y-touch-targets']) {
      expect(find(result, id), id).toMatchObject({ status: 'pass', details: { measured: 'phone-width render' } });
    }
  }, 60_000);

  it('do not count what is hidden from sight as a tap target', async () => {
    const result = await phoneAudit('/hidden-targets');
    expect(find(result, 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 2 } });
  });

  it('exempt links in a sentence of elements, and measure a checkbox with its label', async () => {
    expect(find(await phoneAudit('/built'), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 2, undersized: 0 } });
  });

  it('report a line of small links, and a checkbox whose label is small too', async () => {
    expect(find(await phoneAudit('/crowded'), 'a11y-touch-targets')).toMatchObject({ status: 'fail', details: { checked: 4 } });
    const checkbox = find(await phoneAudit('/checkbox'), 'a11y-touch-targets');
    expect(checkbox.status).toBe('fail');
    expect(checkbox.message).toContain('#c');
  });

  it('measure an inline link with the picture in it, and leave out one whose picture has not loaded', async () => {
    expect(find(await phoneAudit('/pictures'), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 2, undersized: 0 } });
    expect(find(await phoneAudit('/late-pictures'), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 2, undersized: 0 } });
  });

  it('leave out text pushed off the page, and count what a swipe brings in', async () => {
    expect(find(await phoneAudit('/pushed-away'), 'mobile-font-size')).toMatchObject({ status: 'pass', details: { smallChars: 0 } });
    expect(find(await phoneAudit('/to-swipe'), 'mobile-font-size').status).toBe('fail');
  });

  it('measure the footer after a menu of hundreds of links', async () => {
    const crowded = find(await phoneAudit('/long-menu'), 'a11y-touch-targets');
    expect(crowded).toMatchObject({ status: 'fail', details: { checked: 902, crowded: 2 } });
    expect(crowded.details).not.toHaveProperty('notLookedAt');
    expect(find(await phoneAudit('/long-menu-roomy'), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 902 } });
  });

  it('leave out links a folded accordion item holds, and measure them once it is open', async () => {
    expect(find(await phoneAudit('/folded'), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 1 } });
    expect(find(await phoneAudit('/unfolded'), 'a11y-touch-targets')).toMatchObject({ status: 'fail', details: { checked: 5, crowded: 4 } });
  });

  it('name what is positioned out of the box that scrolls, and that box', async () => {
    const width = find(await phoneAudit('/escapes'), 'mobile-horizontal-scroll');
    expect(width.status).toBe('fail');
    expect(width.message).toContain('span.unseen');
    expect(width.message).toContain('div.scroller');
    expect(width.details?.['recommendation']).toContain('position: relative');
    expect(find(await phoneAudit('/held'), 'mobile-horizontal-scroll').status).toBe('pass');
  });

  it('measure a page without a device-width viewport as the phone shows it, zoomed out', async () => {
    const result = await phoneAudit('/no-viewport');
    const font = find(result, 'mobile-font-size');
    expect(font.status).toBe('fail');
    expect(font.message).toContain('no device-width viewport');
    expect(font.details?.['zoom']).toBeLessThan(0.5);
    // Its content fits its own 980px layout; the missing viewport is the viewport rules' finding
    const width = find(result, 'mobile-horizontal-scroll');
    expect(width.status).toBe('pass');
    expect(width.message).toContain('zoomed out');
    expect(find(result, 'a11y-touch-targets').status).toBe('fail');

    // Content wider than the 980px layout does not make the phone check fail either
    const wide = find(await phoneAudit('/no-viewport-wide'), 'mobile-horizontal-scroll');
    expect(wide.status).toBe('pass');
    expect(wide.message).toContain('no device-width viewport');
    expect(wide.message).toMatch(/its content is 120\dpx wide/);
  }, 60_000);

  it('blame content wider than the screen, not the viewport, when a device-width page is shrunk to fit', async () => {
    const result = await phoneAudit('/shrink');
    const font = find(result, 'mobile-font-size');
    expect(font.details?.['zoom']).toBeLessThan(1);
    expect(font.status).toBe('fail');
    expect(font.message).not.toContain('viewport');
    expect(font.message).toMatch(/content \d+px wide does not fit the 393px screen/);
    const taps = find(result, 'a11y-touch-targets');
    expect(taps.status).toBe('fail');
    expect(taps.message).not.toContain('viewport');
    const width = find(result, 'mobile-horizontal-scroll');
    expect(width.status).toBe('fail');
    expect(width.message).toContain('#wide');
    expect(width.message).toContain('zooms out');
  }, 60_000);

  it('are not used in a crawl, which keeps the static checks', async () => {
    const result = await new Auditor({ measureCwv: true, mobileParity: true, categories: ['mobile'] }).auditWithCrawl(
      `${origin}/phone`,
      1,
      1
    );
    const font = find(result, 'mobile-font-size');
    expect(font.details?.['measured']).toBeUndefined();
  }, 60_000);
});

describe.skipIf(!available)('the phone layout of a rendered crawl', () => {
  const RULES = ['mobile-font-size', 'mobile-horizontal-scroll', 'a11y-touch-targets'];
  const crawl = (path: string, phoneLayout: boolean) =>
    new Auditor({ measureCwv: true, phoneLayout, externalLinks: { enabled: false }, categories: ['mobile', 'a11y', 'perf', 'js'], perHostDelayMs: 0, delayMs: 0 }).auditWithCrawl(`${origin}${path}`, 1, 1);

  it.each(Object.keys(PAGES))('%s reads what a phone render of its own reads', async (path) => {
    const inCrawl = await crawl(path, true);
    const single = await new Auditor({ measureCwv: true, mobileParity: true, externalLinks: { enabled: false }, categories: ['mobile', 'a11y'] }).audit(`${origin}${path}`);
    for (const ruleId of RULES) {
      const { status, message } = find(inCrawl, ruleId);
      expect({ ruleId, status, message }).toEqual({ ruleId, status: find(single, ruleId).status, message: find(single, ruleId).message });
    }
    expect(inCrawl.run?.phoneLayout).toBe(true);
  }, 120_000);

  it('waits for a menu that slides away at the new width', async () => {
    const gone = await crawl('/menu-slides', true);
    expect(find(gone, 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 1 } });
    expect(find(gone, 'mobile-font-size').status).toBe('pass');
    // One that stays on the phone is measured
    expect(find(await crawl('/menu-stays', true), 'a11y-touch-targets')).toMatchObject({ status: 'fail', details: { crowded: 2 } });
    // What never ends is not waited for
    expect(find(await crawl('/menu-endless', true), 'a11y-touch-targets')).toMatchObject({ status: 'pass', details: { checked: 1 } });
  }, 120_000);

  it('changes no other result, and is not read unless asked for', async () => {
    const [off, on] = [await crawl('/phone', false), await crawl('/phone', true)];
    for (const ruleId of RULES) expect(find(off, ruleId).details?.['measured']).toBeUndefined();
    for (const ruleId of RULES) expect(find(on, ruleId).details?.['measured']).toBe('phone-width render');
    const others = (result: AuditResult) =>
      allResults(result).filter((r) => !RULES.includes(r.ruleId)).map(({ ruleId, status }) => `${ruleId} ${status}`).sort();
    expect(others(on)).toEqual(others(off));
    expect(off.run?.phoneLayout).toBeUndefined();
  }, 120_000);
});
