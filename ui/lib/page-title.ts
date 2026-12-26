/** The document's title for each screen: what a tab, a bookmark and the browser's history show */

const APP = 'SEOmator';

/** "/pricing?a=1", or the host for a site's front page */
function shortUrl(url: string): string {
  try {
    const { host, pathname, search } = new URL(url);
    return pathname === '/' && !search ? host : `${pathname}${search}`;
  } catch {
    return url;
  }
}

/**
 * @param heading The screen's main heading, or its `data-title` when it carries more
 */
export function pageTitle(pathname: string, search: string, heading: string | null): string {
  const url = new URLSearchParams(search).get('url');
  const view = /^\/(audits|compare)\/.+\/page(?:\/(html|diff))?$/.exec(pathname);
  if (view && url) {
    const what =
      view[2] === 'html' ? 'stored HTML' : view[2] === 'diff' ? 'against another crawl' : view[1] === 'compare' ? 'compared' : 'page';
    return `${shortUrl(url)} · ${what} · ${APP}`;
  }
  const text = heading?.replace(/\s+/g, ' ').trim();
  return text ? `${text} · ${APP}` : APP;
}
