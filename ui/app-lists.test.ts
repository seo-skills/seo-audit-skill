// @vitest-environment jsdom
/** The lists of an audit as a reader uses them: numbers that agree with their lists, and every way in and out of them */
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageLink } from '../src/site/page-links.js';
import type { PageRecord } from '../src/site/page-record.js';
import { listAuditLinks } from '../src/dashboard/links.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, saveLinkedAudit, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { hashUrl } from '../src/storage/utils/hash.js';
import { $, click, close, control, csvColumn, exported, failing, open, page, press, settle, text, type, until, useApp } from './test-app.js';
import { surfaces } from './test-desktop.js';

vi.mock('electron', async () => (await import('./test-desktop.js')).electron);

const SITE = 'https://shop.test/';
const RULE = 'core-title-length';
const NOTE = 'geo-llms-txt';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string, title: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100 + position,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});
const link = (url: string, type: PageLink['type'] = 'link'): PageLink => ({ url, internal: true, type, anchor: type === 'link' ? 'Words' : '', nofollow: false, sponsored: false, ugc: false, navigation: false });

// /moved has no link and is redirected; /variant names /target as its canonical; the others link to it, and the first to a page that is gone
const [TARGET, VARIANT, MOVED, GONE] = [`${SITE}target`, `${SITE}variant`, `${SITE}moved`, `${SITE}gone`];
const LONG = Array.from({ length: 247 }, (_, i) => `${SITE}catalogue/${i % 2 ? 'summer' : 'winter'}/a-name-that-is-longer-than-its-column-${String(i).padStart(3, '0')}-by-far`);
const URLS = [SITE, TARGET, VARIANT, MOVED, ...LONG];

let id: string;
beforeAll(() => {
  // A third fail it; the advisory check warns on two pages of three
  const outcomes = (status: 'fail' | 'warn', take: (i: number) => boolean) => URLS.map((pageUrl, i) => ({ pageUrl, status: take(i) ? status : ('pass' as const), message: 'What was seen' }));
  const result = makeAuditResult(SITE, { core: { [RULE]: outcomes('fail', (i) => i % 3 === 0) }, geo: { [NOTE]: outcomes('warn', (i) => i % 3 !== 0) } });
  for (const category of result.categoryResults) {
    if (category.categoryId !== 'geo') continue;
    for (const one of category.results) one.advisory = true;
    Object.assign(category, { passCount: 0, warnCount: 0, failCount: 0 });
  }
  ({ auditId: id } = saveAuditToDatabase(result, {
    db,
    // One pair with the same title is settled: the second names the first as its canonical
    pages: URLS.map((url, i) => ({ ...record(i, url, `Title ${Math.floor(i / 2)}`), ...(i === 5 && { canonical: URLS[4]!, indexability: 'canonicalised' as const }) })),
    links: {
      pages: new Map(URLS.map((url, i) => [i, url === MOVED ? [link(TARGET, 'redirect')] : url === VARIANT ? [link(TARGET), link(TARGET, 'canonical')] : url === TARGET ? [] : url === SITE ? [link(TARGET), link(GONE)] : [link(TARGET)]])),
      targets: [
        { url: TARGET, internal: true, page: 1, check: 'ok', status: 200, redirectsTo: null, reason: null },
        { url: GONE, internal: true, page: null, check: 'broken', status: 404, redirectsTo: null, reason: 'HTTP 404' },
      ],
    },
  }));
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.height = 5000;
  page.narrow = false;
});
afterEach(close);

/** An audit of its own, for what the first one is too small or too simple to have */
function audited(site: string, urls: readonly string[], fail: (url: string) => boolean = () => true, title = (url: string) => url): string {
  const outcomes = urls.map((pageUrl) => ({ pageUrl, status: fail(pageUrl) ? ('fail' as const) : ('pass' as const) }));
  return saveAuditToDatabase(makeAuditResult(site, { core: { [RULE]: outcomes } }), { db, pages: urls.map((url, i) => record(i, url, title(url))) }).auditId;
}
/** The whole-address choice, in the menu of the columns */
const wholeAddresses = async () => {
  await click(await until(() => [...document.querySelectorAll<HTMLElement>('#screen button')].find((one) => /^Columns/.test(one.textContent!))));
  return until(() => $<HTMLInputElement>('label[title^="Each address"] input'));
};
const move = async (name: 'Next' | 'Previous') => click(await until(() => control(name)));

