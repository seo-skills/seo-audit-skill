// @vitest-environment jsdom
/** The app as a reader uses it: keys, focus, Back, and numbers that agree from one place to the next */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HtmlRecorder } from '../src/storage/html-recorder.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { PageLink } from '../src/site/page-links.js';
import type { PageRecord } from '../src/site/page-record.js';
import { listAuditLinks } from '../src/dashboard/links.js';
import { formatDate } from './lib/format.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, back, click, close, control, failing, forward, open, page, press, settle, text, until, useApp, inMenu } from './test-app.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: `Page ${position}`, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100 + position,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});
const link = (url: string, anchor: string): PageLink => ({ url, internal: true, type: 'link', anchor, nofollow: false, sponsored: false, ugc: false, navigation: false });

/** 105 pages, each with three links to /a: more than one slice of the list, and more links than pages */
function crawl(day: number, extra: string[], html: (url: string) => string, status: 'completed' | 'interrupted' = 'completed', count = 104): string {
  const urls = [SITE, `${SITE}a`, ...extra, ...Array.from({ length: count - 2 }, (_, i) => `${SITE}p${String(i).padStart(3, '0')}`)].slice(0, count === 0 ? 0 : undefined);
  const outcomes = (rule: string) => urls.map((pageUrl, i) => ({ pageUrl, status: i % 3 ? ('fail' as const) : ('pass' as const), message: `${rule} said ${i}` }));
  const result = makeAuditResult(SITE, count === 0 ? {} : { core: { 'core-title-length': outcomes('length'), 'core-h1-present': outcomes('h1') }, links: { 'links-depth': outcomes('depth') } });
  const { auditId } = saveAuditToDatabase(result, {
    db,
    pages: urls.map((url, i) => record(i, url)),
    links: {
      pages: new Map(urls.map((url, i) => [i, url === `${SITE}a` ? [] : [link(`${SITE}a`, 'One'), link(`${SITE}a`, 'Two'), link(`${SITE}a`, 'Three')]])),
      targets: count === 0 ? [] : [{ url: `${SITE}a`, internal: true, page: 1, check: 'ok', status: 200, redirectsTo: null, reason: null }],
    },
  });
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: false, crawlsPerSite: 9, maxBytes: 1024 ** 3 }, { auditId, url: SITE, crawl: true })!;
  for (const url of urls) recorder.add(url, () => ({ source: html(url) }));
  recorder.finish();
  db.getDb().prepare('UPDATE audits SET started_at = ?, status = ?, pages_audited = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, status, urls.length, auditId);
  return auditId;
}

/** 1,200 paragraphs, three of them changed: the last is far below what is drawn */
const paragraphs = (version: string) => Array.from({ length: 1200 }, (_, i) => `<p>Paragraph ${i}${[5, 600, 1190].includes(i) ? ` is ${version}` : ''}</p>`).join('');
let first: string;
let second: string;
let empty: string;
beforeAll(() => {
  first = crawl(1, [`${SITE}leaving`], () => paragraphs('old'));
  second = crawl(2, [`${SITE}fresh`], () => paragraphs('new'));
  empty = crawl(3, [], () => '', 'interrupted', 0);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.height = 5000;
  page.narrow = false;
  failing.path = null;
});
afterEach(close);

const list = (more = '') => `/audits/${second}/pages${more}`;
const at = (url: string, more = '') => list(`?page=${encodeURIComponent(url)}${more}`);
const row = (url: string) => $(`[data-page="${url}"]`);
const panel = () => $('.page-panel');
const tab = (label: string) => [...document.querySelectorAll<HTMLElement>('.panel-tab')].find((one) => one.firstElementChild!.textContent === label);
const countOf = (label: string) => tab(label)?.querySelector('.figure')?.textContent ?? null;

