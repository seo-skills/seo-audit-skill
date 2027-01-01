/**
 * robots.txt parsing and path matching, following RFC 9309.
 *
 * The crawler used to ignore robots.txt entirely: `respect_robots` was declared
 * in the config schema, defaulted to true, validated, and read by nothing. A
 * crawl would happily fetch paths the site had asked crawlers to stay out of.
 */

import { netFetch, readTextCapped, readTextPrefix, MAX_PAGE_BYTES } from '../net/fetch.js';
import { getUserAgent } from './user-agent.js';
import { requestSignal } from '../net/request-signal.js';
import { MAX_RATE_LIMIT_RETRIES } from './crawl-limits.js';
import { parseRetryAfter } from './rate-limit.js';
import { rethrowIfAborted, throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import { failureOf, getText, REDIRECTS } from '../net/url-service.js';
import { canBeProtection, isBotProtection } from '../pages/bot-protection.js';
import type { RobotsSnapshot, RobotsTxtOutcome, UrlRequester } from '../types.js';

export type { RobotsSnapshot, RobotsTxtOutcome } from '../types.js';

/** One Allow or Disallow rule within a group. */
export interface RobotsRule {
  /** True for Allow, false for Disallow */
  allow: boolean;
  /** The raw path pattern, which may contain * and $ */
  pattern: string;
  /** Compiled matcher for the pattern */
  regex: RegExp;
}

/** A group of rules that applies to one or more user-agents. */
interface RobotsGroup {
  /** Lower-cased user-agent tokens this group applies to */
  agents: string[];
  rules: RobotsRule[];
  /** `Crawl-delay` in seconds, when the group declares one */
  crawlDelay?: number;
}

/**
 * Convert a robots.txt path pattern into a regular expression.
 *
 * `*` matches any run of characters and `$` at the end anchors the match.
 * Everything else is escaped, so a pattern like `/search?q=` is treated
 * literally rather than as regex syntax.
 *
 * @param pattern - The raw path pattern from an Allow/Disallow line
 * @returns A regex anchored at the start of the path
 */
function patternToRegex(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;

  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');

  return new RegExp(`^${source}${anchored ? '$' : ''}`);
}

/**
 * Parse a robots.txt body into its user-agent groups.
 *
 * @param content - The robots.txt body
 * @returns The groups it declares, in file order
 */
export function parseRobotsTxt(content: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  // Consecutive User-agent lines share one group; a rule line ends the run.
  let acceptingAgents = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split('#')[0]!.trim();
    if (!line) continue;

    const sep = line.indexOf(':');
    if (sep === -1) continue;

    const field = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();

    if (field === 'user-agent') {
      if (!current || !acceptingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
        acceptingAgents = true;
      }
      current.agents.push(value.toLowerCase());
      continue;
    }

    if (field === 'crawl-delay') {
      if (!current) continue;
      acceptingAgents = false;
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelay = seconds;
      continue;
    }

    if (field !== 'allow' && field !== 'disallow') continue;
    if (!current) continue;

    acceptingAgents = false;

    // "Disallow:" with an empty value permits everything and carries no rule.
    if (field === 'disallow' && value === '') continue;
    if (value === '') continue;

    current.rules.push({
      allow: field === 'allow',
      pattern: value,
      regex: patternToRegex(value),
    });
  }

  return groups;
}

/**
 * Decides whether a path may be fetched, for one user-agent.
 *
 * Built once per crawl from the site's robots.txt.
 */
export class RobotsMatcher {
  /** The rules of the governing group, in file order */
  readonly rules: readonly RobotsRule[];
  /** The governing group's `Crawl-delay`, in seconds, when it declares one */
  readonly crawlDelaySeconds: number | undefined;

  /**
   * @param content - The robots.txt body, or empty when the site has none
   * @param userAgent - The crawler's user-agent string
   */
  constructor(content: string, userAgent: string) {
    const group = RobotsMatcher.selectGroup(parseRobotsTxt(content), userAgent);
    this.rules = group?.rules ?? [];
    this.crawlDelaySeconds = group?.crawlDelay;
  }

