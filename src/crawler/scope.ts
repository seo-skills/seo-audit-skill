/**
 * Which hosts a crawl covers.
 *
 * By default a crawl keeps to the host its start URL settles on. With
 * `crawler.include_subdomains` it covers every host under that host's
 * registrable domain, and `crawler.hosts` names others one by one;
 * `crawler.exclude_hosts` takes hosts out again. The start host is always in.
 *
 * The registrable domain comes from the small table below, not from the full
 * Public Suffix List (over 9,000 entries, revised weekly). What it covers:
 * one-label suffixes (`.com`, `.de`), the common second levels under country
 * codes (`co.uk`, `com.tr`), and the shared hosting domains where every name
 * belongs to somebody else (`github.io`, `myshopify.com`). What it misses: a
 * regional or rare suffix (`k12.ca.us`, `city.kawasaki.jp`) is read one label
 * too short, so other owners' hosts under it would count as subdomains. A
 * crawl only reaches a host its pages link to, and `exclude_hosts`, or
 * `hosts` in place of `include_subdomains`, settles such a case.
 */

/** Second levels under which a country code registry sells names, in the registries that do so */
const COUNTRY_SECOND_LEVELS = new Set([
  'ac', 'asn', 'biz', 'co', 'com', 'edu', 'firm', 'gen', 'go', 'gob', 'gouv', 'gov', 'govt', 'ind', 'inf', 'info', 'k12', 'ltd',
  'me', 'mil', 'name', 'ne', 'net', 'nhs', 'nic', 'nom', 'or', 'org', 'plc', 'police', 'pro', 'sch', 'school', 'web',
]);

/**
 * Country codes where one of those labels is an ordinary name somebody owns
 * (`me.de`, `web.de`, `co.de`): only names directly under the code are sold
 */
const FLAT_COUNTRY_CODES = new Set([
  'ai', 'be', 'cc', 'ch', 'cz', 'de', 'dk', 'eu', 'fi', 'fm', 'io', 'li', 'lu', 'me', 'nl', 'no', 'se', 'sk', 'su', 'tv', 'us', 'ws',
]);

/** Second levels sold under a few of the flat codes, and others the table above does not name */
const EXTRA_SUFFIXES = new Set([
  'co.no', 'com.ai', 'com.de', 'com.io', 'com.se', 'co.nl', 'co.us',
  'av.tr', 'bbs.tr', 'bel.tr', 'dr.tr', 'kep.tr', 'pol.tr', 'tel.tr', 'tsk.tr', 'tv.tr',
  'ad.jp', 'ed.jp', 'gr.jp', 'lg.jp',
  'id.au', 'oz.au', 'geek.nz', 'iwi.nz', 'kiwi.nz', 'maori.nz',
  'gv.at', 'asso.fr', 'tm.fr', 'art.br', 'blog.br', 'eco.br', 'log.br', 'tv.br',
  're.kr', 'pe.kr', 'idv.tw', 'idv.hk', 'desa.id', 'my.id', 'biz.id', 'in.th', 'law.za', 'nom.za', 'waw.pl',
  'eu.com', 'gb.com', 'uk.com', 'us.com', 'de.com', 'gr.com', 'jpn.com', 'za.com', 'ru.com', 'sa.com', 'uk.net', 'gb.net', 'se.net',
]);

/** Domains whose every subdomain belongs to a different customer, shared by hosts that sell or lend names */
const SHARED_DOMAINS = new Set([
  'appspot.com', 'azurewebsites.net', 'azurestaticapps.net', 'blogspot.com', 'bubbleapps.io', 'cloudfront.net', 'deno.dev', 'durable.co',
  'edgeone.app', 'firebaseapp.com', 'fly.dev', 'framer.app', 'framer.website', 'ghost.io', 'github.io', 'gitlab.io', 'glitch.me', 'herokuapp.com',
  'hubspotpagebuilder.com', 'lovable.app', 'myikas.com', 'myshopify.com', 'netlify.app', 'ngrok.app', 'ngrok-free.app', 'ngrok.io', 'notion.site',
  'onrender.com', 'pages.dev', 'railway.app', 'readthedocs.io', 'replit.app', 'run.app', 's3.amazonaws.com', 'substack.com', 'surge.sh',
  'translate.goog', 'trycloudflare.com', 'tumblr.com', 'up.railway.app', 'vercel.app', 'web.app', 'webflow.io', 'weebly.com', 'wixsite.com',
  'wixstudio.com', 'wordpress.com', 'workers.dev', 'wpengine.com', 'zendesk.com',
]);

/** A hostname as this module compares it: lower case, no trailing dot */
export function plainHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

/** `localhost:3000` without its port; an IPv6 address keeps its colons */
export function withoutPort(host: string): string {
  return host.replace(/:\d*$/, '');
}

/** A URL's host, with its port when it names one; '' for what is not a URL */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Whether a hostname is an IP address, which has no domain above it */
function isAddress(hostname: string): boolean {
  return hostname.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(hostname);
}

/**
 * The name somebody registered: `example.co.uk` for `www.shop.example.co.uk`,
 * `shop.myshopify.com` for itself. Null for an IP address, a one-label name
 * (`localhost`) and a bare suffix, which have none. See the module comment
 * for what the table does not know.
 */