describe('the page panel', () => {
  it('closes on Escape, and the row it was opened from has the focus again', async () => {
    await open(list());
    await click(await until(() => row(`${SITE}p003`)));
    await until(panel);
    expect(panel()!.contains(document.activeElement)).toBe(true);
    await press('Escape');
    await until(() => !panel());
    await settle();
    expect(document.activeElement).toBe(row(`${SITE}p003`));
  });

  it('returns the focus to the page the reader stepped to, not to the one it was opened at', async () => {
    await open(list());
    await click(await until(() => row(`${SITE}p003`)));
    await click(await until(() => panel() && control('Next page')));
    await until(() => text('#panel-title') === 'Page 7');
    await press('Escape');
    await until(() => !panel());
    await settle();
    expect(document.activeElement).toBe(row(`${SITE}p004`));
  });

  it('leaves Escape to a menu that is open, and to a search with text in it', async () => {
    await open(at(`${SITE}a`, '&section=links-in&l.q=page'));
    const field = await until(() => $<HTMLInputElement>('.panel-content [type=search]'));
    field.focus();
    await press('Escape');
    expect(panel()).not.toBeNull();
    await click(await until(() => control('Export CSV of these links')));
    await press('Escape');
    expect(panel()).not.toBeNull();
    expect($('[role=menu]')).toBeNull();
  });

  it('remembers that it was expanded, for the next page and the next visit', async () => {
    await open(at(`${SITE}a`));
    await until(panel);
    expect(panel()!.dataset.expanded).toBeUndefined();
    await click(control('Expand to the whole window')!);
    expect(panel()!.dataset.expanded).toBe('true');
    // Covered by it, the list is out of reach
    expect($('#screen')!.hasAttribute('inert')).toBe(true);
    await open(at(`${SITE}p001`));
    await until(panel);
    expect(panel()!.dataset.expanded).toBe('true');
    await click(control('Expand to the whole window')!);
    expect($('#screen')!.hasAttribute('inert')).toBe(false);
    await open(at(`${SITE}a`));
    await until(panel);
    expect(panel()!.dataset.expanded).toBeUndefined();
  });

  it('counts in its menu what the sections list', async () => {
    await open(at(`${SITE}a`));
    await until(() => countOf('Links in'));
    const { counts, total } = listAuditLinks(db, second, `${SITE}a`, { direction: 'in' })!;
    // Three links from each page, so the two numbers cannot be taken for each other
    expect(counts!.links).toBe(counts!.pages * 3);
    expect(countOf('Links in')).toBe(String(counts!.links));
    const cell = [...document.querySelectorAll('.panel-cells > div')].find((one) => one.firstElementChild!.textContent === 'Links in')!;
    expect(cell.querySelector('dd')!.textContent).toContain(`${counts!.links} from ${counts!.pages} pages`);
    await click($('#page-facts summary')!);
    await until(() => $('[aria-label="The page"]'));
    expect($('.panel-content')!.textContent).toContain(`${counts!.links} links from ${counts!.pages} pages.`);

    await click(tab('Links in')!);
    await until(() => $('.tbl-links'));
    expect($('.panel-content')!.textContent).toContain(`${counts!.links} links from ${counts!.pages} pages.`);
    expect($('.panel-content')!.textContent).toContain(`of ${total}`);
    expect(countOf('Links in')).toBe(String(total));

    await click(tab('Issues')!);
    const issues = countOf('Issues');
    await until(() => text('.panel-content')?.includes('core-h1-present'));
    expect(String([...new Set($('.panel-content')!.innerHTML.match(/core-title-length|core-h1-present|links-depth/g))].length)).toBe(issues);
  });

  it('goes through the list in its own order, over the end of a slice', async () => {
    await open(list('?q=p0&sort=-url'));
    await click(await until(() => row(`${SITE}p098`)));
    await until(() => text('.panel-actions')?.includes('2 of 100'));
    await click(control('Next page')!);
    await until(() => $('.panel-title a')?.getAttribute('href') === `${SITE}p097`);
    await click(control('Previous page')!);
    await click(control('Previous page')!);
    await until(() => $('.panel-title a')?.getAttribute('href') === `${SITE}p099`);
    expect(control('Previous page')!.getAttribute('aria-disabled')).toBe('true');
    // The whole list has two slices: next at the end of one is the start of the other
    await open(list('?sort=url'));
    const last = await until(() => [...document.querySelectorAll<HTMLElement>('[data-page]')].at(99));
    await click(last);
    const beyond = await until(() => (control('Next page')?.getAttribute('aria-disabled') === 'true' ? undefined : control('Next page')));
    await click(beyond);
    // The panel can know its place before the list behind it has its next slice
    await until(() => text('.panel-actions')?.includes('101 of 105') && row(`${SITE}p099`) && !row(last.dataset.page!));
  });
});

