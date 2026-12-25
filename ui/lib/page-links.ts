/** Addresses of the screens about one page of one audit, and of an audit's page list */

const query = (params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  return search.toString();
};

export const pageHref = (auditId: string, url: string): string => `/audits/${auditId}/page?${query({ url })}`;

export const pageHtmlHref = (auditId: string, url: string): string => `/audits/${auditId}/page/html?${query({ url })}`;

/** Without `against`: the last crawl before it that has the page's HTML */
export const pageDiffHref = (auditId: string, url: string, against?: string): string =>
  `/audits/${auditId}/page/diff?${query({ url, against })}`;

/** An audit's page list, with filters as `seomator pages --filter` writes them */
export function pagesHref(auditId: string, ...filters: string[]): string {
  const search = new URLSearchParams(filters.map((filter) => ['f', filter]));
  return `/audits/${auditId}/pages${filters.length > 0 ? `?${search}` : ''}`;
}
