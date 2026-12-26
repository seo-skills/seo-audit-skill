/** The document's title for each screen: what a tab, a bookmark and the browser's history show */

import { readableUrl } from './url-display.js';
import { SECTIONS, readPanel } from './panel-address.js';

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
  const open = /^\/(audits\/[^/]+\/pages|compare\/.+)$/.test(pathname) ? readPanel(new URLSearchParams(search)) : null;
  if (open) {
    const section = SECTIONS.find(({ id }) => id === open.section)?.label;
    return [readableUrl(shortUrl(open.url)), section ?? (pathname.startsWith('/compare') ? 'Changes' : 'Page'), APP].join(' · ');
  }
  const text = heading?.replace(/\s+/g, ' ').trim();
  return text ? `${text} · ${APP}` : APP;
}