  /**
   * The product tokens a user-agent string carries, lower-cased.
   *
   * "SEOmatorBot/9.0 (+https://...)" carries "seomatorbot"; a browser-style
   * string carries one token per `name/version` pair. A string with no
   * version, such as "Googlebot", is its own token.
   */
  static productTokens(userAgent: string): string[] {
    const tokens = [...userAgent.matchAll(/([A-Za-z][A-Za-z0-9_-]*)\//g)].map((m) => m[1].toLowerCase());
    return tokens.length > 0 ? tokens : [userAgent.trim().toLowerCase()];
  }

  /**
   * Pick the group that governs this crawler.
   *
   * A group applies when its user-agent line is the start of one of the
   * crawler's product tokens, case-insensitively: "SEOmator" and
   * "seomatorbot" govern SEOmatorBot, but "bot" does not, which a substring
   * match of the whole user-agent string let through. A named group wins over
   * `*`, and among named groups the longest wins. Several groups for that same
   * name are read as one (RFC 9309, section 2.2.1): css-tricks.com allows `/`
   * in one `*` group and disallows its admin pages in the next. The longest of
   * their crawl delays holds.
   */
  private static selectGroup(groups: RobotsGroup[], userAgent: string): RobotsGroup | null {
    const tokens = RobotsMatcher.productTokens(userAgent);
    const governs = (agent: string) => agent === '*' || tokens.some((token) => token.startsWith(agent));
    const rank = (agent: string) => (agent === '*' ? 0 : agent.length);

    let name: string | undefined;
    for (const agent of groups.flatMap((group) => group.agents)) {
      if (governs(agent) && (name === undefined || rank(agent) > rank(name))) name = agent;
    }
    if (name === undefined) return null;

    const matching = groups.filter((group) => group.agents.includes(name));
    const delays = matching.flatMap((group) => group.crawlDelay ?? []);
    return {
      agents: [name],
      rules: matching.flatMap((group) => group.rules),
      ...(delays.length > 0 && { crawlDelay: Math.max(...delays) }),
    };
  }

  /**
   * Whether the crawler is permitted to fetch this URL.
   *
   * @param url - Absolute URL to test
   * @returns True when fetching is permitted
   */
  isAllowed(url: string): boolean {
    return this.explain(url).allowed;
  }

  /**
   * The decision for a URL, and the pattern of the rule that made it.
   *
   * The longest matching pattern decides; when an Allow and a Disallow match
   * with equal length, Allow wins, which is what the spec requires.
   *
   * @param url - Absolute URL to test
   * @returns Whether fetching is permitted, and the deciding pattern (null when no rule matched)
   */
  explain(url: string): { allowed: boolean; pattern: string | null } {
    if (this.rules.length === 0) return { allowed: true, pattern: null };

    let path: string;
    try {
      const parsed = new URL(url);
      path = parsed.pathname + parsed.search;
    } catch {
      return { allowed: true, pattern: null };
    }

    let decision = true;
    let decidedBy = -1;
    let pattern: string | null = null;

    for (const rule of this.rules) {
      if (!rule.regex.test(path)) continue;
      const specificity = rule.pattern.length;
      if (specificity > decidedBy || (specificity === decidedBy && rule.allow)) {
        decision = rule.allow;
        decidedBy = specificity;
        pattern = rule.pattern;
      }
    }

    return { allowed: decision, pattern: decision ? null : pattern };
  }
}

/** Where an origin keeps its robots.txt */
export function robotsUrl(origin: string): string {
  return `${origin}/robots.txt`;
}

/**
 * How many redirects a crawler has to follow to a robots.txt. "The crawlers
 * SHOULD follow at least five consecutive redirects [...] If there are more
 * than five consecutive redirects, crawlers MAY assume that the robots.txt
 * file is unavailable" (RFC 9309 §2.3.1.2,
 * https://www.rfc-editor.org/rfc/rfc9309.html). Google "follows at least five
 * redirect hops" and then "stops and treats it as a 404 for the robots.txt
 * file" (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt).
 */
export const MAX_ROBOTS_REDIRECTS = 5;

/** {@link RobotsSnapshot.problem} of a robots.txt whose redirects never reach a file */
export const ENDLESS_REDIRECTS = 'endless redirects';

/** The wait before a robots.txt that gave no answer is asked for a second time */
const NO_ANSWER_WAIT_MS = 1_000;

/** How much of a refusal is read: the page of a protection service names it near its start */
const REFUSAL_BYTES = 64 * 1024;

/** Whether a protection service sent this refusal. One whose page does not end in time is not known to be one, and the status stands */
async function isProtected(response: Response, signal: AbortSignal | undefined): Promise<boolean> {
  if (!canBeProtection(response.status)) return false;
  try {
    return isBotProtection({ statusCode: response.status, headers: Object.fromEntries(response.headers), html: await readTextPrefix(response, REFUSAL_BYTES) });
  } catch (error) {
    rethrowIfAborted(error, signal);
    return false;
  }
}

/** Options for {@link loadRobotsSnapshot} */
export interface RobotsLoadOptions {
  /** Per request, in ms, body included (default 10 s) */
  timeoutMs?: number;
  /** The run's cancellation signal */
  signal?: AbortSignal;
  /** Longest `Retry-After` honoured, in ms (default 120 s) */
  maxRetryAfterMs?: number;
  /** Retries after a 429 before giving up (default: the page fetch's) */
  retries?: number;
  /** First wait when a 429 carries no `Retry-After`, doubling after (default 5 s) */
  backoffBaseMs?: number;
  /** Told before each wait on a 429, so a long one does not look like a hang */
  onWait?: (waitMs: number, status: number) => void;
}

/**
 * Read `origin`'s robots.txt once.
 *
 * A 429 is the site asking for fewer requests, so it is retried the way a
 * start page is: after its `Retry-After` (capped), or 5 s doubling when it
 * sends none. No answer is asked for once more, a second later: one broken
 * connection should not cost the run its robots checks. Redirects are followed
 * and counted; when they never end, that is the site's answer and is not asked
 * for again. A cancelled run throws; every other
 * failure becomes the `error` outcome, never an exception.
 *
 * @param siteUrl - Any URL on the origin whose robots.txt is wanted
 */
export async function loadRobotsSnapshot(siteUrl: string, options: RobotsLoadOptions = {}): Promise<RobotsSnapshot> {
  const { timeoutMs = 10_000, signal, maxRetryAfterMs = 120_000, retries = MAX_RATE_LIMIT_RETRIES, backoffBaseMs = 5_000, onWait } = options;
  const origin = new URL(siteUrl).origin;
  const url = `${origin}/robots.txt`;
  let askedAgain = false;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal);
    const request = requestSignal(timeoutMs, signal);
    let status: number;
    let retryAfter: string | null = null;
    let redirects = 0;
    let botProtection = false;
    const onAnswer = (answered: number, headers: Headers): void => {
      if (REDIRECTS.has(answered) && headers.has('location')) redirects++;
    };
    try {
      const response = await netFetch(url, { headers: { 'User-Agent': getUserAgent() }, signal: request.signal }, { onAnswer });
      status = response.status;
      if (response.ok) {
        // The timer stays armed through the body: a file that sends headers
        // and then drips bytes is cut off at the same limit
        return { url, origin, outcome: 'ok', status, content: await readTextCapped(response, MAX_PAGE_BYTES), ...(redirects > 0 && { redirects }) };
      }
      retryAfter = response.headers.get('retry-after');
      if (status !== 429 || attempt >= retries) botProtection = await isProtected(response, signal);
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      rethrowIfAborted(error, signal);
      if (failureOf(error, request.timedOut()) === 'redirect-loop') return { url, origin, outcome: 'error', status: null, problem: ENDLESS_REDIRECTS, redirects };
      if (!askedAgain) {
        askedAgain = true;
        attempt--;
        request.dispose();
        await waitUnlessAborted(NO_ANSWER_WAIT_MS, signal);
        continue;
      }
      return { url, origin, outcome: 'error', status: null, problem: request.timedOut() ? 'timed out' : 'network error' };
    } finally {
      request.dispose();
    }
    if (status === 429 && attempt < retries) {
      const requested = parseRetryAfter(retryAfter ?? undefined);
      const waitMs = Math.min(requested ?? backoffBaseMs * 2 ** attempt, maxRetryAfterMs);
      onWait?.(waitMs, status);
      await waitUnlessAborted(waitMs, signal);
      continue;
    }
    const protection = botProtection ? { botProtection } : {};
    if (status >= 400 && status < 500 && status !== 429) return { url, origin, outcome: 'absent', status, ...(redirects > 0 && { redirects }), ...protection };
    return { url, origin, outcome: 'error', status, problem: `HTTP ${status}`, ...protection };
  }
}

