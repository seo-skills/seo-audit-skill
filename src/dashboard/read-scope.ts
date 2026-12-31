/**
 * What an empty answer is worth. "No broken link was found" in an audit of one
 * page says nothing of the site, and neither does it in half a crawl: whoever
 * reads it, an agent above all, takes it for the whole site unless told.
 */
import type { HydratedAudit } from '../storage/types.js';
import { isCrawl } from '../storage/audits-db/audit-kinds.js';
import { getVersion } from '../version.js';

const pagesOf = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'page' : 'pages'}`;
const numberIn = (value: unknown, key: string): number => {
  const found = (value as Record<string, unknown> | null | undefined)?.[key];
  return typeof found === 'number' ? found : 0;
};

/** How much of the site an audit read, said beside an answer without a row */
export function readScope(audit: Pick<HydratedAudit, 'run' | 'pagesAudited' | 'status' | 'extras'>): string {
  const { pagesAudited: read, status, extras } = audit;
  if (!isCrawl(audit)) {
    return read === 0
      ? 'This audit read no page, so this says nothing about the site.'
      : 'This audit read one page, so this says nothing about the rest of the site. A crawl does: seomator audit <url> --crawl';
  }
  if (read === 0) return 'This crawl read no page, so this says nothing about the site.';
  if (status !== 'completed') {
    const how = status === 'running' ? 'is still running and has read' : status === 'interrupted' ? 'was interrupted after' : 'did not finish. It read';
    return `This crawl ${how} ${pagesOf(read)}, so this is not said of the whole site.`;
  }
  const left = numberIn(extras?.['completion'], 'notFetched');
  const past = numberIn((extras?.['coverageDetail'] as { pageLimit?: unknown } | undefined)?.pageLimit, 'notCrawled');
  if (left + past === 0) return `This crawl read ${pagesOf(read)}.`;
  const why = [past > 0 && `${past.toLocaleString('en-US')} more URLs were past its page limit`, left > 0 && `${left.toLocaleString('en-US')} it knew of were not fetched`].filter(Boolean).join(' and ');
  return `This crawl read ${pagesOf(read)}, not the whole site: ${why}.`;
}

/**
 * Which SEOmator stored an audit that lacks something newer. The number alone
 * is no answer when it is the one that is running: "an older version (9.0.0)"
 * from 9.0.0 reads as a mistake.
 */
export function storedBy(engineVersion: string | null | undefined): string {
  if (!engineVersion) return 'an older version';
  return engineVersion === getVersion() ? `an earlier build of SEOmator ${engineVersion}` : `an older version (SEOmator ${engineVersion})`;
}