const here = () => new URLSearchParams(window.location.search);
const at = (url: string, more = '') => `/audits/${id}/pages?page=${encodeURIComponent(url)}${more}`;
const tab = (label: string) => [...document.querySelectorAll<HTMLElement>('.panel-tab')].find((one) => one.firstElementChild!.textContent === label);
const countOf = (label: string) => tab(label)?.querySelector('.figure')?.textContent ?? null;
const said = () => text('.panel-content')!;
/** The links of a page and their number in the menu, which is a read of its own and can come after the list */
const linksListed = (label: 'Links in' | 'Links out') => until(() => $('.tbl-links') && countOf(label));
const enter = (field: HTMLInputElement, value: string) => {
  field.value = value;
  return field.form!.requestSubmit();
};

describe('links that are not links', () => {
  it('are in the number of the menu, of the list and of the sentence alike: links in', async () => {
    await open(at(TARGET, '&section=links-in'));
    await linksListed('Links in');
    const { counts, total } = listAuditLinks(db, id, TARGET, { direction: 'in' })!;
    expect(total).toBe(counts!.links + 2);
    expect(countOf('Links in')).toBe(String(total));
    expect(said()).toContain(`of ${total}`);
    expect(said()).toContain(`${counts!.links} links from ${counts!.pages} pages. 1 page names this one as its canonical. 1 URL redirects here. The list has all ${total}: ${counts!.links} links, 1 canonical and 1 redirect.`);
  });

  it('are in the number of the menu, of the list and of the sentence alike: links out', async () => {
    await open(at(VARIANT, '&section=links-out'));
    await linksListed('Links out');
    expect(countOf('Links out')).toBe('2');
    expect(document.querySelectorAll('.tbl-links tbody tr')).toHaveLength(2);
    expect(control('All 2')).toBeTruthy();
    expect(said()).toMatch(/1 link to 1 address: .* It names another address as its canonical\. The list has all 2: 1 link and 1 canonical\./);
  });

  it('are said where a page has no other', async () => {
    await open(at(MOVED, '&section=links-out'));
    await linksListed('Links out');
    expect(countOf('Links out')).toBe('1');
    expect(document.querySelectorAll('.tbl-links tbody tr')).toHaveLength(1);
    expect(said()).toContain('This page has no link to another page. Its own URL redirects.');
  });
});