describe('a page only one of the audits has', () => {
  const said = () => text('.panel-content')!;
  it('is new, and has no changes to count', async () => {
    await open(at(`${SITE}fresh`));
    await until(() => said()?.includes('New in this audit'));
    expect(said()).toContain('There is nothing to compare it with');
    expect(said()).not.toMatch(/All \d+ changes|HTML of both audits/);
    await until(() => countOf('Links out'));
    expect(countOf('Changes')).toBeNull();

    await click(tab('Changes')!);
    await until(() => said().includes('What this audit found on it'));
    expect(said()).toContain('New in this audit');
    expect(said()).toMatch(/core-title-length|core-h1-present/);
    expect(said()).not.toContain('→ Fails');

    await click(tab('Source')!);
    await until(() => said().includes('Paragraph 1'));
    expect(said()).toContain('it is new, or that audit did not reach it');
  });

  it('is missing from the later audit when it is looked at from the earlier one', async () => {
    await open(`/audits/${first}/pages?page=${encodeURIComponent(`${SITE}leaving`)}&against=${second}`);
    await until(() => said()?.includes('Not in the later audit'));
    expect(countOf('Changes')).toBeNull();
    await click(tab('Source')!);
    await until(() => said().includes('Paragraph 1'));
    expect(said()).toContain('it is gone, or that audit did not reach it');
  });

  it('says so in a comparison too', async () => {
    await open(`/compare/${second}/${first}?page=${encodeURIComponent(`${SITE}leaving`)}`);
    await until(() => said()?.includes('What the other audit found on it'));
    expect(said()).toContain('Not in this audit');
    expect(countOf('Changes')).toBeNull();
  });

  it('is an ordinary page when both have it', async () => {
    await open(at(`${SITE}a`));
    await until(() => countOf('Changes'));
    expect(said()).not.toMatch(/New in this audit|Not in the/);
  });
});

describe('the source viewer', () => {
  const now = () => $('.src-row.is-now')?.textContent ?? '';
  it('goes to the next and the previous change with n and p, also to one that is not drawn yet', async () => {
    await open(at(`${SITE}a`, `&section=source&against=${first}`));
    await until(() => now().includes('Paragraph 5 is'));
    // The whole page, so the changes further down are outside the rows that are drawn
    await click(await until(() => control('Show the whole page')));
    await until(() => document.querySelectorAll('.src-row').length > 20);
    const drawn = (n: number) => [...document.querySelectorAll('.src-row')].some((one) => one.textContent!.includes(`Paragraph ${n} is`));
    expect(drawn(600)).toBe(false);
    await press('n');
    await until(() => drawn(600));
    expect(now()).toContain('Paragraph 600 is');
    expect(text('.src-tools')).toContain('2 of 3');
    await press('n');
    await until(() => now().includes('Paragraph 1190 is'));
    expect(drawn(600)).toBe(false);
    await press('p');
    await until(() => now().includes('Paragraph 600 is'));
    // Around the end
    await press('p');
    await press('p');
    await until(() => now().includes('Paragraph 1190 is'));
  });

  it('opens a fold on the way, and leaves the letters to a field that is written in', async () => {
    await open(at(`${SITE}a`, `&section=source&against=${first}`));
    await until(() => now().includes('Paragraph 5 is'));
    const field = $<HTMLInputElement>('.src-search input')!;
    field.focus();
    await press('n');
    expect(now()).toContain('Paragraph 5 is');
    field.blur();
    await press('/');
    expect(document.activeElement).toBe(field);
    field.blur();
    await press('n');
    await until(() => now().includes('Paragraph 600 is'));
  });
});

