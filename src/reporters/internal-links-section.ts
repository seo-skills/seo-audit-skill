/**
 * Broken internal links grouped by target, as the external ones are. The
 * finding of `links-broken-internal` speaks for one page; a site has as many
 * lists as pages.
 */
import { brokenReason } from '../site/external-links.js';
import type { BrokenInternalLinks, StoredAuditResult } from '../types.js';

/** Most targets a stored audit hands to a report, and pages of each */
export const REPORTED_TARGETS = 50;
export const REPORTED_PAGES = 3;

/** The same list from the findings of a run that is not stored */
function fromFindings(result: StoredAuditResult): BrokenInternalLinks | undefined {
  // A stored audit's row has the links of one page
  if (result.coverage?.detail === 'aggregated') return undefined;
  const byUrl = new Map<string, { reason: string; pages: Set<string> }>();
  for (const category of result.categoryResults) {
    for (const { ruleId, status, details } of category.results) {
      if (ruleId !== 'links-broken-internal' || status !== 'fail' || !Array.isArray(details?.['brokenLinks'])) continue;
      const page = typeof details['pageUrl'] === 'string' ? details['pageUrl'] : result.url;
      for (const { href, statusCode, reason } of details['brokenLinks'] as Array<{ href: string; statusCode: number; reason?: string }>) {
        let target = byUrl.get(href);
        if (!target) byUrl.set(href, (target = { reason: reason ?? brokenReason({ status: statusCode }), pages: new Set() }));
        target.pages.add(page);
      }
    }
  }
  const targets = [...byUrl].map(([url, { reason, pages }]) => ({ url, reason, pages: [...pages].slice(0, REPORTED_PAGES), pageCount: pages.size }));
  // The order of the stored list: on most pages first
  targets.sort((a, b) => b.pageCount - a.pageCount || (a.url < b.url ? -1 : 1));
  return { total: targets.length, targets: targets.slice(0, REPORTED_TARGETS) };
}

/** The section for an audit with broken internal links, or null; also null when it is not known which they are */
export function brokenInternalSection(result: StoredAuditResult, maxTargets: number): (BrokenInternalLinks & { moreTargets: number }) | null {
  const found = result.brokenInternalLinks ?? fromFindings(result);
  if (!found || found.total === 0) return null;
  const targets = found.targets.slice(0, maxTargets);
  return { total: found.total, targets, moreTargets: found.total - targets.length };
}
