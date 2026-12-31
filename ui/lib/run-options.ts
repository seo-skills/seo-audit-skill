/**
 * What the run form holds: its options, what they start as, what is remembered
 * of them between audits, and what they come to in words and as a command.
 */

import type { AuditRunArgs, Capabilities } from '../../electron/shared/ipc-types.js';

export const HOUR = 3600;
/** When a crawl from this form stops asking for pages, in seconds: 10,000 pages of a site that takes two seconds for each are in by then */
export const TIME_LIMIT = 6 * HOUR;
/** The most of both a run here may ask for: the session's own bounds (`RUN_LIMITS`) */
export const MOST_TIME = 24 * HOUR;
export const MOST_PAGES = 10_000;
const STORAGE_KEY = 'seomator:run-options';

export interface RunFormOptions {
  measureCwv: boolean;
  mobile: boolean;
  simulateInteraction: boolean;
  crawl: boolean;
  maxPages: number;
  concurrency: number;
  /** Seconds; 0 means {@link TIME_LIMIT} */
  maxDuration: number;
  ignoreCrawlDelay: boolean;
  /** Ask for the status of sitemap URLs the crawl did not reach */
  checkSitemapUrls: boolean;
  /** Audit them as pages; needs `checkSitemapUrls` */
  crawlSitemapUrls: boolean;
  includeSubdomains: boolean;
  /** Other hosts to crawl, and hosts to leave out: of one site, so never remembered for the next */
  hosts: string[];
  excludeHosts: string[];
  /** 0 is no limit of its own */
  maxPagesPerHost: number;
  phoneLayout: boolean;
  staging: boolean;
  /** Empty means every category */
  categories: string[];
  /** Seconds per page request */
  timeout: number;
  refresh: boolean;
  save: boolean;
}

/**
 * What this form starts with. The page limit and the crawl are defaults of the
 * form alone: the command line, `seomator.toml`, MCP and the HTTP API have
 * their own, and the form always says which it wants.
 */
export const DEFAULTS: RunFormOptions = {
  measureCwv: false,
  mobile: false,
  simulateInteraction: false,
  crawl: true,
  maxPages: MOST_PAGES,
  concurrency: 3,
  maxDuration: 0,
  ignoreCrawlDelay: false,
  checkSitemapUrls: true,
  crawlSitemapUrls: true,
  includeSubdomains: false,
  hosts: [],
  excludeHosts: [],
  maxPagesPerHost: 0,
  phoneLayout: false,
  staging: false,
  categories: [],
  timeout: 30,
  refresh: false,
  save: true,
};

/** Written with the remembered options since a crawl of the whole site became the default */
const REMEMBERED_VERSION = 3;

/**
 * The remembered options over the defaults.
 *
 * The form used to store every option, chosen or not, so an entry of that time
 * holds "one page" and "10 pages" for everybody who never touched them. Those
 * two values are read as "never chosen". Anything else in it
 * is kept, a page limit of 50 too. 1,000 was the most the form took, so it too
 * gives way: it meant the whole site. The first choice made after that stores the
 * entry with its version, and from then on every value in it counts.
 */
export function loadOptions(): RunFormOptions {
  try {
    const { version, ...stored } = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}) as Partial<RunFormOptions> & { version?: number };
    if (version === undefined) {
      if (stored.crawl === false) delete stored.crawl;
      if (stored.maxPages === 10) delete stored.maxPages;
    }
    if (version !== REMEMBERED_VERSION && stored.maxPages === 1000) delete stored.maxPages;
    return { ...DEFAULTS, ...stored };
  } catch {
    // Private windows and cleared site data both land here.
    return DEFAULTS;
  }
}

/**
 * Keep one choice for the next audit. Only what the person changed: options a
 * link filled in ("Run again" of a one-page audit) are of that run, and would
 * otherwise become the next site's.
 */
export function rememberOption<K extends keyof RunFormOptions>(key: K, value: RunFormOptions[K]): void {
  // Hosts are of one site
  if (key === 'hosts' || key === 'excludeHosts') return;
  try {
    const { hosts: _hosts, excludeHosts: _excludeHosts, ...kept } = loadOptions();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...kept, [key]: value, version: REMEMBERED_VERSION }));
  } catch {
    // Not being able to remember a preference is not worth surfacing.
  }
}

/** The crawl may leave the start host */
export const coversHosts = (o: Pick<RunFormOptions, 'includeSubdomains' | 'hosts'>): boolean => o.includeSubdomains || o.hosts.length > 0;

/** What is sent for these options: only what this host can do, and only what the run would use */
export function runArgs(o: RunFormOptions, capabilities: Capabilities | null): Omit<AuditRunArgs, 'url'> {
  const can = (one: keyof Capabilities) => capabilities?.[one] !== false;
  const render = o.measureCwv && can('browserRender');
  return {
    measureCwv: render,
    ...(o.measureCwv && can('mobileParity') && { mobile: o.mobile }),
    ...(o.measureCwv && can('simulateInteraction') && { simulateInteraction: o.simulateInteraction }),
    crawl: o.crawl,
    ...(o.crawl && {
      maxPages: o.maxPages,
      concurrency: o.concurrency,
      ignoreCrawlDelay: o.ignoreCrawlDelay,
      // What the form shows is what runs: said even when it is off, or a project's own setting would come in its place
      maxDuration: o.maxDuration > 0 ? o.maxDuration : TIME_LIMIT,
      checkSitemapUrls: o.checkSitemapUrls,
      crawlSitemapUrls: o.checkSitemapUrls && o.crawlSitemapUrls,
      includeSubdomains: o.includeSubdomains,
      hosts: o.hosts,
      excludeHosts: coversHosts(o) ? o.excludeHosts : [],
      maxPagesPerHost: coversHosts(o) ? o.maxPagesPerHost : 0,
      phoneLayout: render && can('phoneLayout') && o.phoneLayout,
    }),
    staging: o.staging,
    ...(o.categories.length > 0 && { categories: o.categories }),
    timeout: o.timeout * 1000,
    refresh: o.refresh,
    save: o.save && can('persistence'),
  };
}

