/**
 * The rules that read the page a second time, as the browser shows it, before
 * they report something.
 *
 * A page's `$`, links, images and figures come from the HTML the server sends.
 * A site that builds its footer with JavaScript links its privacy policy all
 * the same, and a visitor's screen reader reads the `lang` a script set. So a
 * rule about what a visitor meets, and only when it is about to warn or fail,
 * is run once more on the rendered DOM, where there is one to trust. If it
 * passes there, it passes, and says that this takes JavaScript.
 *
 * Every other rule keeps to the served HTML on purpose: what a browser repairs
 * (`content-broken-html`, `htmlval-*`), what crawlers that run no JavaScript
 * read (`geo-content-structure`), and what the `js-*` rules compare themselves.
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, AuditRule, RuleOptionValues, RuleResult } from '../types.js';
import { documentBaseUrl, documentLists } from '../crawler/fetcher.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { indexSelections } from '../pages/page-document.js';
import { parseHtml } from '../pages/parse-html.js';
import { namedHidden, NOT_DRAWN } from '../rules/a11y/visible-text.js';
import { warn } from '../rules/define-rule.js';
import { cookieDialogs, textLength } from '../rules/js/utils/page-parts.js';
import { renderedAnotherPage } from '../rules/js/utils/refresh-page.js';
import { javascriptRedirectRule } from '../rules/redirect/javascript.js';
import { soft404Rule } from '../rules/technical/soft-404.js';

/** Rules about what a visitor meets */
export const READ_AGAIN_WHEN_RENDERED: ReadonlySet<string> = new Set([
  'a11y-aria-labels',
  'a11y-form-labels',
  'a11y-landmark-regions',
  'a11y-link-text',
  'a11y-main-landmark',
  'a11y-skip-link',
  'a11y-table-caption',
  'content-heading-hierarchy',
  'content-hidden-text',
  'eeat-about-page',
  'eeat-contact-page',
  'eeat-privacy-policy',
  'i18n-lang-attribute',
  'images-alt-present',
  'images-alt-quality',
  'images-figure-captions',
  'links-dead-end-pages',
  'links-internal-present',
  'schema-breadcrumb',
  'schema-present',
  'social-profiles',
]);

/**
 * Of those, the ones for which being in the served HTML matters by itself, and
 * no `js-*` rule says that it is not: they still warn, and name the reason.
 */
const STILL_WARNS: ReadonlySet<string> = new Set(['schema-breadcrumb', 'schema-present']);

type Lists = ReturnType<typeof documentLists>;

/** One reading of the rendered page */
interface RenderedDocument {
  html: string;
  $: CheerioAPI;
  lists: () => Lists;
}

const readings = new WeakMap<CheerioAPI, Promise<RenderedDocument[]>>();

/** The hosts whose links the page's own list calls internal, for a list read from another document of it */
function internalHostsOf(context: AuditContext): { has(host: string): boolean } {
  const hosts = new Set([new URL(finalUrlOf(context)).host]);
  for (const link of context.links) if (link.isInternal && URL.canParse(link.href)) hosts.add(new URL(link.href).host);
  return { has: (host) => hosts.has(host) || context.isInternalHost?.(host) === true };
}

/** The text a screen reader is given: an open dialog takes the page behind it away with `aria-hidden` or `inert`, and every fault in it */
const readableLength = ($: CheerioAPI): number => textLength($, false, $('[aria-hidden="true"], [inert]').toArray());

/** Whether the rendered DOM is this page's own and whole: no other page, no check of a protection service, no error, not half empty or behind a dialog */
async function isTrusted(context: AuditContext, rendered: RenderedDocument): Promise<boolean> {
  if (renderedAnotherPage('rendered-verdict', context)) return false;
  const shown = readableLength(rendered.$);
  if (shown === 0 || shown < readableLength(context.$) / 2) return false;
  if ((await javascriptRedirectRule.run(context)).status === 'warn') return false;
  return (await soft404Rule.run(viewOf(context, rendered))).status !== 'fail';
}

/** The policy named in the notice of a form's captcha, which is not the site's */
const CAPTCHA_POLICY = 'a[href^="https://policies.google.com/"]';

/** What a script adds that says nothing of the site: the cookie dialog, and the links of a captcha's notice */
const besidesThePage = ($: CheerioAPI) => [...cookieDialogs($), ...$(CAPTCHA_POLICY).toArray()];

/** What takes an element away from every reader, or from a screen reader */
const HIDING = ['class', 'style', 'hidden', 'inert', 'aria-hidden'] as const;

const hidesItself = ($: CheerioAPI, el: Element): boolean =>
  $(el).is(`[inert], [aria-hidden="true"], ${NOT_DRAWN}, [style*="visibility:hidden" i], [style*="visibility: hidden" i]`) || namedHidden($, el) !== null;