describe('Back', () => {
  /** The page list, scrolled that far and left for the report */
  async function leftAt(top: number) {
    await open(list());
    await until(() => row(`${SITE}p050`));
    window.scrollTo({ top });
    // As long as the last return takes to let go of the scroll
    await settle();
    await click(await until(() => inMenu('Report')));
    await until(() => $('#fix-queue'));
  }
  /** Something that was read apart is on the screen */
  const comes = async () => {
    $('#screen')!.append(document.createElement('div'));
    await settle();
  };

  it('returns to where the list was left: its filter, how far it was scrolled, and the row', async () => {
    await open(list('?q=p0&sort=-word_count'));
    const link = await until(() => row(`${SITE}p050`));
    window.scrollTo({ top: 1700 });
    link.focus();
    await click(await until(() => inMenu('Report')));
    await until(() => $('#fix-queue'));
    expect(window.scrollY).toBe(0);
    await back();
    await until(() => row(`${SITE}p050`));
    await until(() => window.scrollY === 1700);
    expect($<HTMLInputElement>('#screen [type=search]')!.value).toBe('p0');
    expect($('[aria-sort=descending]')!.textContent).toContain('Words');
  });

  it('waits for a page that is still too short, and lets go when the reader acts', async () => {
    await open(list());
    await until(() => row(`${SITE}p050`));
    window.scrollTo({ top: 3000 });
    await click(await until(() => inMenu('Report')));
    await until(() => $('#fix-queue'));
    page.height = 1000;
    await back();
    await until(() => row(`${SITE}p050`));
    expect(window.scrollY).toBe(200);
    page.height = 5000;
    // Something else on the screen came: the document is as high as it was
    $('#screen')!.append(document.createElement('div'));
    await until(() => window.scrollY === 3000);
  });

  it('holds the place while what is read apart comes in above it, and lets go of a scroll that is not its own', async () => {
    await open(list());
    await until(() => row(`${SITE}p050`));
    window.scrollTo({ top: 1700 });
    await click(await until(() => inMenu('Report')));
    await until(() => $('#fix-queue'));
    await back();
    await until(() => window.scrollY === 1700);
    /** 157px come in above the place, late. As Chrome does it: what is on the screen stays there, unless the page asked for no anchor. */
    const grow = async () => {
      if (document.documentElement.style.overflowAnchor !== 'none') window.scrollTo({ top: window.scrollY + 157 });
      page.height += 157;
      $('#screen')!.append(document.createElement('div'));
      await settle();
    };
    await grow();
    await grow();
    expect(window.scrollY).toBe(1700);
    // The browser's own find moves the page without a key, a wheel or a press that is seen here
    window.scrollTo({ top: 400 });
    await grow();
    expect(document.documentElement.style.overflowAnchor).toBe('');
    // Back in the browser's hands, which keeps what is on the screen
    expect(window.scrollY).toBe(557);
  });

  it('takes a page that got shorter for what it is, and not for a reader who scrolled', async () => {
    await leftAt(1700);
    await back();
    await until(() => window.scrollY === 1700);
    // The browser scrolls a page back to its new end by itself
    page.height = 1500;
    window.scrollTo({ top: 1700 });
    expect(window.scrollY).toBe(700);
    page.height = 5000;
    await comes();
    expect(window.scrollY).toBe(1700);
  });

  it.each(['wheel', 'touchstart', 'keydown', 'pointerdown'])('leaves the page to the reader from the first %s on', async (kind) => {
    await leftAt(3000);
    // Too short yet for the place that was left, and to be scrolled much
    page.height = 1000;
    await back();
    await until(() => row(`${SITE}p050`));
    expect(window.scrollY).toBe(200);
    window.dispatchEvent(new Event(kind));
    page.height = 5000;
    await comes();
    expect(window.scrollY).toBe(200);
  });

  it('holds the place for a few seconds, not for as long as the reader looks at it', async () => {
    await leftAt(1700);
    // A second passes in 25 ms
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms = 0) => real(run, ms < 1000 ? ms : ms / 40)) as never);
    try {
      await back();
      await until(() => window.scrollY === 1700);
      await settle(200);
    } finally {
      vi.restoreAllMocks();
    }
    // What comes in now moves the page as on any other: the browser keeps what is on the screen
    expect(document.documentElement.style.overflowAnchor).toBe('');
    window.scrollTo({ top: 1857 });
    page.height += 157;
    await comes();
    expect(window.scrollY).toBe(1857);
  });

  describe('to a page that is not as high as it was above the place', () => {
    /** What stands above the list, which a comparison that is read apart adds to */
    let above = 0;
    const real = Element.prototype.getBoundingClientRect;
    beforeEach(() => {
      above = 300;
      Element.prototype.getBoundingClientRect = function (this: Element) {
        const index = [...document.querySelectorAll('[data-page]')].indexOf(this);
        if (index < 0) return new DOMRect();
        return new DOMRect(0, above + index * 40 - window.scrollY, 200, 20);
      };
    });
    afterEach(() => void (Element.prototype.getBoundingClientRect = real));
    const topOf = (url: string) => row(url)!.getBoundingClientRect().top;

    it('shows what was being looked at where it was, at once and while more comes in', async () => {
      await leftAt(1700);
      // It was left before what comes in above it had come
      above += 100;
      await back();
      await until(() => $('[data-page]'));
      // The 36th row was at the top of the window
      const url = [...document.querySelectorAll('[data-page]')][(1700 - 300) / 40]!.getAttribute('data-page')!;
      expect([topOf(url), window.scrollY]).toEqual([0, 1800]);
      for (const more of [157, 44]) {
        above += more;
        await comes();
        expect([topOf(url), window.scrollY]).toEqual([0, 1400 + above]);
      }
      // And not against a reader who scrolls
      window.scrollTo({ top: 500 });
      above += 20;
      await comes();
      expect(window.scrollY).toBe(500);
    });

    // The harness calls the listeners of `popstate` as Chrome does: the router's could come first, and its screen with it
    it('does so for a screen that was left with the browser\'s own Back and Forward, too', async () => {
      await open(`/audits/${second}`);
      await click(await until(() => inMenu('All pages')));
      await until(() => row(`${SITE}p050`));
      // The start of a screen has let go of the scroll
      await settle();
      window.scrollTo({ top: 1700 });
      await back();
      await until(() => $('#fix-queue'));
      expect(row(`${SITE}p050`)).toBeNull();
      above += 157;
      await forward();
      await until(() => row(`${SITE}p050`));
      await until(() => window.scrollY === 1857);
    });
  });

  describe('to a report whose top has grown', () => {
    /** Where the named parts of the report stand in the document; everything else has no size */
    let stands: Record<string, number> = {};
    const real = Element.prototype.getBoundingClientRect;
    const named = (name: string) => [...document.querySelectorAll('#main h2, #main h3, #main button, #main a')].find((one) => one.textContent === name) as HTMLElement;
    beforeEach(() => {
      Element.prototype.getBoundingClientRect = function (this: Element) {
        // The bar covers the first 56 pixels of the window
        if (this.classList.contains('toolbar')) return new DOMRect(0, 0, 1280, 56);
        const at = this.closest('#main') && stands[this.textContent!];
        return typeof at === 'number' ? new DOMRect(0, at - window.scrollY, 200, 20) : new DOMRect();
      };
    });
    afterEach(() => void (Element.prototype.getBoundingClientRect = real));

    it.each<[string, Record<string, number>, string, boolean?]>([
      ['a heading', { 'Where the points went': 1900 }, 'Where the points went'],
      ['a button without an id', { 'Show all 2 categories': 1900 }, 'Show all 2 categories'],
      ['a closed row', { 'All checks': 1900 }, 'All checks'],
      ['what is under the bar rather than what it covers', { 'Where the points went': 1710, 'All checks': 1800 }, 'All checks'],
      ['what the bar covers when there is nothing else', { 'Where the points went': 1710 }, 'Where the points went'],
      ['the thing nearest to what was pressed', { 'Where the points went': 1800, 'Open the overview': 2300, 'All checks': 2260 }, 'Open the overview', true],
      ['what is on the screen when what was pressed is above it', { 'All checks': 1800, 'Open the overview': 900, 'Show all 2 categories': 1710 }, 'All checks', true],
      ['what is on the screen when what was pressed is below it', { 'All checks': 1800, 'Open the overview': 3900, 'Show all 2 categories': 2400 }, 'All checks', true],
      ['the first of two things, in their order in the window and not in the page', { 'Where the points went': 2100, 'All checks': 1800 }, 'All checks'],
    ])('holds the place by %s', async (_what, places, held, pressed) => {
      stands = { ...places };
      await open(`/audits/${second}`);
      await until(() => $('#fix-queue') && named(held));
      await settle();
      window.scrollTo({ top: 1700 });
      const was = named(held).getBoundingClientRect().top;
      // The menu's links are in the bar, this one is on the report itself
      await click(pressed ? named('Open the overview') : inMenu('All pages')!);
      await until(() => !$('#fix-queue'));
      // Something came in above what held the place, and under everything else
      for (const name of Object.keys(stands)) if (stands[name]! >= places[held]!) stands[name]! += 157;
      await back();
      await until(() => $('#fix-queue') && named(held));
      await until(() => window.scrollY === 1857);
      expect(named(held).getBoundingClientRect().top).toBe(was);
    });
  });

  it('finds the fix that was open, and the category opened by hand', async () => {
    await open(`/audits/${second}`);
    await click(await until(() => $('#fix-core-h1-present')));
    await until(() => $('#fix-core-h1-present')!.getAttribute('aria-expanded') === 'true');
    await click($('#all-checks > summary')!);
    await until(() => control('Expand all'));
    const category = [...document.querySelectorAll<HTMLElement>('#screen button[aria-expanded]')].find((one) => !one.id.startsWith('fix-') && one.textContent!.includes('Core'))!;
    await click(category);
    expect(category.getAttribute('aria-expanded')).toBe('true');
    await click(inMenu('All pages')!);
    await until(() => $('.tbl-pages'));
    await back();
    await until(() => $('#fix-core-h1-present'));
    expect($('#fix-core-h1-present')!.getAttribute('aria-expanded')).toBe('true');
    expect([...document.querySelectorAll('#screen button[aria-expanded=true]')].some((one) => !one.id.startsWith('fix-') && one.textContent!.includes('Core'))).toBe(true);
    // A visit of its own starts as new
    await open(`/audits/${second}`);
    await until(() => $('#fix-core-h1-present'));
    expect($('#fix-core-h1-present')!.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('the question before an audit is deleted', () => {
  it('is Keep on Escape: the audit stays, and the focus goes back to the menu that asked', async () => {
    await open(`/audits/${second}`);
    const more = await until(() => control('More actions'));
    await click(more);
    await click(control('Delete audit…')!);
    const asks = await until(() => $('[role=alertdialog]'));
    expect(document.activeElement!.textContent).toBe('Keep');
    await press('Escape');
    expect(asks.isConnected).toBe(false);
    expect(document.activeElement).toBe(control('More actions'));
    await settle();
    expect(window.location.pathname).toBe(`/audits/${second}`);
    expect(db.getAudit(second)).not.toBeNull();
  });
});

describe('an audit without a page', () => {
  it('says so, and claims no score, grade, fix or change', async () => {
    await open(`/audits/${empty}`);
    await until(() => $('#nothing-audited'));
    const all = text('#screen')!;
    expect(all).toContain('No pages were audited');
    expect(all).toContain('stopped before the first page');
    expect(all).not.toMatch(/\/100|Poor|Excellent|grade|Fix queue|Nothing to fix|Since |checks/i);
    expect(control('Run again…')).toBeTruthy();
    expect(control('Export')).toBeTruthy();
    expect(control('More actions')).toBeTruthy();
  });

  it('has a dash for a score in the history, and none in a comparison', async () => {
    await open('/');
    const mine = await until(() => $(`a[href="/audits/${empty}"]`));
    expect(mine.getAttribute('aria-label')).toContain('no pages audited');
    expect(mine.closest('tr')!.querySelector('.num')!.textContent).toBe('–');
    await open(`/compare/${empty}/${second}`);
    await until(() => text('#screen')?.includes('ended before its first page'));
    expect($('[aria-label="no score"]')).not.toBeNull();
    const picker = await until(() => $('button[aria-label^="Before"], button[aria-label^="After"]'));
    await click(picker);
    const choice = await until(() => [...document.querySelectorAll('[role=menuitemradio]')].find((one) => one.textContent!.includes('Dec 3')));
    expect(choice.querySelector('.figure')!.textContent).toBe('0 pages · interrupted');
    // Every check would be "changed" against nothing
    expect(text('#screen')).not.toMatch(/▼ ?\d|not crawled|Checks that changed|Pages that changed/);
    expect(document.querySelector('#screen table')).toBeNull();
  });

  it('is said the same way by every view of it', async () => {
    for (const path of ['pages', 'folders', 'duplicates', 'history']) {
      await open(`/audits/${empty}/${path}`);
      await until(() => text('#screen')?.includes('No pages were audited'));
      await settle();
      expect(text('#screen')).not.toMatch(/kept only|read one page|No check matches|Export CSV/);
      expect(control('How it ended')!.getAttribute('href')).toBe(`/audits/${empty}`);
    }
  });

  it('is neither of two with a score when both ended so, and the comparison says that of both', async () => {
    const other = crawl(4, [], () => '', 'interrupted', 0);
    const says = async (pair: string) => {
      await open(`/compare/${pair}`);
      await until(() => /before (its|their) first page/.test(text('#screen')!));
      return [...document.querySelectorAll('#screen header p')].map((one) => one.textContent).find((one) => one!.includes('first page'))!;
    };
    const both = await says(`${other}/${empty}`);
    const [earlier, later] = [3, 4].map((day) => formatDate(`2026-12-0${day}T10:00:00.000Z`));
    expect(both).toBe(`The audits of ${earlier} and ${later} both ended before their first page, so neither has a score, and there is nothing to compare. Choose others above.`);
    db.deleteAudit(other);
    expect(await says(`${second}/${empty}`)).toBe(`The audit of ${earlier} ended before its first page, so it has no score, and there is nothing to compare it with. Choose another above.`);
  });
});

describe('what cannot be shown', () => {
  it('is said the same way on every screen of an audit that does not exist', async () => {
    for (const path of ['', '/pages', '/folders', '/duplicates', '/history']) {
      for (const id of ['2020-01-01-aaaaaa', 'nonsense']) {
        await open(`/audits/${id}${path}`);
        // A list that could not be read has an alert too, before it is known that there is no audit
        expect(await until(() => text('[role=alert] h1'))).toBe('Not found');
        expect(control('Retry')).toBeUndefined();
        expect(control('Back to history')).toBeTruthy();
      }
    }
  });

  it('is not taken for lost when only the read failed', async () => {
    failing.path = /\/api\/audits/;
    await open(`/audits/${second}`);
    await until(() => $('[role=alert]'));
    expect(text('[role=alert]')).toContain('Could not load this audit');
    expect(text('[role=alert]')).toContain('The audit is still stored; reading it failed (database is locked).');
    failing.path = null;
    await click(control('Retry')!);
    await until(() => $('#fix-queue'));
    failing.path = /\/api\/audits/;
    await open('/');
    await until(() => $('[role=alert]'));
    expect(text('[role=alert]')).toContain('The audits are still stored; reading them failed');
  });
});

it('every screen of an audit has the same menu, with the screen it is on, and the way to the audits of its site', async () => {
  const views = ['Report', 'Overview', 'All pages', 'All links', 'All files', 'By folder', 'Duplicate groups', 'Issue history', 'Compare'];
  const paths = ['', '/overview', '/pages', '/links', '/files', '/folders', '/duplicates', '/history'].map((path) => `/audits/${second}${path}`);
  for (const [i, path] of [...paths, `/compare/${second}/${first}`].entries()) {
    await open(path);
    await until(() => inMenu('Report'));
    expect([...document.querySelectorAll('.audit-menu-item > :first-child')].map((one) => one.textContent)).toEqual(views);
    expect([...document.querySelectorAll('.audit-menu [aria-current=page] > :first-child')].map((one) => one.textContent)).toEqual([views[i]]);
  }
  await click($('.audit-site')!);
  await click(control('All audits of this site')!);
  expect(window.location.search).toBe('?domain=shop.test');
});

it('a list longer than a screenful can be paged from both of its ends, and exported from its heading', async () => {
  await open(list());
  const next = await until(() => [...document.querySelectorAll<HTMLButtonElement>('#screen button')].filter((one) => one.textContent === 'Next').at(1) && [...document.querySelectorAll<HTMLButtonElement>('#screen button')].filter((one) => one.textContent === 'Next'));
  const table = $('.tbl-pages')!;
  const isAfter = (one: Element) => Boolean(table.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect((next as HTMLButtonElement[]).map(isAfter)).toEqual([false, true]);
  expect($('#screen header')!.textContent).toContain('Export CSV');
  // An address past the end has a way back
  await open(list('?from=900'));
  await click(await until(() => control('Go to its start')));
  await until(() => row(SITE));
}, 15_000);

it('a queue narrowed to fewer fixes is spoken of as that', async () => {
  await open(`/audits/${second}?find=h1`);
  await until(() => $('.agent-say'));
  expect(text('.agent-say')).toMatch(/^\d+ of \d+ fixes shown\. (It returns|They return) [\d.]+ of the [\d.]+ points this site is missing\.$/);
});
