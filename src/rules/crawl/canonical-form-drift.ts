import { oncePerCrawl } from '../../site/groups.js';
import { repeatedRecords } from '../../site/redirect-aliases.js';
import type { AuditContext, SitePageInfo } from '../../types.js';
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

/** Every form the crawl's canonicals take, and where those disagree */
const canonicalForms = oncePerCrawl((site) => {
  const repeated = repeatedRecords(site);
  const pages = new Map<string, SitePageInfo>([...(site.pages ?? [])].filter(([key]) => !repeated.has(key)));
  const forms: CanonicalForm[] = [];
  for (const info of pages.values()) {
    if (typeof info.canonical !== 'string') continue;
    const form = formOf(info.canonical);
    if (form) forms.push(form);
  }

  const issues: string[] = [];
  const protocols = new Set(forms.map((form) => form.protocol));
  if (protocols.size > 1) issues.push(`schemes ${[...protocols].join(' and ')}`);

  // A crawl can cover several subdomains, each a site with a host of its own:
  // only the canonicals of one host's pages have to agree on a host
  const named = new Map<string, Set<string>>();
  for (const [key, info] of pages) {
    const canonical = typeof info.canonical === 'string' ? hostOf(info.canonical) : null;
    if (!canonical) continue;
    const own = bareHost(hostOf(key) ?? canonical);
    named.set(own, (named.get(own) ?? new Set()).add(canonical));
  }
  const groups = [...named.values()];
  const hasBoth = (hosts: Set<string>) => [...hosts].some((host) => host.startsWith('www.') && hosts.has(bareHost(host)));
  if (groups.some(hasBoth)) issues.push('www and apex hosts');
  const mixed = groups.map((hosts) => [...new Set([...hosts].map(bareHost))]).filter((hosts) => hosts.length > 1);
  if (mixed.length > 0) issues.push(`hostnames ${[...new Set(mixed.flat())].join(', ')}`);

  const slashes = new Map<string, Set<boolean>>();
  for (const { page, slash } of forms) slashes.set(page, (slashes.get(page) ?? new Set()).add(slash));
  const bothWays = [...slashes].filter(([, seen]) => seen.size > 1).map(([page]) => addressText(page));
  if (bothWays.length > 0) {
    const more = bothWays.length > 1 ? ` and ${bothWays.length - 1} more` : '';
    issues.push(`the trailing slash of one address (${bothWays[0]}${more})`);
  }
  return { canonicals: forms.length, issues, bothWays };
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

    const { canonicals, issues, bothWays } = canonicalForms(context.site!);
    if (canonicals < 2) {
      return pass('crawl-canonical-form-drift', 'Fewer than two canonicals to compare', {
        canonicals,
      });
    }

    if (issues.length === 0) {
      return pass('crawl-canonical-form-drift', 'Canonicals use one host and scheme, and one form of each address', {
        canonicals,
      });
    }

    return warn('crawl-canonical-form-drift', `Canonicals disagree on ${issues.join('; ')}`, {
      canonicals,
      issues,
      ...(bothWays.length > 0 && { bothWays: bothWays.slice(0, 10) }),
      recommendation:
        'Pick one canonical form (https, one host, and each address with or without its trailing slash) and use it on every page.',
    });
  },
});