/** Seconds as minutes, for reading and for typing: 90 is 1.5 */
export const minutes = (seconds: number): number => Math.round((seconds / 60) * 100) / 100;

const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** The address is a page of the site rather than its start */
function insideSite(url: string): boolean {
  try {
    const { pathname, search } = new URL(url);
    return pathname !== '/' || search !== '';
  } catch {
    return false;
  }
}

/** What "Whole site" will do: "up to 10,000 pages, from links and the sitemap" */
export function wholeSitePlan(o: Pick<RunFormOptions, 'maxPages' | 'checkSitemapUrls' | 'crawlSitemapUrls'>, url = ''): string {
  const from = o.checkSitemapUrls && o.crawlSitemapUrls ? 'from links and the sitemap' : 'from links';
  return `up to ${count(o.maxPages, 'page')}, ${insideSite(url) ? 'starting at this page, ' : ''}${from}`;
}

/** "6 hours", "30 minutes": where the crawl stops asking for pages */
export const timeLimit = (o: Pick<RunFormOptions, 'maxDuration'>): string => roughly(o.maxDuration || TIME_LIMIT);

function roughly(seconds: number): string {
  if (seconds < 60) return 'under a minute';
  if (seconds < 90 * 60 && seconds !== HOUR) return count(Math.round(seconds / 60), 'minute');
  return count(Math.round(seconds / 360) / 10, 'hour');
}

/** Seconds a browser adds to a page, measured */
const RENDER_SECONDS = [5, 15] as const;

/** What rendering costs a crawl of this size, and whether its time limit comes first */
export function renderCost(o: Pick<RunFormOptions, 'maxPages' | 'concurrency' | 'includeSubdomains' | 'hosts' | 'maxDuration'>): string {
  // Two on one host: more go at once only as far as the pages are spread over hosts, which nobody knows yet
  const slowest = Math.min(o.concurrency, 2);
  const fastest = o.includeSubdomains ? o.concurrency : Math.min(o.concurrency, 2 * (1 + o.hosts.length));
  const least = (o.maxPages * RENDER_SECONDS[0]) / fastest;
  const most = (o.maxPages * RENDER_SECONDS[1]) / slowest;
  const stops = most > (o.maxDuration || TIME_LIMIT) ? `. The crawl stops at its time limit, ${timeLimit(o)}` : '';
  const [from, to] = [roughly(least), roughly(most)];
  return `${count(o.maxPages, 'page')} would take about ${from === to ? from : `${from} to ${to}`} more${stops}.`;
}

/** Quoted when it has to be, after the `~/` a shell only expands unquoted */
export function shellPath(path: string): string {
  const [, home = '', rest = ''] = path.match(/^(~\/)?(.*)$/s)!;
  return home + (/^[\w./@%+=:,-]+$/.test(rest) ? rest : `'${rest.replaceAll("'", "'\\''")}'`);
}

/** The same run as a `seomator audit` command, one entry per word or flag */
export function cliCommand(url: string, o: RunFormOptions, total: number, configFile: string | null): string[] {
  const parts = ['seomator audit', url || 'https://example.com'];
  // The terminal may be in another folder, where the CLI would find another file
  if (configFile) parts.push(`--config ${shellPath(configFile)}`);
  if (o.measureCwv) parts.push('--render');
  if (o.measureCwv && o.mobile) parts.push('--mobile');
  if (o.measureCwv && o.simulateInteraction) parts.push('--simulate-interaction');
  if (o.crawl) {
    parts.push('--crawl', `-m ${o.maxPages}`);
    if (o.concurrency !== DEFAULTS.concurrency) parts.push(`--concurrency ${o.concurrency}`);
    // The CLI has no time limit of its own, and a run here always has one
    parts.push(`--max-duration ${o.maxDuration || TIME_LIMIT}`);
    if (o.ignoreCrawlDelay) parts.push('--ignore-crawl-delay');
    // Without the checks no sitemap URL is asked for, as a page or otherwise
    if (!o.checkSitemapUrls) parts.push('--no-check-sitemap-urls');
    else if (!o.crawlSitemapUrls) parts.push('--no-crawl-sitemap-urls');
    if (o.includeSubdomains) parts.push('--include-subdomains');
    if (o.hosts.length > 0) parts.push(`--hosts "${o.hosts.join(',')}"`);
    if (coversHosts(o) && o.excludeHosts.length > 0) parts.push(`--exclude-hosts "${o.excludeHosts.join(',')}"`);
    if (coversHosts(o) && o.maxPagesPerHost > 0) parts.push(`--max-pages-per-host ${o.maxPagesPerHost}`);
    if (o.measureCwv && o.phoneLayout) parts.push('--phone-layout');
  }
  if (o.staging) parts.push('--staging');
  if (o.categories.length > 0 && o.categories.length < total) parts.push(`-c ${o.categories.join(',')}`);
  if (o.timeout !== DEFAULTS.timeout) parts.push(`--timeout ${o.timeout * 1000}`);
  if (o.refresh) parts.push('--refresh');
  if (!o.save) parts.push('--no-save');
  return parts;
}