/**
 * The parts a script closed, each with its element in the served HTML, where it
 * is open: an answer of an accordion or a menu. Rules pass over what is closed,
 * and a fault in it is still there when a visitor opens it.
 */
function closedByScript(served$: CheerioAPI, rendered$: CheerioAPI): Array<{ closed: Element; open: Element }> {
  return rendered$('body *').toArray().flatMap((closed) => {
    const { id, class: names = '' } = closed.attribs;
    if ((!id && !names.trim()) || !hidesItself(rendered$, closed)) return [];
    const classes = new Set(names.split(/\s+/));
    const open = (served$(closed.name).toArray() as Element[]).find((el) => {
      const own = (el.attribs['class'] ?? '').split(/\s+/).filter(Boolean);
      return (id ? el.attribs['id'] === id : own.length > 0 && own.every((name) => classes.has(name))) && !hidesItself(served$, el);
    });
    return open ? [{ closed, open }] : [];
  });
}

/**
 * The rendered page, and the same without what {@link besidesThePage} finds and
 * with what {@link closedByScript} finds open again: a link to a privacy policy
 * that only the cookie dialog holds is gone with a click, while a field without a
 * name in it is still met. None when the render is not to be trusted.
 */
async function readRendered(context: AuditContext, rendered$: CheerioAPI): Promise<RenderedDocument[]> {
  const html = context.renderedHtml ?? rendered$.html();
  const read = ($: CheerioAPI): RenderedDocument => {
    let lists: Lists | undefined;
    return { html, $, lists: () => (lists ??= documentLists($, documentBaseUrl($, finalUrlOf(context)), internalHostsOf(context))) };
  };
  const rendered = read(rendered$);
  if (!(await isTrusted(context, rendered))) return [];
  if (besidesThePage(rendered$).length === 0 && closedByScript(context.$, rendered$).length === 0) return [rendered];
  const without$ = parseHtml(html);
  for (const el of besidesThePage(without$)) without$(el).remove();
  for (const { closed, open } of closedByScript(context.$, without$)) {
    for (const name of HIDING) {
      if (open.attribs[name] === undefined) delete closed.attribs[name];
      else closed.attribs[name] = open.attribs[name];
    }
  }
  return [rendered, read(indexSelections(without$))];
}

/** The page's context with the rendered document in place of the served one */
function viewOf(context: AuditContext, { html, $, lists }: RenderedDocument): AuditContext {
  const view = Object.create(context, {
    html: { value: html, enumerable: true },
    $: { value: $, enumerable: true },
    rendered$: { value: $, enumerable: true },
  }) as AuditContext;
  for (const key of ['links', 'invalidLinks', 'specialLinks', 'images', 'files', 'figures', 'inlineSvgs', 'pictureElements'] as const) {
    Object.defineProperty(view, key, { get: () => lists()[key], enumerable: true });
  }
  return view;
}

/**
 * Run a rule on a page, and for {@link READ_AGAIN_WHEN_RENDERED} let a finding
 * stand only if the rendered page has it too. A skip link has to be there: that a
 * page seems to need none once its scripts have run is no answer to a missing one.
 */
export async function runOnPage(rule: AuditRule, context: AuditContext, options?: RuleOptionValues): Promise<RuleResult> {
  const served = await rule.run(context, options);
  if (!READ_AGAIN_WHEN_RENDERED.has(rule.id) || (served.status !== 'warn' && served.status !== 'fail')) return served;
  const rendered$ = context.rendered$;
  if (!rendered$) return served;

  let shown: RuleResult | undefined;
  try {
    let documents = readings.get(rendered$);
    if (!documents) readings.set(rendered$, (documents = readRendered(context, rendered$)));
    for (const document of await documents) {
      shown = await rule.run(viewOf(context, document), options);
      if (shown.status !== 'pass' || (rule.id === 'a11y-skip-link' && !shown.details?.skipLink)) return served;
    }
  } catch {
    // The finding about the served HTML was measured, whatever failed after it
    return served;
  }
  if (!shown) return served;

  const servedHtml = { status: served.status, message: served.message };
  if (STILL_WARNS.has(rule.id)) {
    return warn(rule.id, `Only once JavaScript has run: ${shown.message}. The HTML the server sends: ${served.message}`, {
      ...served.details,
      onlyWithJavaScript: true,
      recommendation: 'Put the structured data in the HTML the server sends: crawlers that run no JavaScript do not see it, and others see it later',
    });
  }
  return { ...shown, message: `Once JavaScript has run: ${shown.message}`, details: { ...shown.details, servedHtml } };
}
