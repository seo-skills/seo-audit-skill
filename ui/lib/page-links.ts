/** Addresses of an audit's page list, and of one page open in its panel */

import type { SectionId } from './panel-address.js';

const query = (params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  return search.toString();
};

/** Everything stored about one page. With `check`, at that check's result. */
export const pageHref = (auditId: string, url: string, at: { section?: SectionId; check?: string } = {}): string =>
  `/audits/${auditId}/pages?${query({ page: url, section: at.section ?? (at.check ? 'issues' : undefined), check: at.check })}`;

/** One page of an issue, over the issue's own pages: the next page is the next with it, and closing leads to the issue */
export const issuePageHref = (auditId: string, ruleId: string, url: string): string => `/audits/${auditId}/issues/${encodeURIComponent(ruleId)}?${query({ page: url })}`;

export const pageHtmlHref = (auditId: string, url: string): string => `/audits/${auditId}/pages?${query({ page: url, section: 'source', against: 'none', source: 'html' })}`;

/** Without `against`: the last crawl before it that has the page's HTML */
export const pageDiffHref = (auditId: string, url: string, against?: string): string =>
  `/audits/${auditId}/pages?${query({ page: url, section: 'source', against })}`;

/** An audit's page list, with filters as `seomator pages --filter` writes them */
export function pagesHref(auditId: string, ...filters: string[]): string {
  const search = new URLSearchParams(filters.map((filter) => ['f', filter]));
  return `/audits/${auditId}/pages${filters.length > 0 ? `?${search}` : ''}`;
}