export function registrableDomain(hostname: string): string | null {
  const host = plainHost(hostname);
  if (host === '' || isAddress(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2 || labels.includes('')) return null;
  for (let take = Math.min(labels.length, 3); take >= 2; take--) {
    if (SHARED_DOMAINS.has(labels.slice(-take).join('.'))) return labels.length > take ? labels.slice(-take - 1).join('.') : null;
  }
  const [second, top] = labels.slice(-2) as [string, string];
  const twoLevels =
    EXTRA_SUFFIXES.has(`${second}.${top}`) ||
    (top.length === 2 && COUNTRY_SECOND_LEVELS.has(second) && !FLAT_COUNTRY_CODES.has(top));
  if (!twoLevels) return `${second}.${top}`;
  return labels.length > 2 ? labels.slice(-3).join('.') : null;
}

/** `example.com` and `www.example.com` are one site to a crawl of either */
export function bareHost(hostname: string): string {
  return plainHost(hostname).replace(/^www\./, '');
}

/** What a run was told about hosts */
export interface CrawlScopeOptions {
  /** Cover every host under the start host's registrable domain (`crawler.include_subdomains`) */
  includeSubdomains?: boolean;
  /** Hosts to cover besides (`crawler.hosts`): a hostname, or `*.example.com` for every host under a name */
  hosts?: readonly string[];
  /** Hosts to leave out (`crawler.exclude_hosts`), written the same way; wins over the other two */
  excludeHosts?: readonly string[];
}

/** Why an entry of `hosts` or `exclude_hosts` cannot be used, or null when it can */
export function hostPatternProblem(entry: string): string | null {
  const name = entry.trim().replace(/^\*\./, '');
  if (name === '') return 'is empty';
  if (/[/:?#@\s]/.test(name)) return 'must be a hostname such as support.example.com, without a scheme, port or path';
  if (name.includes('*')) return 'may hold "*" only as a leading "*."';
  return null;
}

function matcherOf(entries: readonly string[] = []): (host: string) => boolean {
  const exact = new Set<string>();
  const under: string[] = [];
  for (const entry of entries) {
    const name = plainHost(entry.trim());
    if (name.startsWith('*.')) under.push(name.slice(1));
    else if (name) exact.add(name);
  }
  return (host) => exact.has(host) || under.some((suffix) => host.endsWith(suffix));
}

/** The hosts one crawl covers, once {@link settle} has told it where the crawl lives */
export class CrawlScope {
  /** More than the start host may be covered; false leaves every reader on its one-host path */
  readonly wide: boolean;
  /** The start host's registrable domain, or null when it has none */
  domain: string | null = null;
  /** The crawl's own host, with its port when that is not the scheme's default */
  start = '';
  private readonly listed: (host: string) => boolean;
  private readonly excluded: (host: string) => boolean;
  private readonly answers = new Map<string, boolean>();

  constructor(private readonly options: CrawlScopeOptions = {}) {
    this.wide = options.includeSubdomains === true || (options.hosts?.length ?? 0) > 0;
    this.listed = matcherOf(options.hosts);
    this.excluded = matcherOf(options.excludeHosts);
  }

  /** The crawl's own host: the start URL's, then where it landed */
  settle(host: string): void {
    this.start = host;
    this.domain = registrableDomain(withoutPort(host));
    this.answers.clear();
  }

  /**
   * Whether the crawl covers this host, as `URL.host` gives it. Another port
   * is another site, unless the options name the host: they name hosts
   * without ports, so they mean every port.
   */
  includes(name: string): boolean {
    if (name === this.start) return true;
    if (!this.wide || name === '') return false;
    let answer = this.answers.get(name);
    if (answer === undefined) {
      const host = plainHost(withoutPort(name));
      answer = !this.excluded(host) && (this.listed(host) || (this.options.includeSubdomains === true && this.underDomain(host)));
      this.answers.set(name, answer);
    }
    return answer;
  }

  /** Whether a URL is http(s) and on a host the crawl covers */
  covers(url: string): boolean {
    try {
      const urlObj = new URL(url);
      return (urlObj.protocol === 'http:' || urlObj.protocol === 'https:') && this.includes(urlObj.host);
    } catch {
      return false;
    }
  }

  /** Whether a URL is on the crawl's own host, its `www.` form or its bare name */
  isSameSite(url: string): boolean {
    try {
      return bareHost(new URL(url).host) === bareHost(this.start);
    } catch {
      return false;
    }
  }

  /** Whether a hostname was taken out by `exclude_hosts` */
  isExcluded(hostname: string): boolean {
    return this.excluded(plainHost(hostname));
  }

  /** Whether a hostname is under the start host's registrable domain, covered or not */
  underDomain(hostname: string): boolean {
    const host = plainHost(hostname);
    return this.domain !== null && (host === this.domain || host.endsWith(`.${this.domain}`));
  }

  /** The hosts `hosts` names outright, `*.` entries left out */
  get named(): string[] {
    return (this.options.hosts ?? []).map((entry) => plainHost(entry.trim())).filter((name) => name !== '' && !name.startsWith('*.'));
  }
}