describe('the page panel', () => {
  it('copies the address of what is on the screen, so the link opens the same page and section', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open(at(TARGET, '&section=links-in'));
    await click(await until(() => control('Copy link')));
    expect(writeText.mock.calls).toEqual([[window.location.href]]);
    const copied = new URL((writeText.mock.calls as unknown as string[][])[0]![0]!);
    expect([copied.pathname, copied.searchParams.get('page'), copied.searchParams.get('section')]).toEqual([`/audits/${id}/pages`, TARGET, 'links-in']);
  });

  it('is over the whole window of a phone, and nothing under it can be reached', async () => {
    page.narrow = true;
    await open(at(TARGET));
    const panel = await until(() => $('.page-panel'));
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect($('#screen')!.hasAttribute('inert')).toBe(true);
    await press('Escape');
    await until(() => !$('.page-panel'));
    expect($('#screen')!.hasAttribute('inert')).toBe(false);
    page.narrow = false;
    await open(at(TARGET));
    expect((await until(() => $('.page-panel'))).hasAttribute('aria-modal')).toBe(false);
    expect($('#screen')!.hasAttribute('inert')).toBe(false);
  });

  it('has the filters of its links behind a button where there is no room for them', async () => {
    await open(at(TARGET, '&section=links-in&l.rel=followed'));
    const button = await until(() => [...document.querySelectorAll<HTMLElement>('.panel-content button')].find((one) => one.textContent!.startsWith('Filters')));
    // The button is for a phone only; a wide window has the filters without it
    expect(button.className).toContain('md:hidden');
    expect(button.textContent).toBe('Filters1');
    const filters = button.nextElementSibling!;
    expect(filters.querySelectorAll('select').length).toBeGreaterThan(3);
    expect([filters.classList.contains('hidden'), filters.classList.contains('md:flex')]).toEqual([true, true]);
    await click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(filters.classList.contains('hidden')).toBe(false);
    await click(button);
    expect(filters.classList.contains('hidden')).toBe(true);
  });

  it('says in the overview what its list has beside links', async () => {
    await open(at(TARGET));
    const cell = await until(() => [...document.querySelectorAll('.panel-cells > div')].find((one) => one.firstElementChild!.textContent === 'Links in' && /\d/.test(one.textContent!)));
    expect(cell.querySelector('dd')!.textContent).toContain('+2 canonical or redirect');
    expect(countOf('Links in')).toBe(String(listAuditLinks(db, id, TARGET, { direction: 'in' })!.total));
  });

  it('starts the list of links over when it is filtered', async () => {
    await open(at(TARGET, '&section=links-in&l.from=100'));
    await until(() => said()?.includes('101–200 of'));
    const kind = $<HTMLSelectElement>('select[aria-label="Kind of link"]')!;
    await act(async () => {
      kind.value = 'canonical';
      kind.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until(() => said()?.includes('1 matches these filters'));
    // The one link there is, and not the empty place 100 rows further on
    expect([...document.querySelectorAll('.tbl-links tbody tr')].map((one) => one.textContent)).toEqual([expect.stringContaining('Canonical')]);
    expect(here().has('l.from')).toBe(false);
  });

  it('has the broken links of a page behind their tab', async () => {
    await open(at(SITE, '&section=links-out'));
    await until(() => $('.tbl-links'));
    const listed = () => [...document.querySelectorAll('.tbl-links tbody tr')].map((one) => one.lastElementChild!.textContent);
    expect(listed()).toHaveLength(2);
    await click(control('Broken 1')!);
    await until(() => listed().length === 1);
    expect(listed()).toEqual(['404 Broken']);
    expect(control('Broken 1')!.getAttribute('aria-pressed')).toBe('true');
    await click(control('All 2')!);
    await until(() => listed().length === 2);
  });

  it('saves the links it shows, not all of them', async () => {
    const label = 'Export CSV of these links';
    const { total } = listAuditLinks(db, id, TARGET, { direction: 'in' })!;
    await open(at(TARGET, '&section=links-in'));
    await until(() => $('.tbl-links'));
    // Every one of them, not the hundred on the screen
    expect(csvColumn(await exported(label), 'Source URL')).toHaveLength(total);
    await open(at(TARGET, '&section=links-in&l.type=canonical'));
    await until(() => said()?.includes('matches these filters'));
    expect(csvColumn(await exported(label), 'Source URL')).toEqual([VARIANT]);
  });

  it('does not count the links on a page that was not requested: they are not known, which is not none', async () => {
    const part = 'https://part.test/';
    const auditId = saveLinkedAudit(db, part);
    // No crawl stores this any more: a page with results, as older versions kept them, and no record of the page
    db.getDb().prepare('DELETE FROM audit_rules WHERE audit_id = (SELECT id FROM audits WHERE audit_id = ?)').run(auditId);
    db.getDb().prepare(`INSERT INTO audit_results (audit_id, category_id, rule_id, rule_name, page_url, page_url_hash, status, score, message)
      SELECT id, 'core', '${RULE}', 'Title', ?, ?, 'fail', 0, 'Was seen' FROM audits WHERE audit_id = ?`).run(`${part}gone`, hashUrl(`${part}gone`), auditId);
    await open(`/audits/${auditId}/pages?page=${encodeURIComponent(`${part}gone`)}&section=links-out`);
    await until(() => said()?.includes('did not request this URL'));
    await until(() => countOf('Links in'));
    expect([countOf('Links in'), countOf('Links out')]).toEqual(['2', null]);
  });

  it('brings the row of its page into view when it closes', async () => {
    const real = Element.prototype.scrollIntoView;
    const brought: Array<string | null> = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      brought.push(this.getAttribute('data-page'));
    };
    try {
      // Not opened from its row: from a link someone sent, whose list is at its top
      await open(at(LONG[60]!));
      await until(() => $('.page-panel') && $(`[data-page="${LONG[60]}"]`));
      brought.length = 0;
      await press('Escape');
      await until(() => !$('.page-panel'));
      await settle();
      expect(brought).toEqual([LONG[60]]);
    } finally {
      Element.prototype.scrollIntoView = real;
    }
  });

  it('opens at the issues from the pages of an issue, and at the overview from any other list', async () => {
    for (const [filter, section] of [[`?f=${encodeURIComponent(`issue=${RULE}`)}`, 'Issues'], ['', 'Overview']] as const) {
      await open(`/audits/${id}/pages${filter}`);
      await click(await until(() => $(`[data-page="${SITE}"]`)));
      // The page is known, and with it whether it has the issue
      await until(() => countOf('Issues'));
      expect($('.panel-tab[aria-current]')!.firstElementChild!.textContent).toBe(section);
    }
  });
});

