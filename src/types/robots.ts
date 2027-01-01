/**
 * A site's robots.txt, as the run read it.
 */

/**
 * How the run's robots.txt request ended.
 *
 * - `ok`: a 2xx answer; its body is the file.
 * - `absent`: any 4xx except 429. There is no robots.txt, so every URL is
 *   allowed (RFC 9309 §2.3.1.3; Google Search Central reads it the same way).
 * - `error`: a 5xx, a 429 still refused after the rate-limit retries, a
 *   timeout or a network failure. Nothing can be said about what it allows.
 */
export type RobotsTxtOutcome = 'ok' | 'absent' | 'error';

/**
 * The one reading of a site's robots.txt that a run makes.
 *
 * Fetched once, from the origin the crawl settled on, and shared by the
 * crawler (its own user-agent's rules and Crawl-delay), the MCP preflight,
 * the score caps and every rule that reads robots.txt. Nothing else requests
 * the file, so no two readers can see two different answers.
 */
export interface RobotsSnapshot {
  /** The robots.txt URL requested */
  url: string;
  /** The origin it governs */
  origin: string;
  outcome: RobotsTxtOutcome;
  /** HTTP status of the last answer; null when nothing answered */
  status: number | null;
  /** The file, when `outcome` is `ok` */
  content?: string;
  /** When `outcome` is `error`: `HTTP 503`, `timed out`, `network error` or `endless redirects` */
  problem?: string;
  /** Redirects followed to the answer; absent when there were none, or when the reading did not count them */
  redirects?: number;
  /** Bot protection answered in place of the site: the status is this audit's, and says nothing about the file */
  botProtection?: true;
}
