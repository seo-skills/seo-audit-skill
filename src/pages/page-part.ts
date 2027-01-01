import type { AuditContext } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';

/** What makes a document one of its own; an old page may leave out some, seldom all */
const DOCUMENT_TAG = /<(?:!doctype|html|head|body|title)(?=[\s>])/i;

/** A folder a site's scripts fetch from: `/srv/service/content/`, `/api/`, `/ajax/` */
const SERVICE_FOLDER = /^(?:srv|services?|api|ajax|rest|partials?|fragments?|handlers?)$/i;

/**
 * Whether what was read is a piece of HTML that a script puts into another
 * page. It takes both signs: old pages without any of these tags are real
 * pages, and a folder named `/services/` holds them as a rule.
 */
export function isPagePart(context: Pick<AuditContext, 'html' | 'url' | 'finalUrl'>): boolean {
  if (!context.html.trim() || DOCUMENT_TAG.test(context.html)) return false;
  const url = finalUrlOf(context);
  return URL.canParse(url) && new URL(url).pathname.split('/').slice(1, -1).some((folder) => SERVICE_FOLDER.test(folder));
}

/** What the landmark and skip link rules say of one */
export const PAGE_PART = 'Not judged: a piece of HTML a script puts into another page, which has the landmarks and the menu';