describe('the page list', () => {
  it('marks the row whose page is open', async () => {
    await open(at(TARGET));
    await until(() => $('.tbl-pages tr[aria-current=true]'));
    expect([...document.querySelectorAll('.tbl-pages tr[aria-current=true] [data-page]')].map((one) => one.getAttribute('data-page'))).toEqual([TARGET]);
  });

  it('starts over when it is narrowed', async () => {
    await open(`/audits/${id}/pages?from=100`);
    await click(await until(() => control('View: All URLs')));
    await click([...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find((one) => !one.dataset.label!.startsWith('All'))!);
    expect([here().has('from'), here().has('view')]).toEqual([false, true]);
  });

  it('shows whole addresses on request, and keeps that in the address', async () => {
    await open(`/audits/${id}/pages`);
    await until(() => $('.tbl-pages'));
    const box = await wholeAddresses();
    expect($('.urls-whole')).toBeNull();
    await click(box);
    expect(here().get('wrap')).toBe('1');
    expect($('.urls-whole .tbl-pages')).not.toBeNull();
    expect($('.urls-whole .url-cut')).toBeNull();
    await click($<HTMLInputElement>('label[title^="Each address"] input')!);
    expect(here().has('wrap')).toBe(false);
  });

  it('stays where it is in the list when its addresses are written out', async () => {
    await open(`/audits/${id}/pages?from=100`);
    await until(() => text('#screen')!.includes('101–200 of 251'));
    await click(await wholeAddresses());
    await until(() => $('.urls-whole'));
    expect(here().get('from')).toBe('100');
    expect(text('#screen')).toContain('101–200 of 251');
  });

  it('can be opened at any of its pages by the number', async () => {
    await open(`/audits/${id}/pages`);
    const field = () => $<HTMLInputElement>('#screen input[name=page]');
    expect((await until(field)).getAttribute('aria-label')).toBe('Page, of 3');
    const go = async (value: string) => {
      await act(async () => enter(field()!, value));
      await settle();
    };
    await go('3');
    await until(() => text('#screen')!.includes('201–251 of 251'));
    expect(here().get('from')).toBe('200');
    expect(field()!.value).toBe('3');
    // Past the end is the end, before the start is the start, and no number is nowhere
    await go('99');
    expect(here().get('from')).toBe('200');
    await go('x');
    expect([here().get('from'), field()!.value]).toEqual(['200', '3']);
    await go('0');
    await until(() => text('#screen')!.includes('1–100 of 251'));
    expect(here().has('from')).toBe(false);
    // Already at the start: the field does not keep a page there is none of
    await go('0');
    expect([here().has('from'), field()!.value]).toEqual([false, '1']);
  });

  describe('a number typed in the field for the page', () => {
    const field = () => $<HTMLInputElement>('#screen input[name=page]')!;
    const write = async (value: string) => {
      await act(async () => field().focus());
      field().value = value;
    };
    const start = async () => {
      await open(`/audits/${id}/pages?from=100`);
      await until(() => text('#screen')!.includes('101–200 of 251'));
    };

    it.each<[string, () => unknown]>([
      ['Enter', () => act(async () => field().form!.requestSubmit())],
      ['Tab', () => press('Tab')],
      ['"Done" on the keys of a phone', () => act(async () => field().blur())],
      ['a press on nothing', () => click($('#screen')!)],
      ['a press on words', () => click($('#screen .pager-range')!)],
    ])('is gone to on %s', async (_what, leave) => {
      await start();
      await write('3');
      await leave();
      await until(() => text('#screen')!.includes('201–251 of 251'));
      expect([here().get('from'), field().value]).toEqual(['200', '3']);
    });

    it('stays the page it was when it is no number', async () => {
      await start();
      await write('x');
      await act(async () => field().blur());
      expect([here().get('from'), field().value]).toEqual(['100', '2']);
    });

    // Where the press is what was wanted: the list is moved by it or not at all, and never by the number too
    it.each<[string, () => HTMLElement | undefined | null, () => unknown]>([
      ['a row', () => $('.tbl-pages tbody tr:nth-child(4) .cursor-pointer, .tbl-pages tbody tr.cursor-pointer:nth-child(4)'), () => $('.page-panel')],
      ['a choice of the bar', () => control('Depth'), () => here().get('bar') === 'depth'],
      ['a link', () => $(`#screen a[data-page], #screen [data-page]`), () => $('.page-panel')],
      ['a button', () => [...document.querySelectorAll<HTMLElement>('#screen button')].find((one) => /^Columns/.test(one.textContent!)), () => $('[aria-expanded=true]')],
    ])('is let go of by a press on %s, in Chrome and in Safari', async (_what, target, done) => {
      for (const safari of [false, true]) {
        await start();
        await write('3');
        await click((await until(target)) as HTMLElement, { safari });
        await until(done);
        await settle();
        expect([text('#screen')!.includes('101–200 of 251'), here().get('from'), field().value]).toEqual([true, '100', '2']);
        close();
        localStorage.clear();
      }
    });

    it.each([['a label', ''], ['a checkbox', ' input']])('is let go of by a press on %s, in Chrome and in Safari', async (_what, part) => {
      const site = `https://${part ? 'box' : 'label'}.test/`;
      const urls = Array.from({ length: 260 }, (_, i) => (i ? `${site}p${i}` : site));
      const { auditId } = saveAuditToDatabase(makeAuditResult(site, { core: { [RULE]: [{ pageUrl: site, status: 'fail' as const }] } }), {
        db,
        pages: urls.map((url, i) => record(i, url, url)),
        // The start page links to itself too, which is a choice beside the filters of its links
        links: { pages: new Map(urls.map((_, i) => [i, [link(site)]])), targets: [{ url: site, internal: true, page: 0, check: 'ok', status: 200, redirectsTo: null, reason: null }] },
      });
      const typed = () => $<HTMLInputElement>('.panel-content input[name=page]')!;
      const itself = () => [...document.querySelectorAll<HTMLElement>('.panel-content label')].find((one) => one.textContent!.includes('to itself'));
      for (const safari of [false, true]) {
        await open(`/audits/${auditId}/pages?page=${encodeURIComponent(site)}&section=links-in&l.from=100`);
        const target = await until(itself);
        await until(typed);
        await act(async () => typed().focus());
        typed().value = '3';
        await click((part ? target.querySelector<HTMLElement>(part.trim()) : target)!, { safari });
        await until(() => here().get('l.self') === '1');
        await settle();
        // The choice starts the list over; the number typed went nowhere
        expect([here().has('l.from'), typed().value]).toEqual([false, '1']);
        close();
      }
    });

    it('is let go of by Next and Previous, which count from the page on the screen', async () => {
      for (const safari of [false, true]) {
        await start();
        await write('3');
        await click(control('Previous')!, { safari });
        await until(() => text('#screen')!.includes('1–100 of 251'));
        expect([here().has('from'), field().value]).toEqual([false, '1']);
        await write('3');
        await click(control('Next')!, { safari });
        await until(() => text('#screen')!.includes('101–200 of 251'));
        expect(field().value).toBe('2');
      }
    });

    it('is not gone to later when a press did not take the focus out of the field', async () => {
      await start();
      await write('3');
      // As a screen reader presses: a click, and nothing before it
      await act(async () => control('Report')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
      expect(field().value).toBe('2');
      await act(async () => field().blur());
      expect(here().get('from')).toBe('100');
    });

    it('is still being typed when another window comes to the front', async () => {
      await start();
      await write('3');
      await act(async () => void field().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
      expect([here().get('from'), field().value, document.activeElement === field()]).toEqual(['100', '3', true]);
    });

    it('replaces the one that is there: the press that enters the field selects it, the next one places the cursor', async () => {
      await start();
      const up = async () => {
        const event = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
        await act(async () => void field().dispatchEvent(event));
        return event.defaultPrevented;
      };
      await act(async () => field().focus());
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, 1]);
      // Safari drops the selection when the first press ends, unless it is told not to
      expect([await up(), await up()]).toEqual([true, false]);
      await act(async () => field().blur());
      await act(async () => field().focus());
      await press('ArrowRight', field());
      expect(await up()).toBe(false);
    });
  });
});

describe('on a phone', () => {
  it('a menu whose button stands at the edge it opens towards is moved into the window', async () => {
    // jsdom has no sizes: a menu 261px wide that ends where its button does, 127px from the left
    const sizes = { offsetWidth: 261, offsetLeft: -150 };
    const old = Object.fromEntries(Object.keys(sizes).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!]));
    for (const [name, value] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, name, { get: () => value, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 390, configurable: true });
    try {
      await open(`/audits/${id}/history`);
      await click(await until(() => control('Export CSV of these checks, audit by audit')));
      expect($('[role=menu]')!.style.translate).toMatch(/^158px( 0(px)?)?$/);
    } finally {
      for (const [name, descriptor] of Object.entries(old)) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      delete (document.documentElement as { clientWidth?: number }).clientWidth;
    }
  });

  it('the shape of a report that is still read is no wider than the window', async () => {
    failing.path = null;
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    try {
      await open(`/audits/${id}`);
      const shape = await until(() => $('[aria-label="Loading the audit"]'));
      // What is as wide as it says may shrink, and so may the grid cell around it, which would grow to its content
      for (const bar of shape.querySelectorAll<HTMLElement>('[class*="w-["], .w-80, .w-96')) expect(bar.className).toContain('max-w-full');
      for (const cell of shape.querySelectorAll('.grid > div')) expect(cell.classList.contains('min-w-0')).toBe(true);
    } finally {
      vi.stubGlobal('fetch', real);
    }
  });
});

