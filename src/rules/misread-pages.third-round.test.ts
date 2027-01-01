/** What the maintainers of crawled sites still found wrong in the third reports */
import { describe, expect, it, vi } from 'vitest';
import { load } from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import { endsAsGone, endsAtErrorPage } from '../net/error-destination.js';
import { imageNames } from '../reporters/image-names.js';
import { siteWideKind } from '../reporters/site-wide.js';
import { checkExternalLinks, externalLinksExtras } from '../site/external-links.js';
import type { AuditContext, RuleResult, SiteContext, UrlInfo, UrlRequester } from '../types.js';
import { landmarkRegionsRule } from './a11y/landmark-regions.js';
import { skipLinkRule } from './a11y/skip-link.js';
import { externalRedirectRule } from './links/external-redirect.js';
import { externalValidRule } from './links/external-valid.js';
import { folderAdvice } from './links/partial-crawl.js';
import { socialProfilesRule } from './social/social-profiles.js';
import { fourOhFourPageRule } from './technical/404-page.js';
import { isVisitorUrl } from './visitor-url.js';

type Rule = { run: (context: AuditContext) => RuleResult | Promise<RuleResult> };
const context = (html: string, url = 'https://example.org/page', more: Partial<AuditContext> = {}): AuditContext => ({
  ...createAuditContext(url, { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 }),
  ...more,
});
const judge = async (rule: Rule, ...args: Parameters<typeof context>) => rule.run(context(...args));

/** A service that answers 200 at the address each link ends at */
const ending = (ends: Record<string, string>) => {
  const status = async (url: string) => ({ url, status: 200, finalUrl: ends[url] ?? url, verdict: 'ok', headers: {}, contentType: null, contentLength: null, redirected: url in ends }) as unknown as UrlInfo;
  return { status, statusAgain: status } as unknown as UrlRequester;
};

describe('a link that ends at a page saying the one asked for is gone', () => {
  const GONE = 'https://network.example/advice/3/steps';
  const DOWN = 'https://review.example/2025/11/tools';
  const FINE = 'https://fine.example/a';
  const ends = { [GONE]: 'https://network.example/top?trk=article_not_found', [DOWN]: 'https://review.example/html/error/maintenance.html' };

  it('is told from one that ends at an error page for now', () => {
    expect(endsAsGone(GONE, ends[GONE]!)).toBe(true);
    expect(endsAsGone(DOWN, ends[DOWN]!)).toBe(false);
    expect(endsAtErrorPage(DOWN, ends[DOWN]!)).toBe(true);
    expect(endsAsGone(GONE, 'https://network.example/top?q=lost_and_found')).toBe(false);
  });

  it('is broken, and the other could not be verified', async () => {
    const page = context([GONE, DOWN, FINE].map((href) => `<a href="${href}">x</a>`).join(''));
    const check = await checkExternalLinks(ending(ends), [page], { maxUrls: 10, budgetMs: 1000 });
    const result = await externalValidRule.run({ ...page, externalLinks: check });
    expect(result).toMatchObject({
      status: 'warn',
      details: {
        brokenLinks: [{ href: GONE, reason: 'redirects to a page that says it was not found' }],
        couldNotVerify: [{ href: DOWN, reason: 'led to an error page or a bot check' }],
      },
    });
    expect(externalLinksExtras(check)).toMatchObject({ broken: 1, couldNotVerify: 1 });
  });
});

describe('an outside link that ends at a home page', () => {
  it('is said to have lost its page, unless the section got a site of its own', async () => {
    const advice = async (href: string, to: string) => {
      const page = context(`<a href="${href}">x</a>`);
      const externalLinks = await checkExternalLinks(ending({ [href]: to }), [page], { maxUrls: 10, budgetMs: 1000 });
      return String((await externalRedirectRule.run({ ...page, externalLinks })).details?.recommendation);
    };
    expect(await advice('https://news.example/chat/growth-in-2023', 'https://news.example/')).toMatch(/^Where a link ends at a home page/);
    expect(await advice('https://writer.example/botsmith', 'https://botsmith.example/')).toMatch(/^Point each link/);
    expect(await advice('https://news.example/a', 'https://news.example/b')).toMatch(/^Point each link/);
  });
});

