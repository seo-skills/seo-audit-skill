import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';
import { judgeRobotsTargets, TARGET_AGENT } from '../../crawler/robots.js';
import { isActionUrl, isVisitorUrl } from '../visitor-url.js';

const SAMPLE_LIMIT = 8;

/**
 * The URL an href leads to when it is another page of the site.
 * Relative URLs are internal. Fragments, mailto, tel, and javascript are not links.
 */
function internalTarget(href: string, context: AuditContext): string | undefined {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('?')) return undefined;
  if (/^(?:mailto|tel|javascript|data):/i.test(trimmed)) return undefined;

  try {
    const page = new URL(finalUrlOf(context));
    const target = new URL(trimmed, baseUrlOf(context));
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return undefined;
    if (target.host !== page.host && context.isInternalHost?.(target.host) !== true) return undefined;
    target.hash = '';
    page.hash = '';
    // "Cancel reply" leads to #respond on this page, written with its full address
    return target.href === page.href ? undefined : target.href;
  } catch {
    return undefined;
  }
}

/**
 * Rule: nofollow on an internal link
 *
 * rel=nofollow on a link to your own host tells crawlers to ignore that
 * edge. External and sponsored links are covered by links-nofollow-appropriate.
 *
 * Where the target is nothing to crawl, nofollow is right or changes nothing:
 * an address that acts ("add to basket"), a sign-in, account or basket page,
 * and one the site's robots.txt keeps Googlebot from. Those are counted apart.
 */
export const nofollowInternalRule = defineRule({
  id: 'links-nofollow-internal',
  name: 'Nofollow On Internal Links',
  description: 'Checks that same-host links do not carry rel=nofollow',
  category: 'links',
  weight: 4,
  run: (context: AuditContext) => {
    const nofollowed: Array<{ href: string; text: string; target: string }> = [];

    context.$('a[href]').each((_, el) => {
      const node = context.$(el);
      const rel = (node.attr('rel') || '').toLowerCase().split(/\s+/);
      if (!rel.includes('nofollow')) return;
      const href = node.attr('href') || '';
      const target = internalTarget(href, context);
      if (target === undefined) return;
      nofollowed.push({ target, href, text: node.text().replace(/\s+/g, ' ').trim().slice(0, 80) });
    });

    const robots = nofollowed.length > 0 ? judgeRobotsTargets(context, nofollowed.map(({ target }) => target), TARGET_AGENT) : undefined;
    const disallowed = new Set(robots?.kind === 'judged' ? robots.blocked.map(({ url }) => url) : []);
    const found = nofollowed.filter(({ target }) => !isActionUrl(target) && !isVisitorUrl(target) && !disallowed.has(target));
    const notForCrawlers = nofollowed.length - found.length;

    if (found.length === 0) {
      const message =
        notForCrawlers === 0
          ? 'No internal links carry rel=nofollow'
          : `No internal link to a page for search carries rel=nofollow; ${counted(notForCrawlers, 'that does leads', 'that do lead')} to an action, a visitor's own page or an address robots.txt disallows`;
      return pass('links-nofollow-internal', message, { links: [], ...(notForCrawlers > 0 && { notForCrawlers }) });
    }

    return warn(
      'links-nofollow-internal',
      `${counted(found.length, 'internal link')} ${agree(found.length, 'carries', 'carry')} rel=nofollow`,
      {
        linkCount: found.length,
        links: found.slice(0, SAMPLE_LIMIT).map(({ href, text }) => ({ href, text })),
        ...(notForCrawlers > 0 && { notForCrawlers }),
        recommendation:
          'Remove nofollow from links to your own pages. Keep it for untrusted, sponsored, or user-generated external links.',
      }
    );
  },
});
