import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

const ID = 'redirect-meta-refresh';

/** A refresh as the browser reads its `content`: seconds to wait, and where to go (none: reload) */
interface Refresh {
  delay: number;
  targetUrl?: string;
}

/**
 * Read a refresh `content` the way WHATWG HTML's "shared declarative refresh
 * steps" do (https://html.spec.whatwg.org/multipage/semantics.html): leading
 * digits are the delay (a fraction is ignored), then `;`, `,` or a space,
 * an optional `url=`, and the URL, quotes removed. Content that does not
 * start with a number is ignored by browsers, so it is null here.
 */
export function parseRefresh(content: string): Refresh | null {
  const match = content.match(/^\s*(\d*)(?:\.[\d.]*)?(?:(?:\s*[;,]|\s)\s*(.*))?$/s);
  if (!match || (match[1] === '' && !/^\s*\./.test(content))) return null;
  const delay = match[1] === '' ? 0 : parseInt(match[1], 10);
  let target = (match[2] ?? '').trim().replace(/^url\s*=\s*/i, '');
  const quote = target[0];
  if (quote === '"' || quote === "'") {
    const end = target.indexOf(quote, 1);
    target = end === -1 ? target.slice(1) : target.slice(1, end);
  }
  target = target.trim();
  return target ? { delay, targetUrl: target } : { delay };
}

/**
 * Rule: Meta Refresh Redirect
 *
 * A refresh that moves the page at once is a redirect Google follows:
 * "Google Search interprets instant meta refresh redirects as permanent
 * redirects", and "delayed meta refresh redirects as temporary redirects"
 * (Google Search Central, "Redirects and Google Search",
 * https://developers.google.com/search/docs/crawling-indexing/301-redirects).
 * So an instant one only warns: a server-side 301 or 308 is preferred, and
 * WCAG's H76 lists an instant refresh as a sufficient technique.
 *
 * A delayed redirect, and any refresh that reloads the page, fails: WCAG 2.2
 * F40 (a redirect with a time limit) and F41 (a refresh that reloads the
 * page) are Level A failures, and axe-core's `meta-refresh` rule rates a
 * delayed refresh critical. A delayed redirect also leaves the old URL
 * indexed as a temporary one.
 *
 * `http-equiv` is matched in any letter case, as browsers do.
 */
export const metaRefreshRule = defineRule({
  id: ID,
  name: 'No Meta Refresh Redirect',
  description: 'Checks for meta refresh: an instant redirect warns (use a server-side 301), a delayed redirect or a reload fails',
  category: 'redirect',
  weight: 15,
  run: (context: AuditContext) => {
    const { $ } = context;

    const metaRefresh = $('meta[http-equiv="refresh" i]');

    if (metaRefresh.length === 0) {
      return pass(ID, 'No meta refresh redirect found');
    }

    const content = metaRefresh.first().attr('content') || '';
    const refresh = parseRefresh(content);

    if (!refresh) {
      return pass(ID, `Meta refresh content "${content.slice(0, 80)}" does not start with a delay, so browsers ignore it`, { content });
    }

    const { delay, targetUrl } = refresh;
    const details: Record<string, unknown> = {
      content,
      delay,
      ...(targetUrl && { targetUrl }),
    };

    if (!targetUrl) {
      return fail(
        ID,
        delay === 0
          ? 'Meta refresh reloads the page at once, again and again; remove it'
          : `Meta refresh reloads the page every ${delay}s, which interrupts readers and assistive technology; remove it or let the reader update the page`,
        details
      );
    }

    if (delay > 0) {
      return fail(
        ID,
        `Meta refresh redirects after ${delay}s: Google treats it as temporary, and a timed redirect interrupts readers; use a server-side 301 redirect`,
        details
      );
    }

    return warn(
      ID,
      'Instant meta refresh redirect: Google treats it as permanent, but a server-side 301 or 308 redirect is preferred',
      details
    );
  },
});
