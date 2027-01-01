/** The page panel: its address, the way through a list, what its sections say, and addresses from before it */
import { afterAll, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { HtmlRecorder } from '../../../src/storage/html-recorder.js';
import { saveLinkedAudit, tempDatabase } from '../../../src/storage/audits-db/test-fixtures.js';
import { SECTIONS, atCheck, checkOfList, movedPageAddress, readPanel, withPage, withoutPanel } from '../../lib/panel-address.js';
import { pageDiffHref, pageHref, pageHtmlHref } from '../../lib/page-links.js';
import { htmlGone } from '../../lib/page-html.js';
import { issueSums, tally } from './Changes.js';
import { groupIssues } from './Issues.js';
import { linkQueryOf, linkSentence } from './Links.js';
import { PanelHeader, auditPair, sourceAgainst } from './PagePanel.js';
import { neighboursIn, nextEntry, type PanelList } from './usePanel.js';
import { drawFacts, drawSection, readAll } from './test-panel.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
const store = (html: string) => {
  const auditId = saveLinkedAudit(db, SITE);
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: false, crawlsPerSite: 5, maxBytes: 1024 ** 3 }, { auditId, url: SITE, crawl: true })!;
  recorder.add(SITE, () => ({ source: html }));
  recorder.finish();
  return auditId;
};
const bare = saveLinkedAudit(db, SITE);
const first = store('<h1>Old</h1><img src="a.png">');
const second = store('<h1>New</h1><img src="a.png"><img src="b.png" alt="B">');
// Stored in one breath here; audits of a site are days apart
[bare, first, second].forEach((id, day) => db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-0${day + 1}T10:00:00.000Z`, id));
db.getDb().prepare('UPDATE audit_pages SET title = ?, h1 = ? WHERE audit_id = (SELECT id FROM audits WHERE audit_id = ?) AND url = ?').run('The old shop', 'Old', first, SITE);
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const say = (auditId: string, section: Parameters<typeof drawSection>[3], more = '', url = SITE) => words(drawSection(db, auditId, url, section, more));
const params = (text: string) => new URLSearchParams(text);

describe('the address of the panel', () => {
  it('says the page, its section, what it is compared with and how its source is shown', () => {
    expect(readPanel(params('view=thin'))).toBeNull();
    expect(readPanel(params('page=https://a.test/&section=source&against=x&source=html&check=r'))).toEqual({ url: 'https://a.test/', section: 'source', against: 'x', source: 'html', check: 'r' });
    expect(readPanel(params('page=u&section=nope&source=nope&against=none'))).toMatchObject({ section: null, source: 'text', against: null });
    expect(readPanel(params('page=u'))!.against).toBeUndefined();
  });

  it('opens and closes without touching the list', () => {
    const list = 'view=thin&f=depth%3C3&f=words%3E1&q=shoe&cols=url,title&sort=-words&from=100';
    const open = withPage(params(list), `${SITE}?a=1&b=2`);
    expect(open.get('page')).toBe(`${SITE}?a=1&b=2`);
    expect(withoutPanel(open).toString()).toBe(params(list).toString());
    expect(withoutPanel(params(`${open}&section=links-in&l.q=x&raw=1&document=rendered&find=y&check=z`)).toString()).toBe(params(list).toString());
  });

  it('keeps the section on the way through the list, and starts anew for a page opened any other way', () => {
    const at = params('page=a&section=links-in&l.rel=nofollow&l.from=100&against=x&check=r');
    expect(withPage(at, 'b', { step: true, from: 200 }).toString()).toBe('from=200&page=b&section=links-in&l.rel=nofollow&against=x');
    expect(withPage(params('from=100'), 'b', { step: true, from: 0 }).has('from')).toBe(false);
    expect(withPage(at, 'b').toString()).toBe('page=b');
  });

  it('leaves the list of all links its own `check`', () => {
    const list = 'check=broken&scope=internal';
    const open = withPage(params(list), 'u');
    expect(readPanel(open)!.check).toBeNull();
    expect(withoutPanel(open).toString()).toBe(list);
    // At a rule's result the list is still the same
    const issue = params(`${open}&section=issues`);
    for (const [key, value] of Object.entries(atCheck(issue, 'core-title'))) issue.set(key, value);
    expect(readPanel(issue)!.check).toBe('core-title');
    expect(withoutPanel(issue).toString()).toBe(list);
    expect(atCheck(params('page=u'), 'core-title')).toEqual({ check: 'core-title' });
  });

  it('opens at the check a list was filtered by', () => {
    expect(checkOfList(params('f=fail=core-title'))).toBe('core-title');
    expect(checkOfList(params('rule=core-title'))).toBe('core-title');
    expect(checkOfList(params('f=fail=a,b'))).toBeNull();
    expect(checkOfList(params('f=depth<2'))).toBeNull();
  });

  it('counts the steps back to the list, and forgets them when the list changed', () => {
    const one = nextEntry(null, false);
    expect(one).toEqual({ stay: true, depth: 1 });
    expect(nextEntry(one, true)).toEqual({ stay: true, depth: 2 });
    expect(nextEntry(one, true, true)).toEqual({ stay: true });
    expect(nextEntry({ stay: true }, true)).toEqual({ stay: true });
  });
});

describe('addresses from before the panel', () => {
  const at = (old: Parameters<typeof movedPageAddress>[0], query: string, against?: string) => {
    const to = movedPageAddress(old, 'A', against, params(query));
    return to && { path: to.split('?')[0], ...Object.fromEntries(params(to.split('?')[1]!)) };
  };
  const url = encodeURIComponent(`${SITE}?x=1&y=2`);
  const page = `${SITE}?x=1&y=2`;
  it.each([
    ['page', `url=${url}`, undefined, { path: '/audits/A/pages', page }],
    ['html', `url=${url}`, undefined, { path: '/audits/A/pages', page, section: 'source', against: 'none', source: 'html' }],
    ['html', `url=${url}&document=rendered&view=text&q=shoe`, undefined, { path: '/audits/A/pages', page, section: 'source', against: 'none', source: 'text', document: 'rendered', find: 'shoe' }],
    ['diff', `url=${url}&against=B&view=html&raw=1`, undefined, { path: '/audits/A/pages', page, section: 'source', against: 'B', source: 'html', raw: '1' }],
    ['diff', `url=${url}&q=shoe`, undefined, { path: '/audits/A/pages', page, section: 'source', source: 'text', find: 'shoe' }],
    ['diff', `url=${url}`, undefined, { path: '/audits/A/pages', page, section: 'source', source: 'text' }],
    ['compared', `url=${url}`, 'B', { path: '/compare/A/B', page, section: 'changes' }],
    ['compared', `url=${url}&view=html`, 'B', { path: '/compare/A/B', page, section: 'source', source: 'html' }],
  ] as const)('%s?%s', (old, query, against, to) => expect(at(old, query, against)).toEqual(to));

  it('goes nowhere without a page', () => expect(at('page', '')).toBeNull());

  it('are not written any more', () => {
    for (const href of [pageHref('A', page), pageHtmlHref('A', page), pageDiffHref('A', page, 'B')]) {
      expect(href.startsWith('/audits/A/pages?')).toBe(true);
      expect(readPanel(params(href.split('?')[1]!))!.url).toBe(page);
    }
  });
});

describe('the way through a list', () => {
  const list = (over: Partial<PanelList>): PanelList => ({ key: 'k', urls: ['a', 'b', 'c'], offset: 0, total: 3, perPage: 100, place: async () => null, ...over });
  it('is read off the rows on the screen, and asked for at their ends', () => {
    expect(neighboursIn(list({}), 'b')).toEqual({ position: 1, total: 3, previous: 'a', next: 'c' });
    expect(neighboursIn(list({}), 'c')).toMatchObject({ next: null });
    expect(neighboursIn(list({ total: 9 }), 'c')).toBeNull();
    expect(neighboursIn(list({ total: 9, offset: 3 }), 'a')).toBeNull();
    expect(neighboursIn(list({ total: 9, offset: 3 }), 'b')).toMatchObject({ position: 4 });
    expect(neighboursIn(list({}), 'z')).toBeNull();
  });
});

describe('the header', () => {
  const draw = (over: Partial<Parameters<typeof PanelHeader>[0]>) =>
    renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PanelHeader, { url: SITE, detail: readAll(db, second, SITE).detail, back: 'Pages', neighbours: null, onStep: () => {}, expanded: false, onExpand: () => {}, onClose: () => {}, ...over })));
  it('says where the page is, and that there is nothing beyond the end', () => {
    const html = draw({ neighbours: { position: 1, total: 1200, previous: 'a', next: null } });
    expect(words(html)).toContain('2 of 1,200');
    expect(html).toMatch(/aria-disabled="true"[^>]*aria-label="Next page"/);
    expect(html).not.toMatch(/aria-disabled="true"[^>]*aria-label="Previous page"/);
  });
  it('has a way out in every width', () => {
    expect(draw({})).toContain('Close, back to pages');
    expect(words(draw({ expanded: true }))).toContain('← Pages');
    const narrow = draw({ expanded: true, narrow: true });
    expect(narrow).toContain('Close, back to pages');
    expect(narrow).not.toContain('Expand to the whole window');
  });
});

describe('the audits a page is compared in', () => {
  const { detail } = readAll(db, second, SITE);
  it('are this one and the one before, or the one asked for, the older first', () => {
    expect(auditPair(second, detail!.history, undefined, undefined)).toMatchObject({ before: first, after: second });
    expect(auditPair(second, detail!.history, bare, undefined)).toMatchObject({ before: bare, after: second });
    expect(auditPair(first, detail!.history, second, undefined)).toMatchObject({ before: first, after: second, other: second });
    expect(auditPair(bare, readAll(db, bare, SITE).detail!.history, undefined, undefined)).toBeNull();
  });
  it('need their HTML stored for the two texts', () => {
    expect(sourceAgainst(second, detail, undefined, undefined)).toBe(first);
    expect(sourceAgainst(second, detail, null, undefined)).toBeNull();
    expect(sourceAgainst(second, detail, undefined, bare)).toBe(first);
    expect(sourceAgainst(first, readAll(db, first, SITE).detail, undefined, undefined)).toBeNull();
  });
});

describe('the sections', () => {
  it('are counted from what is stored', () => {
    const { counts, links, detail } = readAll(db, second, SITE);
    expect(counts).toMatchObject({ images: 2, 'structured-data': 0, 'links-in': links.in!.links, 'links-out': links.out!.links, history: 3, measurements: detail!.numbers.length });
    // Nothing is counted that is not known
    const without = readAll(db, bare, SITE).counts;
    expect(without).not.toHaveProperty('images');
    expect(without).not.toHaveProperty('changes');
  });

  it.each(SECTIONS.map(({ id }) => id))('%s is drawn for a page with everything and for one with little', (id) => {
    expect(say(second, id).length).toBeGreaterThan(20);
    expect(say(bare, id).length).toBeGreaterThan(20);
  });

  it('say why there is nothing', () => {
    expect(say(bare, 'images')).toContain('stored');
    expect(say(bare, 'images')).not.toContain(bare);
    expect(say(second, 'structured-data')).toMatch(/no structured data/i);
    expect(say(bare, 'history')).toContain('200');
    expect(say(bare, 'changes')).toMatch(/audit/i);
    expect(htmlGone({ removed: 'newer-crawls', message: 'keep_html=5' })).not.toContain('keep_html');
    expect(htmlGone({ removed: null, message: null })).toBe('The HTML of this page is not stored.');
  });

  it('name every change they count', () => {
    const { counts } = readAll(db, second, SITE);
    const overview = say(second, 'overview');
    expect(overview).toContain(`All ${counts.changes} changes`);
    expect(counts.changes).toBeGreaterThan(1);
    expect(overview).toMatch(/itle.*h1.* changed\./i);
    expect(say(second, 'changes')).toContain('The old shop');
  });

  it('list the images and which have no alt text', () => {
    expect(say(second, 'images')).toMatch(/2 images.*No alt attribute.*B/);
  });

  it('mount the source viewer with what the address says', () => {
    expect(say(second, 'source')).toMatch(/Page text HTML/);
    expect(drawSection(db, second, SITE, 'source', '&find=shoe')).toContain('role="tablist"');
  });

  it('say how many links were left out as copies of others, when there are some', () => {
    const counts = readAll(db, second, SITE).links.in!;
    expect(linkSentence('in', { ...counts, repeated: 0 })).not.toContain('left out');
    expect(linkSentence('in', { ...counts, repeated: 1 })).toMatch(/ 1 link is left out as a copy: the crawl read the page it is on again, through a URL that redirects there\.$/);
    expect(linkSentence('in', { ...counts, repeated: 1200 })).toMatch(/ 1,200 links are left out as copies: the crawl read the pages they are on again, through URLs that redirect there\.$/);
  });

  it('list links with the filters of the address', () => {
    const all = say(second, 'links-out');
    expect(all).toContain(linkSentence('out', readAll(db, second, SITE).links.out!));
    expect(say(second, 'links-out', '&l.q=nothing-like-it')).toContain('No link matches these filters');
    expect(say(second, 'links-out', '&l.check=broken')).toContain('gone');
  });
});

describe('the links of a page', () => {
  it('are asked for as the address says, without what cannot be asked', () => {
    expect(linkQueryOf(params('l.rel=nofollow&l.q=x&l.from=100&l.check=broken'), 'out')).toMatchObject({ direction: 'out', rel: 'nofollow', search: 'x', offset: 100, check: 'broken' });
    expect(linkQueryOf(params('l.check=broken&l.scope=internal'), 'in')).toEqual({ direction: 'in', limit: 100, offset: 0 });
    expect(linkQueryOf(params('l.rel=nope&l.status=nope&l.sort=nope&l.from=-4'), 'out')).toEqual({ direction: 'out', limit: 100, offset: 0 });
  });
});

it('issues: fails first, the heaviest on top, advisory apart', () => {
  const issue = (ruleId: string, status: string, weight: number, advisory = false) => ({ ruleId, status, weight, advisory }) as unknown as Parameters<typeof groupIssues>[0][number];
  const { fails, warns, advisory } = groupIssues([issue('w', 'warn', 9), issue('f1', 'fail', 1), issue('adv', 'fail', 50, true), issue('f2', 'fail', 8)]);
  expect([fails, warns, advisory].map((group) => group.map(({ ruleId }) => ruleId))).toEqual([['f2', 'f1'], ['w'], ['adv']]);
});

describe('the issues of Changes', () => {
  type Rows = Parameters<typeof tally>[0];
  const rows = (...list: Array<[change: string, before: string | null, after: string | null, advisory?: boolean]>) =>
    list.map(([change, before, after, advisory = false], i) => ({ ruleId: `r${i}`, change, before, after, advisory })) as unknown as Rows;
  const list = rows(['appeared', null, 'warn'], ['appeared', null, 'warn', true], ['resolved', 'fail', null], ['stayed', 'warn', 'warn'], ['stayed', 'fail', 'fail', true], ['not-measured-now', 'warn', 'not-measured']);

  it('are counted as everywhere in the panel: the scored ones, and advisory beside them', () => {
    expect(tally(list)).toBe('4 +2 advisory');
    expect(tally(list.slice(2, 4))).toBe('2');
    expect(tally(rows(['stayed', 'warn', 'warn', true]))).toBe('0 +1 advisory');
  });

  it('come to what the Issues section of each audit has', () => {
    const page = { issues: list } as Parameters<typeof issueSums>[0];
    expect(issueSums(page)).toBe('Issues found: 3 +1 advisory in the earlier audit, 2 +2 advisory in the later one. Advisory results are reported, and never part of the score.');
    expect(issueSums({ issues: list.filter((issue) => !issue.advisory) } as typeof page)).toBe('Issues found: 3 in the earlier audit, 2 in the later one.');
  });
});

it('a URL that redirects says so, in every section, and sends the reader to the page it ends at', () => {
  const t = tempDatabase();
  try {
    const [was, now] = [saveLinkedAudit(t.db, SITE), saveLinkedAudit(t.db, SITE)];
    [was, now].forEach((id, day) => t.db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-0${day + 1}T10:00:00.000Z`, id));
    t.db.getDb().prepare(
      `UPDATE audit_pages SET state = 'redirect', indexability = 'redirect', first_status = 301, status_code = 200, redirects = 1, redirect_target = @to, final_url = @to, title = NULL, outlinks = NULL
       WHERE audit_id = (SELECT id FROM audits WHERE audit_id = @id) AND url = @url`
    ).run({ to: `${SITE}new`, id: now, url: SITE });
    const html = drawSection(t.db, now, SITE, 'overview');
    const said = words(html);
    expect(said).toContain('Only the redirect was checked here; the page it ends at has the rest.');
    expect(html).toContain(encodeURIComponent(`${SITE}new`));
    expect(words(drawFacts(t.db, now, SITE))).toContain('Title none of its own: it redirects');
    expect(said).not.toMatch(/gave no answer|Everything below is of the page it ends at|in the audit compared with/);
    const changes = words(drawSection(t.db, now, SITE, 'changes', `against=${was}`));
    expect(changes).toContain(`The address now redirects to ${SITE}new`);
    expect(changes).not.toMatch(/broke|No longer a page/);
    expect(words(drawSection(t.db, now, SITE, 'measurements'))).toContain('This address only redirects');
  } finally {
    t.cleanup();
  }
});
