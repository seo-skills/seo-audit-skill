import type { AuditContext, RuleResult } from '../../../types.js';
import { notMeasured } from '../../define-rule.js';
import { isBotProtection } from '../../../pages/bot-protection.js';
import { parseRefresh } from '../../redirect/refresh.js';
import { baseUrlOf, finalUrlOf } from '../../../crawler/url-filter.js';

const withoutHash = (url: string) => url.split('#')[0];

/**
 * The other page a `<meta http-equiv="refresh">` or a `Refresh` header sends
 * the browser to, or null. A refresh that reloads the page itself is not one.
 */
export function refreshTarget(context: AuditContext): { url: string; delay: number; content: string } | null {
  const content = context.$('meta[http-equiv="refresh" i]').first().attr('content') ?? context.headers['refresh'];
  const refresh = content === undefined ? null : parseRefresh(content);
  if (!content || !refresh?.targetUrl) return null;
  try {
    const url = new URL(refresh.targetUrl, baseUrlOf(context)).href;
    if (withoutHash(url) === withoutHash(new URL(finalUrlOf(context)).href)) return null;
    return { url, delay: refresh.delay, content };
  } catch {
    return null;
  }
}

/**
 * Whether the browser was shown a page of a bot protection service: the server
 * may answer our request with the page and the browser's with a check. The
 * service's scripts can stand on the site's own pages too, which have a heading
 * or a link, and a check of the browser has neither.
 */
function isProtectionRender({ rendered$, renderedHtml, headers }: AuditContext): boolean {
  if (!rendered$ || rendered$('h1, a[href]').length > 0) return false;
  // The status of the browser's own request is not kept, so one that such a page is sent with stands in for it
  const { 'cf-mitigated': _, 'x-amzn-waf-action': __, ...others } = headers;
  return isBotProtection({ statusCode: 403, headers: others, html: renderedHtml ?? rendered$.html() });
}

/**
 * The answer of a rule that reads what the browser saw, where bot protection
 * answered the browser or our own request in place of the site.
 *
 * @returns The not-measured result, or null when both saw the site's page
 */
export function protectionAnswered(ruleId: string, context: AuditContext): RuleResult | null {
  if (!isBotProtection(context) && !isProtectionRender(context)) return null;
  return notMeasured(ruleId, 'A bot protection page answered in place of this page, so what JavaScript does on it is not known', undefined, 'could-not-verify');
}

/**
 * The answer of a rule that compares the HTML with the rendered DOM, on a page
 * the browser left through a refresh, or never saw: the DOM it holds is another page's, so
 * a difference says nothing of JavaScript. A refresh still in the rendered DOM
 * had not fired yet, and the page is judged as any other.
 *
 * @returns The not-measured result, or null when the DOM is this page's own
 */
export function renderedAnotherPage(ruleId: string, context: AuditContext): RuleResult | null {
  if (!context.rendered$) return null;
  const blocked = protectionAnswered(ruleId, context);
  if (blocked) return blocked;
  const target = refreshTarget(context);
  if (!target) return null;
  const stillThere = context
    .rendered$('meta[http-equiv="refresh" i]')
    .toArray()
    .some((el) => el.attribs['content'] === target.content);
  // A header leaves no trace in the DOM: only an instant one has surely fired
  const fromHeader = context.$('meta[http-equiv="refresh" i]').length === 0;
  if (stillThere || (fromHeader && target.delay > 0)) return null;
  return notMeasured(
    ruleId,
    `This page sends the browser on to ${target.url} with a refresh, so the rendered DOM is that page's, not this one's`,
    { refreshTarget: target.url },
    'not-applicable'
  );
}
