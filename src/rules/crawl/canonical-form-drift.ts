import { advisedAddress } from '../../shared/advised-address.js';
import { registrableDomain } from '../../crawler/scope.js';
import { oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { landingKey, repeatedRecords } from '../../site/redirect-aliases.js';
import type { AuditContext } from '../../types.js';
import { counted } from '../count.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { addressText } from '../url-text.js';
import { comparableUrl } from './comparable-url.js';

interface CanonicalForm {
  protocol: string;
  host: string;
  slash: boolean;
  /** The page it names, whatever its trailing slash */
  page: string;
}

function formOf(canonical: string): CanonicalForm | null {
  try {
    const url = new URL(canonical);
    return {
      protocol: url.protocol,
      host: url.hostname.replace(/^www\./i, ''),
      slash: url.pathname.length > 1 && url.pathname.endsWith('/'),
      page: comparableUrl(canonical).replace(/^https?:\/\/(?:www\.)?/, ''),
    };
  } catch {
    return null;
  }
}

const bareHost = (host: string): string => host.replace(/^www\./, '');

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** A page's address without its scheme and host, to tell a move from a pointer to another document */
const withoutHost = (url: string): string => comparableUrl(url).replace(/^https?:\/\/[^/?#]+/, '');

/**
 * Whether a canonical is one of the site's own. One on another site's domain
 * credits the original of a republished text, or a page's counterpart there; it
 * is no second form of this site. The same path on another domain is: a move
 * that half the pages have made.
 */
function isOwn(page: string, canonical: string): boolean {
  const [from, to] = [hostOf(page), hostOf(canonical)];
  if (from === null || to === null) return false;
  return (registrableDomain(from) ?? from) === (registrableDomain(to) ?? to) || withoutHost(page) === withoutHost(canonical);
}

/** Every form the crawl's canonicals take, and where those disagree */
const canonicalForms = oncePerCrawl((site) => {
  const repeated = repeatedRecords(site);
  const named: Array<{ page: string; canonical: string; form: CanonicalForm }> = [];
  for (const [page, info] of site.pages ?? []) {
    // An error page's canonical is no page's address
    if (repeated.has(page) || pageOutcome(info) !== 'ok' || typeof info.canonical !== 'string' || !isOwn(page, info.canonical)) continue;
    const form = formOf(info.canonical);
    if (form) named.push({ page, canonical: info.canonical, form });
  }

  const issues: string[] = [];
  const protocols = new Set(named.map(({ form }) => form.protocol));
  if (protocols.size > 1) issues.push(`schemes ${[...protocols].join(' and ')}`);

  // A crawl can cover several subdomains, each a site with a host of its own:
  // only the canonicals of one host's pages have to agree on a host
  const groups = new Map<string, { hosts: Set<string>; pages: typeof named }>();
  for (const entry of named) {
    const own = bareHost(hostOf(entry.page)!);
    let group = groups.get(own);
    if (!group) groups.set(own, (group = { hosts: new Set(), pages: [] }));
    group.hosts.add(hostOf(entry.canonical)!);
    group.pages.push(entry);
  }
  const hasBoth = (hosts: Set<string>) => [...hosts].some((host) => host.startsWith('www.') && hosts.has(bareHost(host)));
  const mixed = [...groups.values()].filter(({ hosts }) => hasBoth(hosts));

  // Pages that name another host while others of their host do not: theirs are the canonicals to look at
  const elsewhere = new Map<string, string>();
  for (const { pages } of mixed) {
    for (const { page, canonical } of pages) {
      // A www address that redirects to the apex is a page of the apex
      const served = hostOf(landingKey(site, page))!;
      const names = hostOf(canonical)!;
      if (served !== names && bareHost(served) === bareHost(names)) elsewhere.set(page, canonical);
    }
  }
  // One path that both hosts serve, each naming itself: the site stands twice, and no single page is the odd one
  const servesItself = ({ page, canonical }: (typeof named)[number]) => landingKey(site, page) === page && comparableUrl(page) === comparableUrl(canonical);
  const own = new Set(named.filter(servesItself).map(({ page }) => comparableUrl(page)));
  if ([...own].some((page) => page.includes('://www.') && own.has(page.replace('://www.', '://')))) issues.push('www and apex hosts');

  for (const [own, { hosts, pages }] of groups) {
    if (new Set([...hosts].map(bareHost)).size < 2) continue;
    for (const { page, canonical } of pages) if (bareHost(hostOf(canonical)!) !== own) elsewhere.set(page, canonical);
  }

  const slashes = new Map<string, Set<boolean>>();
  for (const { form } of named) slashes.set(form.page, (slashes.get(form.page) ?? new Set()).add(form.slash));
  const bothWays = [...slashes].filter(([, seen]) => seen.size > 1).map(([page]) => addressText(page));
  if (bothWays.length > 0) {
    const more = bothWays.length > 1 ? ` and ${bothWays.length - 1} more` : '';
    issues.push(`the trailing slash of one address (${bothWays[0]}${more})`);
  }
  return { canonicals: named.length, issues, bothWays, elsewhere, hosts: named.map(({ canonical }) => hostOf(canonical)), mixed: mixed.length > 0 };
});

/**
 * Rule: Canonical form drift
 *
 * Half the site canonicalising to www and half to the apex, or mixing
 * http with https, splits the site into two identities. So does one address
 * named with a trailing slash here and without it there. Two different paths
 * may end differently: Google takes each URL as it is written, and a slash
 * says nothing about another path (Google Search Central blog, "To slash or
 * not to slash"). In a crawl of several subdomains, the host is compared
 * among the pages of each one.
 *
 * A page that names another host of the site, `www.` or its bare name
 * included, is reported on itself: the canonicals of the others are as they
 * should be. Only where both forms serve one path, each naming itself, is the
 * whole site split, and every page reported. One that names another
 * site's page, and an error page, take no part.
 */
export const canonicalFormDriftRule = defineRule({
  id: 'crawl-canonical-form-drift',
  name: 'Canonical Form Drift',
  description: 'Checks that crawled canonicals agree on www and scheme, and on the trailing slash of one address',
  category: 'crawl',
  weight: 6,
  run: (context: AuditContext) => {
    const pages = context.site?.pages;
    if (!pages || (context.site?.pageCount ?? 0) < 2) {
      return notMeasured(
        'crawl-canonical-form-drift',
        'Canonical form comparison needs a crawl of at least two pages — run with --crawl', undefined, 'needs-crawl'
      );
    }

    const site = context.site!;
    const { canonicals, issues, bothWays, elsewhere, hosts, mixed } = canonicalForms(site);
    const own = elsewhere.get(site.normalize(context.url));
    if (canonicals < 2) {
      return pass('crawl-canonical-form-drift', 'Fewer than two canonicals to compare', {
        canonicals,
      });
    }

    if (issues.length === 0 && own === undefined) {
      return pass(
        'crawl-canonical-form-drift',
        elsewhere.size === 0
          ? mixed
            ? 'Each canonical names the host that serves its page, with www or without, and one form of each address'
            : 'Canonicals use one host and scheme, and one form of each address'
          : `The canonical of this page names the host the site uses; ${counted(elsewhere.size, 'other page names', 'other pages name')} another host and ${elsewhere.size === 1 ? 'is' : 'are'} reported there`,
        { canonicals, ...(elsewhere.size > 0 && { otherHostCount: elsewhere.size }) }
      );
    }

    const ofSite = issues.length > 0 ? `Canonicals disagree on ${issues.join('; ')}` : '';
    const ofPage = own === undefined ? '' : `the canonical of this page names ${hostOf(own)}, which ${hosts.filter((host) => host !== hostOf(own)).length} of ${canonicals} canonicals do not`;
    return warn('crawl-canonical-form-drift', [ofSite, ofPage].filter(Boolean).join('; ').replace(/^t/, 'T'), {
      canonicals,
      issues,
      ...(bothWays.length > 0 && { bothWays: bothWays.slice(0, 10) }),
      ...(own !== undefined && { canonical: own }),
      ...(elsewhere.size > 0 && { otherHostCount: elsewhere.size, otherHostPages: [...elsewhere].slice(0, 10).map(([url, canonical]) => ({ url, canonical })) }),
      recommendation:
        issues.length > 0
          ? 'Pick one canonical form (https, one host, and each address with or without its trailing slash) and use it on every page.'
          : `Name this page's own address as its canonical, unless ${advisedAddress(own)} is the page you want in search instead of it.`,
    });
  },
});