describe('the other views', () => {
  it('lead from a check by folder to all its pages', async () => {
    await open(`/audits/${id}/folders?check=${RULE}`);
    const all = await until(() => control('All 84 pages'));
    expect(new URL(all.getAttribute('href')!, SITE).searchParams.getAll('f')).toEqual([`issue=${RULE}`]);
    await click(all);
    await until(() => text('#screen')?.includes('84 pages of 251'));
  });

  it('say how much of the fails and warnings of a folder is advisory', async () => {
    await open(`/audits/${id}/folders`);
    const row = await until(() => [...document.querySelectorAll('#folder-table tbody tr')].find((one) => one.textContent!.startsWith('shop.test')));
    expect([...row.querySelectorAll('td.num')].slice(-2).map((one) => one.textContent)).toEqual(['84', '167']);
    // The checks are a read of their own, which can come after the folders
    await until(() => text('#screen')!.includes('Advisory checks, which are never scored, are counted too: 0 of the fails and 167 of the warnings are theirs.'));
    await open(`/audits/${id}/folders?category=core`);
    await until(() => $('#folder-table') && text('#screen')!.includes('Every check of Core is counted.'));
    expect(text('#screen')).not.toContain('Advisory checks');
  });

  it('keep the open group of duplicates in the address, and start over when they are filtered', async () => {
    await open(`/audits/${id}/duplicates?from=50`);
    const group = await until(() => $('#groups [aria-expanded=false]'));
    await click(group);
    const opened = here().get('open');
    expect(opened).toBeTruthy();
    await until(() => $('#groups [aria-expanded=true]'));
    expect(here().get('from')).toBe('50');
    // The link opens the same group
    await open(`/audits/${id}/duplicates?from=50&open=${encodeURIComponent(opened!)}`);
    await until(() => $('#groups [aria-expanded=true]'));
    await click(await until(() => [...document.querySelectorAll<HTMLElement>('[aria-label="What is the same"] button')].find((one) => one.textContent!.startsWith('Same title'))));
    expect([here().get('kind'), here().has('from'), here().has('open')]).toEqual(['title', false, false]);
  });

  it('go through more folders and more groups than one page holds', async () => {
    const hosts = Array.from({ length: 60 }, (_, i) => `https://h${String(i).padStart(2, '0')}.wide.test/`);
    const wide = audited(hosts[0]!, hosts);
    await open(`/audits/${wide}/folders?sort=name`);
    await until(() => text('#screen')!.includes('1–50 of 60'));
    await move('Next');
    await until(() => text('#screen')!.includes('51–60 of 60'));
    expect([...document.querySelectorAll('#folder-table tbody tr')].map((one) => one.querySelector('a')!.textContent)).toEqual(hosts.slice(50).map((url) => new URL(url).host));
    expect(here().get('from')).toBe('50');

    const groups = () => [...document.querySelectorAll('#groups [aria-expanded]')].map((one) => one.textContent);
    await open(`/audits/${id}/duplicates?kind=title`);
    await until(() => text('#screen')!.includes('1–50 of 125'));
    const first = groups();
    await move('Next');
    await until(() => text('#screen')!.includes('51–100 of 125') && groups()[0] !== first[0]);
    expect(groups()).toHaveLength(50);
    expect(groups().filter((one) => first.includes(one))).toEqual([]);
    expect(here().get('from')).toBe('50');
  });

  it('keep the groups of the state that is chosen', async () => {
    await open(`/audits/${id}/duplicates?kind=title`);
    await until(() => text('#screen')!.includes('125 groups'));
    const state = (name: string) => [...document.querySelectorAll<HTMLElement>('[role=group][aria-label=State] button')].find((one) => one.textContent!.startsWith(name))!;
    await click(state('Settled by a canonical'));
    await until(() => text('#screen')!.includes('1 group'));
    expect([...document.querySelectorAll('#groups [aria-expanded]')].map((one) => one.textContent)).toEqual([expect.stringContaining('Title 2')]);
    expect(state('Settled by a canonical').getAttribute('aria-pressed')).toBe('true');
    await click(state('Open'));
    await until(() => text('#screen')!.includes('124 groups'));
  });
});