describe('the test of a missing page', () => {
  const answers = (...statuses: number[]) => {
    const get = vi.fn(async (url: string) => {
      const status = statuses.shift() ?? 0;
      return { url, finalUrl: url, status, headers: {}, bytes: Buffer.from(`<html><body><nav>Home</nav><p>${'Sorry, not here. '.repeat(40)}</p></body></html>`), failure: 'network' };
    });
    return { get, runToken: 'x' } as unknown as AuditContext['urls'];
  };
  it('is made once more after a silence', async () => {
    expect(await judge(fourOhFourPageRule, '', undefined, { urls: answers(0, 404) })).toMatchObject({ status: 'pass' });
    expect(await judge(fourOhFourPageRule, '', undefined, { urls: answers(0, 0) })).toMatchObject({ reason: 'could-not-verify' });
  });
});

describe('a skip link in German', () => {
  const page = (text: string) => `<body><a href="#body">${text}</a><nav>${'<a href="/x">Punkt</a>'.repeat(25)}</nav><main id="body"><h1>Titel</h1><p>Text</p></main></body>`;
  it('may name what it leads to', async () => {
    expect((await judge(skipLinkRule, page('Zum Handbuch springen'))).status).toBe('pass');
  });
});

describe("an author's page", () => {
  const profiles = '<a href="https://www.linkedin.com/in/jane" rel="me">LinkedIn</a><a href="https://x.com/jane" rel="me">X</a>';
  it('links the accounts of the author, not of the site', async () => {
    expect((await judge(socialProfilesRule, `<main>${profiles}</main>`, 'https://example.org/author/jane')).message).toMatch(/^No social media/);
    expect((await judge(socialProfilesRule, `<main>${profiles}</main>`, 'https://example.org/')).message).toMatch(/^Only 2/);
  });
});

describe('a sign-in page', () => {
  it('may be its form alone, inside <main>', async () => {
    const form = '<main><h1>Sign in</h1><form></form></main>';
    expect((await judge(landmarkRegionsRule, form, 'https://example.org/login'))).toMatchObject({ status: 'pass', message: expect.stringContaining('not asked of it') });
    expect((await judge(landmarkRegionsRule, form, 'https://example.org/about')).status).toBe('warn');
    expect((await judge(landmarkRegionsRule, '<form></form>', 'https://example.org/login')).message).toContain('<main>');
  });
});

describe('a page of the help center about accounts', () => {
  it('is no page of the visitor', () => {
    expect(isVisitorUrl('https://example.org/help/account')).toBe(false);
    expect(isVisitorUrl('https://example.org/account')).toBe(true);
    expect(isVisitorUrl('https://example.org/en/account')).toBe(true);
    expect(isVisitorUrl('https://example.org/help/login')).toBe(true);
  });
});

describe('the advice for a page without links', () => {
  const advice = (url: string, ...crawled: string[]) =>
    folderAdvice(context('', url, { site: { pages: new Map(crawled.map((page) => [page, {}])), inboundLinksByUrl: new Map(), normalize: (u: string) => u.replace(/\/$/, '') } as unknown as SiteContext }));
  it('names the page of its folder where the crawl met no link to it', () => {
    expect(advice('https://example.org/help/account/add')).toContain('https://example.org/help/account either');
    expect(advice('https://example.org/help/account/add', 'https://example.org/help/account')).toBe('');
    expect(advice('https://example.org/add')).toBe('');
  });
});

describe('what a report says of a finding', () => {
  it('gives the length of each long alt text', () => {
    expect(imageNames({ ruleId: 'images-alt-length', details: { issues: [{ src: '/a.png', alt: 'A...', length: 290 }] } })).toEqual(['/a.png (alt="A...", 290 characters)']);
  });
  it('does not say every page was found so by a check that passes none while an answer is missing', () => {
    const counts = { affectedPages: 28, measuredPages: 28 };
    expect(siteWideKind({ ruleId: 'links-external-redirect', ...counts })).toBeNull();
    expect(siteWideKind({ ruleId: 'content-word-count', ...counts })).toBe('every-page');
  });
});