/** Whether `url` is on `origin` (scheme, host and port) */
export function onOrigin(url: string, origin: string): boolean {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

/** Matchers and verdicts per snapshot and agent: one run's memo, dropped with it */
const judged = new WeakMap<RobotsSnapshot, Map<string, { matcher: RobotsMatcher; verdicts: Map<string, RobotsVerdict> }>>();

/** What robots.txt says about one URL, for one agent */
export interface RobotsVerdict {
  allowed: boolean;
  /** The Disallow pattern that decided it; null when allowed */
  pattern: string | null;
}

/**
 * Judge `url` against a snapshot as `agent` would read it, remembering the
 * answer for the rest of the run. An `absent` or `error` snapshot allows
 * everything here, as the crawl does; readers that must tell `error` apart
 * look at the outcome first.
 */
export function judgeAgainstRobots(snapshot: RobotsSnapshot, url: string, agent: string): RobotsVerdict {
  let byAgent = judged.get(snapshot);
  if (!byAgent) {
    byAgent = new Map();
    judged.set(snapshot, byAgent);
  }
  let entry = byAgent.get(agent);
  if (!entry) {
    entry = { matcher: new RobotsMatcher(snapshot.outcome === 'ok' ? (snapshot.content ?? '') : '', agent), verdicts: new Map() };
    byAgent.set(agent, entry);
  }
  let verdict = entry.verdicts.get(url);
  if (!verdict) {
    verdict = entry.matcher.explain(url);
    entry.verdicts.set(url, verdict);
  }
  return verdict;
}

/** The snapshot's matcher for one agent, shared with {@link judgeAgainstRobots} */
export function robotsMatcherFor(snapshot: RobotsSnapshot, agent: string): RobotsMatcher {
  judgeAgainstRobots(snapshot, snapshot.url, agent);
  return judged.get(snapshot)!.get(agent)!.matcher;
}

/**
 * The page's robots.txt as a rule can read it: the run's snapshot, or one
 * built from `robotsTxtContent` when a context was assembled by hand (tests,
 * a library caller). Undefined when neither is there.
 */
export function robotsSnapshotOf(context: {
  url: string;
  finalUrl?: string;
  robotsTxt?: RobotsSnapshot;
  robotsTxtContent?: string;
  robotsTxtStatus?: RobotsTxtOutcome;
}): RobotsSnapshot | undefined {
  if (context.robotsTxt) return context.robotsTxt;
  if (context.robotsTxtContent === undefined && context.robotsTxtStatus === undefined) return undefined;
  let origin = '';
  try {
    origin = new URL(context.finalUrl ?? context.url).origin;
  } catch {
    // An unparsable page URL judges nothing; the caller's own parse reports it
  }
  const outcome = context.robotsTxtStatus ?? (context.robotsTxtContent !== undefined ? 'ok' : 'absent');
  return {
    url: `${origin}/robots.txt`,
    origin,
    outcome,
    status: null,
    ...(context.robotsTxtContent !== undefined && { content: context.robotsTxtContent }),
  };
}

/** What a robots.txt that only redirects means: it is the site's to fix, and rerunning changes nothing */
const endlessRedirectsMessage = (url: string): string =>
  `${url} keeps redirecting: no file after 20 redirects. Google stops after a few redirects and crawls as if there were no robots.txt, so none of its rules are read`;

/**
 * The sentence a rule gives when robots.txt could not be read: which URL,
 * what happened, and that it is temporary on the site's side.
 */
export function robotsErrorMessage(snapshot: Pick<RobotsSnapshot, 'url' | 'problem' | 'status'>): string {
  if (snapshot.problem === ENDLESS_REDIRECTS) return endlessRedirectsMessage(snapshot.url);
  const what = snapshot.problem === 'timed out' ? 'did not answer in time' : snapshot.problem === 'network error' ? 'could not be reached' : `returned ${snapshot.problem ?? `HTTP ${snapshot.status}`}`;
  return (
    `${snapshot.url} ${what}. This is temporary on the site's side: rerun, nothing was changed. ` +
    'A robots.txt that keeps answering with a server error stops Google from crawling the site.'
  );
}

/** What {@link readRobotsTxt} needs from a page */
type RobotsReader = {
  url: string;
  finalUrl?: string;
  robotsTxt?: RobotsSnapshot;
  urls?: UrlRequester;
  signal?: AbortSignal;
};

/**
 * The robots.txt URL for the page's site: the run's reading's, or the one
 * at the origin that served the page.
 */
export function robotsTxtUrlOf(context: RobotsReader): string {
  return context.robotsTxt?.url ?? `${new URL(context.finalUrl ?? context.url).origin}/robots.txt`;
}

/**
 * The origin of the site the run audits: the one its robots.txt reading
 * governs, or the origin that served the page when the run has no reading.
 * Site-wide files (the sitemap, the 404 probe, `/.well-known`, `agents.md`)
 * belong to it. A page the crawl reached through a redirect to another host
 * is still judged against the run's site, not that host's files.
 */
export function siteOriginOf(context: RobotsReader): string {
  return context.robotsTxt?.origin ?? new URL(context.finalUrl ?? context.url).origin;
}

/**
 * robots.txt the way `getText` answers for any URL: the run's reading when
 * the page carries it, so a rule never requests the file a second time;
 * otherwise requested through the run's request service, as for a rule run
 * on its own. `botProtection` says that a protection service answered in its
 * place. Throws, as `getText` does, when nothing answered.
 */
export async function readRobotsTxt(context: RobotsReader): Promise<{ statusCode: number; html: string; botProtection?: boolean }> {
  const snapshot = context.robotsTxt;
  if (!snapshot) {
    const result = await getText(context, robotsTxtUrlOf(context));
    return { statusCode: result.statusCode, html: result.html, ...(isBotProtection({ ...result, headers: result.headers ?? {} }) && { botProtection: true }) };
  }
  if (snapshot.problem === ENDLESS_REDIRECTS) throw new Error(endlessRedirectsMessage(snapshot.url));
  if (snapshot.status === null) throw new Error(`${snapshot.url} did not answer (${snapshot.problem ?? 'network error'})`);
  return { statusCode: snapshot.status, html: snapshot.outcome === 'ok' ? (snapshot.content ?? '') : '', ...(snapshot.botProtection && { botProtection: true }) };
}

/**
 * How a passing rule says that no rules of a robots.txt hold: a 404 is a site
 * without the file, any other 4xx one that would not give it, which crawlers
 * treat alike (RFC 9309, 2.3.1.3).
 */
export const noRulesWords = (status: number | null | undefined): string =>
  !status || status === 404 || status === 410 ? 'The site has no robots.txt' : `robots.txt answered HTTP ${status}, which crawlers take for a site without rules`;

/** How a list of target URLs stands against the page's robots.txt */
export type RobotsTargets =
  /** The page carries no robots.txt reading: a context built by hand */
  | { kind: 'no-reading' }
  /** robots.txt could not be read; `message` says which URL and why */
  | { kind: 'unverified'; message: string }
  | {
      kind: 'judged';
      /** Targets on the robots.txt's origin that it disallows, with the pattern that did */
      blocked: Array<{ url: string; pattern: string | null }>;
      /** How many targets were on that origin and judged */
      judged: number;
      /** Targets on another origin: that host's own robots.txt governs them */
      skipped: number;
    };

/**
 * Judge target URLs (sitemap entries, canonical and hreflang targets, image
 * URLs) against the page's robots.txt as `agent` reads it, each verdict
 * remembered for the run. A target on another origin is skipped on its own;
 * an `absent` robots.txt allows every target (RFC 9309 §2.3.1.3).
 */
export function judgeRobotsTargets(
  context: Parameters<typeof robotsSnapshotOf>[0],
  urls: Iterable<string>,
  agent: string
): RobotsTargets {
  const snapshot = robotsSnapshotOf(context);
  if (!snapshot) return { kind: 'no-reading' };
  if (snapshot.outcome === 'error') return { kind: 'unverified', message: robotsErrorMessage(snapshot) };
  const blocked: Array<{ url: string; pattern: string | null }> = [];
  let judged = 0;
  let skipped = 0;
  for (const url of urls) {
    if (!onOrigin(url, snapshot.origin)) {
      skipped++;
      continue;
    }
    judged++;
    const verdict = judgeAgainstRobots(snapshot, url, agent);
    if (!verdict.allowed) blocked.push({ url, pattern: verdict.pattern });
  }
  return { kind: 'judged', blocked, judged, skipped };
}

/** The agent the target checks judge as: the one the score caps use */
export const TARGET_AGENT = 'Googlebot';

/** Why the target checks do not judge a staging site */
export const STAGING_NOT_APPLICABLE =
  'Staging audit: a robots.txt that blocks crawlers is intended there, so its targets are not judged';
