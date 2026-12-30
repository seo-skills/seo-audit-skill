/**
 * Findings that are one problem for the site, however many pages carry them.
 *
 * A missing security header is on every page because one server setting is
 * missing. "1,202 pages" reads as 1,202 things to fix, so each report says
 * beside the count that it is everywhere. Counts, scores and
 * stored results stay as they are.
 */
import { isSiteFinding } from '../audit/site-findings.js';

/** Below this many pages, "every page" says little */
const MIN_PAGES = 5;

/** These pass no page while one of its links or images gave no answer, so the pages they warn on are never all they looked at */
const NEEDS_EVERY_ANSWER = new Set(['links-external-redirect', 'links-external-valid', 'links-redirect-chains', 'images-size', 'images-broken']);

export type SiteWide = 'site' | 'host' | 'every-page';

export interface PageCounts {
  ruleId: string;
  affectedPages: number;
  measuredPages: number;
}

/** `site`: the check asks about the site itself; `host`: it does, and only some of the hosts crawled have it; `every-page`: every page measured has it */
export function siteWideKind({ ruleId, affectedPages, measuredPages }: PageCounts): SiteWide | null {
  if (affectedPages <= 1) return null;
  if (isSiteFinding(ruleId)) return affectedPages >= measuredPages ? 'site' : 'host';
  return !NEEDS_EVERY_ANSWER.has(ruleId) && measuredPages >= MIN_PAGES && affectedPages >= measuredPages ? 'every-page' : null;
}

export const SITE_WIDE_LABEL: Record<SiteWide, string> = {
  site: 'one finding for the whole site',
  host: 'one finding per host',
  'every-page': 'on every page checked',
};

/** Why that matters to whoever fixes it */
export const SITE_WIDE_HINT: Record<SiteWide, string> = {
  site: 'This check asks about the site, not about each page, so it is fixed once',
  host: 'This check asks about a host, not about each page, so it is fixed once on each host that has it',
  'every-page': 'Every page checked has this, so the cause is often one shared setting or template',
};
