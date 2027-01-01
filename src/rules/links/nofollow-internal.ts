import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';
import { judgeRobotsTargets, TARGET_AGENT } from '../../crawler/robots.js';
import { urlServiceFor } from '../../net/url-service.js';
import { observationFor } from '../../site/first-hops.js';
import { inTemplate } from '../../crawler/image-source.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { isHiddenMailUrl } from '../../site/hidden-mail.js';
import { isActionUrl, isVisitorUrl } from '../visitor-url.js';

const SAMPLE_LIMIT = 8;

/**
 * The URL an href leads to when it is another page of the site.
 * Relative URLs are internal. Fragments, mailto, tel, and javascript are not links,
 * nor is a mail address Cloudflare hid.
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
    if (isHiddenMailUrl(target.href)) return undefined;
    // "Cancel reply" leads to #respond on this page, written with its full address
    return target.href === page.href ? undefined : target.href;
  } catch {
    return undefined;
  }
}

/**
 * Whether an address only passes a visitor on, as an advert's click counter
 * does (`?route=ad/redirect&ad_id=1469`): it answers with a temporary redirect,
 * so there is no page a followed link would help. A page that moved for good
 * answers 301 or 308, and a nofollow on a link to it is still reported.
 *
 * `links-broken-internal` asks for every link's status; only one that ended
 * elsewhere is asked for its first answer, which `links-redirect-chains` shares.
 */
async function onlyPassesOn(context: AuditContext, url: string): Promise<boolean> {
  let first: { status: number } | undefined = observationFor(context.site, url);
  if (!first && context.urls) {
    try {
      const info = await context.urls.status(url);
      if (info.status === 0 || info.finalUrl === url) return false;
      first = await urlServiceFor(context).firstHop(url);
    } catch (error) {
      rethrowIfAborted(error, context.signal);
    }
  }
  return first !== undefined && [302, 303, 307].includes(first.status);
}

/**
 * Rule: nofollow on an internal link
 *
 * rel=nofollow on a link to your own host tells crawlers to ignore that
 * edge. External and sponsored links are covered by links-nofollow-appropriate.
 *
 * Where the target is nothing to crawl, nofollow is right or changes nothing:
 * an address that acts ("add to basket", "share"), a sign-in, account or basket page,
 * one that only passes the visitor on, and one the site's robots.txt keeps
 * Googlebot from. Those are counted apart.
 */
export const nofollowInternalRule = defineRule({
  id: 'links-nofollow-internal',
  name: 'Nofollow On Internal Links',
  description: 'Checks that same-host links do not carry rel=nofollow',
  category: 'links',
  weight: 4,
  run: async (context: AuditContext) => {
    const nofollowed: Array<{ href: string; text: string; target: string }> = [];
    let paidOrHidden = 0;

    context.$('a[href]').each((_, el) => {
      const node = context.$(el);
      const rel = (node.attr('rel') || '').toLowerCase().split(/\s+/);
      if (!rel.includes('nofollow') || inTemplate(el)) return;
      const href = node.attr('href') || '';
      const target = internalTarget(href, context);
      if (target === undefined) return;
      // Paid for, or a link no visitor is shown: nofollow is right on both
      if (rel.includes('sponsored') || (node.attr('hidden') !== undefined && node.text().trim() === '' && node.children().length === 0)) {
        paidOrHidden++;
        return;
      }
      nofollowed.push({ target, href, text: node.text().replace(/\s+/g, ' ').trim().slice(0, 80) });
    });

    const robots = nofollowed.length > 0 ? judgeRobotsTargets(context, nofollowed.map(({ target }) => target), TARGET_AGENT) : undefined;
    const disallowed = new Set(robots?.kind === 'judged' ? robots.blocked.map(({ url }) => url) : []);
    const toPages = nofollowed.filter(({ target }) => !isActionUrl(target) && !isVisitorUrl(target) && !disallowed.has(target));
    const passedOn = await Promise.all(toPages.map(({ target }) => onlyPassesOn(context, target)));
    const found = toPages.filter((_, i) => !passedOn[i]);
    const notForCrawlers = nofollowed.length - found.length + paidOrHidden;

    if (found.length === 0) {
      const message =
        notForCrawlers === 0
          ? 'No internal links carry rel=nofollow'
          : `No internal link to a page for search carries rel=nofollow; ${counted(notForCrawlers, 'that does is', 'that do are')} paid or hidden, or lead to an action, a visitor's own page, a click counter or an address robots.txt disallows`;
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