describe('the history of issues', () => {
  const [ALL, ONE] = ['Export CSV of these checks, audit by audit', 'Export CSV of this check, audit by audit'];
  const checks = () => [...document.querySelectorAll('#history-table tbody tr td:first-child .figure')].map((one) => one.textContent!.split(' ')[0]!).sort();
  it.each([
    ['nothing', '', [RULE, NOTE]],
    ['a category', '?category=geo', [NOTE]],
    ['a search', '?q=title', [RULE]],
    ['a search within a category', '?category=core&q=length', [RULE]],
  ])('is saved as it is narrowed by %s, in the browser and in the desktop app', async (_by, narrowed, expected) => {
    for (const [, save] of surfaces(db)) {
      await open(`/audits/${id}/history${narrowed}`);
      await until(() => $('#history-table'));
      expect(checks()).toEqual(expected);
      expect(csvColumn(await save(ALL), 'Rule ID').sort()).toEqual(expected);
    }
  });

  it('is saved for the one check that is open, in the browser and in the desktop app', async () => {
    for (const [, save] of surfaces(db)) {
      await open(`/audits/${id}/history?check=${RULE}`);
      await until(() => $('[aria-label=Chart]'));
      expect(csvColumn(await save(ONE), 'Rule ID')).toEqual([RULE]);
    }
  });

  it('has nothing to save when no check matches', async () => {
    await open(`/audits/${id}/history?q=no-such-check`);
    await until(() => text('#screen')!.includes('No check matches.'));
    await click(control(ALL)!);
    const items = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    expect(items.map((item) => item.disabled)).toEqual([true, true, true]);
    // The list has something again, and so has the file
    await press('Escape');
    await click(control('Show every check')!);
    expect(csvColumn(await exported(ALL), 'Rule ID')).toHaveLength(2);
  });

  it('shows the matches of a search from the first, wherever the list was', async () => {
    await open(`/audits/${id}/history?from=1`);
    await until(() => $('#history-table'));
    expect(checks()).toHaveLength(1);
    // Both ids have a hyphen, so the search leaves both
    await type($<HTMLInputElement>('#screen [type=search]')!, '-');
    await until(() => here().get('q') === '-');
    expect(checks()).toEqual([RULE, NOTE]);
    expect(here().has('from')).toBe(false);
  });

  it('goes back 50 audits on request, on the screen and in the file', async () => {
    const old = 'https://old.test/';
    const runs = Array.from({ length: 12 }, (_, i) => {
      const auditId = audited(old, [old, `${old}a`]);
      db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-11-${String(i + 10)}T10:00:00.000Z`, auditId);
      return auditId;
    });
    await open(`/audits/${runs.at(-1)}/history`);
    await until(() => text('#screen')!.includes('in the last 10 audits'));
    expect(csvColumn(await exported(ALL), 'Audit')).toEqual(runs.slice(2).reverse());
    await click(control('Last 50')!);
    await until(() => text('#screen')!.includes('in the last 12 audits'));
    expect(here().get('audits')).toBe('50');
    expect(csvColumn(await exported(ALL), 'Audit')).toEqual([...runs].reverse());
  });
});

describe('a comparison with a crawl that went further', () => {
  const site = 'https://grown.test/';
  const urls = [site, `${site}about`];
  const more = Array.from({ length: 25 }, (_, i) => `${site}new-${String(i).padStart(2, '0')}`);
  let pair: string;
  beforeAll(() => {
    // An issue that appeared: on its own it is listed after new URLs
    const before = audited(site, urls, () => false);
    pair = `${audited(site, [...urls, ...more], (url) => url.endsWith('about'))}/${before}`;
  });
  const LABEL = 'Export these pages';
  const pages = () => [...document.querySelectorAll('#changed-pages-table [data-page]')].map((one) => one.getAttribute('data-page'));

  it('lists what changed before the URLs that are only new, and saves it in that order', async () => {
    await open(`/compare/${pair}`);
    await until(() => pages().length === 26);
    expect(pages()[0]).toBe(`${site}about`);
    expect(csvColumn(await exported(LABEL), 'URL')).toEqual(pages());
  });

  it('leaves the new ones out of the file when they are left out of the list', async () => {
    await open(`/compare/${pair}`);
    await click(await until(() => control('Leave them out')));
    await until(() => pages().length === 1);
    expect(csvColumn(await exported(LABEL), 'URL')).toEqual([`${site}about`]);
  });
});

it('the report counts its checks once on the tabs, says their pages in one sentence, and again on each closed category', async () => {
  await open(`/audits/${id}#all-checks`);
  const tabs = await until(() => $('[aria-label="Filter checks"]'));
  const read = () => [...tabs.children].map((one) => one.textContent!.replace(/\s+/g, ' ').trim());
  expect(read()).toEqual(['All 2', 'Fails 1', 'Warnings 0', 'Passes 0', 'Advisory 1']);
  const said = '1 check fails, 84 times in total across 251 pages.';
  expect(text('#screen')).toContain(said);
  const core = $('#category-core > button')!;
  expect(core.getAttribute('aria-expanded')).toBe('false');
  expect(core.textContent).toContain('Page by page: 84 fails · 0 warnings · 167 passes');
  // The tabs count what a search finds, and so does the sentence
  await open(`/audits/${id}?find=title#all-checks`);
  await until(() => $('[aria-label="Filter checks"]')?.textContent.includes('All 1'));
  expect(text('#screen')).toContain(said);
  await open(`/audits/${id}?find=llms#all-checks`);
  await until(() => $('[aria-label="Filter checks"]')?.textContent.includes('Fails 0'));
  expect(text('#screen')).not.toContain('in total across');
});
