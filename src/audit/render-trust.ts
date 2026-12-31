/** Whether the rendered DOM is the page that was asked for, and all of it */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleOptionValues } from '../types.js';
import { baseUrlOf, finalUrlOf } from '../crawler/url-filter.js';
import { isErrorPage } from '../pages/error-pages.js';
import { TEXT_BLOCK_WORDS } from '../rules/content/keyword-stuffing.js';
import { defaultRuleOptions } from '../rules/define-rule.js';
import { cookieDialogs, textLength } from '../rules/js/utils/page-parts.js';
import { renderedAnotherPage } from '../rules/js/utils/refresh-page.js';
import { ERROR_SCREEN, SIGN_IN_HEADING } from '../rules/local-phrases.js';
import { javascriptRedirectRule } from '../rules/redirect/javascript.js';
import { SERVER_ERROR_LABELS } from '../rules/technical/server-error.js';
import { soft404Rule } from '../rules/technical/soft-404.js';
import { isSignInUrl } from '../rules/visitor-url.js';
import { scriptDialogs } from './script-dialogs.js';

const withoutHash = (url: string): string => url.split('#')[0]!;

/** The address a page's canonical names, or null */
function canonicalOf($: CheerioAPI, base: string): string | null {
  const href = $('link[rel="canonical"]').first().attr('href')?.trim();
  return href && URL.canParse(href, base) ? withoutHash(new URL(href, base).href) : null;
}

/** Whether the browser ended on another address, was answered with an error, or shows a page that names itself another */
function isElsewhere(context: AuditContext, rendered$: CheerioAPI): boolean {
  const asked = withoutHash(new URL(finalUrlOf(context)).href);
  if (context.renderedUrl !== undefined && withoutHash(context.renderedUrl) !== asked) return true;
  if (context.renderedStatus !== undefined && isErrorPage({ statusCode: context.renderedStatus })) return true;
  const base = baseUrlOf(context);
  const named = canonicalOf(rendered$, base);
  return named !== null && named !== asked && named !== canonicalOf(context.$, base);
}

const FAILED = [...ERROR_SCREEN, ...Object.values(SERVER_ERROR_LABELS).map((label) => label.replace(/ \(.*/, ''))];

/** Whether the browser shows an error, a check of the visitor or a sign-in form that the served HTML does not */
async function showsAnErrorScreen(context: AuditContext, rendered: AuditContext): Promise<boolean> {
  const headings = isSignInUrl(finalUrlOf(context)) ? [] : SIGN_IN_HEADING;
  const options: RuleOptionValues = { ...defaultRuleOptions(soft404Rule), extra_title_phrases: [...FAILED, ...headings], extra_body_phrases: FAILED };
  return (await soft404Rule.run(rendered, options)).status === 'fail' && (await soft404Rule.run(context, options)).status !== 'fail';
}

const HIDDEN = '[aria-hidden="true"], [inert], [hidden], [style*="display:none" i], [style*="display: none" i], noscript, template';

/** The paragraphs of a sentence or more, spaces left out */
function paragraphs($: CheerioAPI): string[] {
  return $('p').toArray().map((el) => $(el).text()).filter((text) => text.trim().split(/\s+/).length >= TEXT_BLOCK_WORDS).map((text) => text.replace(/\s+/g, ''));
}

/** Whether a paragraph the served HTML shows is nowhere in the browser */
function lostText(served$: CheerioAPI, rendered$: CheerioAPI): boolean {
  const kept = new Set(paragraphs(rendered$));
  const dialogs = [...cookieDialogs(served$)] as Element[];
  const lost = (el: Element): boolean => {
    const text = served$(el).text();
    if (text.trim().split(/\s+/).length < TEXT_BLOCK_WORDS || kept.has(text.replace(/\s+/g, ''))) return false;
    return served$(el).closest(HIDDEN).length === 0 && !dialogs.some((dialog) => served$(dialog).find(el).length > 0);
  };
  return (served$('p').toArray() as Element[]).some(lost);
}

/** The text a screen reader is given: an open dialog takes the page behind it away with `aria-hidden` or `inert`, and every fault in it */
const readableLength = ($: CheerioAPI, besides: readonly Element[] = []): number => textLength($, false, [...$('[aria-hidden="true"], [inert]').toArray(), ...besides]);

/**
 * Whether the rendered DOM is this page's own and whole: no other page, no check
 * of a protection service, no error, not half empty or behind a dialog.
 *
 * @param rendered - The page's context with the rendered document in place of the served one
 */
export async function isTrusted(context: AuditContext, rendered: AuditContext): Promise<boolean> {
  if (renderedAnotherPage('rendered-verdict', context) || isElsewhere(context, rendered.$)) return false;
  const shown = readableLength(rendered.$, scriptDialogs(context.$, rendered.$));
  const served = readableLength(context.$);
  if (shown === 0 || shown < served / 2) return false;
  // Less text, and a paragraph gone: read before all of it was there. A script
  // that adds text and takes one closed notice away has left the page whole
  if (shown < served && lostText(context.$, rendered.$)) return false;
  if ((await javascriptRedirectRule.run(context)).status === 'warn') return false;
  return !(await showsAnErrorScreen(context, rendered));
}
