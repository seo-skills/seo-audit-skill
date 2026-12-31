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
import type { AuditContext, AuditRule, RuleOptionValues, RuleResult } from '../types.js';
import { documentBaseUrl, listReaders } from '../crawler/fetcher.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { indexSelections } from '../pages/page-document.js';
import { parseHtml } from '../pages/parse-html.js';
import { warn } from '../rules/define-rule.js';
import { cookieDialogs } from '../rules/js/utils/page-parts.js';
import { isTrusted } from './render-trust.js';
import { scriptDialogs } from './script-dialogs.js';
import { closedByScript, reopen } from './served-elements.js';
import { sharedNames } from './shared-names.js';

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

type Readers = ReturnType<typeof listReaders>;
type Lists = Pick<AuditContext, 'links' | 'invalidLinks' | 'specialLinks' | 'images' | 'files' | 'figures' | 'inlineSvgs' | 'pictureElements'>;

/** One reading of the rendered page */
interface RenderedDocument {
  html: string;
  $: CheerioAPI;
  /** The document's own lists, each read once and only if a rule asks */
  lists: Readonly<Lists>;
}

/** The rendered page as it is; the rest is asked for only once a rule passes on it */
interface Reading {
  page: RenderedDocument;
  isTrusted: () => Promise<boolean>;
  bare: () => RenderedDocument | null;
}

const readings = new WeakMap<CheerioAPI, Reading>();

/** The hosts whose links the page's own list calls internal, for a list read from another document of it */
function internalHostsOf(context: AuditContext): { has(host: string): boolean } {
  const hosts = new Set([new URL(finalUrlOf(context)).host]);
  for (const link of context.links) if (link.isInternal && URL.canParse(link.href)) hosts.add(new URL(link.href).host);
  return { has: (host) => hosts.has(host) || context.isInternalHost?.(host) === true };
}

/** The policy named in the notice of a form's captcha, which is not the site's */
const CAPTCHA_POLICY = 'a[href^="https://policies.google.com/"]';

/**
 * Take from a rendered document what proves nothing. The windows a script adds,
 * and the links of a captcha's notice, are not the page's: a link to a privacy
 * policy that only the cookie dialog holds is gone with a click. What a script
 * closed is opened again, and a name it gave to many elements alike is none.
 *
 * @returns Whether there was anything of the kind
 */
function strip(served$: CheerioAPI, $: CheerioAPI, change: boolean): boolean {
  const besides = [...cookieDialogs($), ...scriptDialogs(served$, $), ...$(CAPTCHA_POLICY).toArray()];
  const parts = closedByScript(served$, $);
  const names = sharedNames(served$, $);
  if (change) {
    for (const part of parts) reopen(part);
    for (const { el, attribute } of names) delete el.attribs[attribute];
    for (const el of besides) $(el).remove();
  }
  return besides.length + parts.length + names.length > 0;
}

function readRendered(context: AuditContext, rendered$: CheerioAPI): Reading {
  const html = context.renderedHtml ?? rendered$.html();
  const read = ($: CheerioAPI): RenderedDocument => {
    const known = new Map<keyof Readers, unknown>();
    let readers: Readers | undefined;
    const list = <K extends keyof Readers>(key: K): ReturnType<Readers[K]> => {
      readers ??= listReaders($, documentBaseUrl($, finalUrlOf(context)), internalHostsOf(context));
      if (!known.has(key)) known.set(key, readers[key]());
      return known.get(key) as ReturnType<Readers[K]>;
    };
    const lists: Lists = {
      get links() { return list('anchors').links; },
      get invalidLinks() { return list('anchors').invalidLinks; },
      get specialLinks() { return list('specialLinks'); },
      get images() { return list('images'); },
      get files() { return list('files'); },
      get figures() { return list('figures'); },
      get inlineSvgs() { return list('inlineSvgs'); },
      get pictureElements() { return list('pictureElements'); },
    };
    return { html, $, lists };
  };
  const page = read(indexSelections(rendered$));
  let trusted: Promise<boolean> | undefined;
  let bare: RenderedDocument | null | undefined;
  return {
    page,
    isTrusted: () => (trusted ??= isTrusted(context, viewOf(context, page))),
    bare: () => {
      if (bare === undefined) {
        bare = null;
        if (strip(context.$, rendered$, false)) {
          const $ = parseHtml(html);
          strip(context.$, $, true);
          // Its selections are kept from here on, once it changes no more
          bare = read(indexSelections($));
        }
      }
      return bare;
    },
  };
}

/** The page's context with the rendered document in place of the served one */
function viewOf(context: AuditContext, { html, $, lists }: RenderedDocument): AuditContext {
  const view = Object.create(context, {
    html: { value: html, enumerable: true },
    $: { value: $, enumerable: true },
    rendered$: { value: $, enumerable: true },
  }) as AuditContext;
  for (const key of ['links', 'invalidLinks', 'specialLinks', 'images', 'files', 'figures', 'inlineSvgs', 'pictureElements'] as const) {
    Object.defineProperty(view, key, { get: () => lists[key], enumerable: true });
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

  const passes = (result: RuleResult): boolean => result.status === 'pass' && (rule.id !== 'a11y-skip-link' || Boolean(result.details?.skipLink));
  let shown: RuleResult;
  try {
    let reading = readings.get(rendered$);
    if (!reading) readings.set(rendered$, (reading = readRendered(context, rendered$)));
    shown = await rule.run(viewOf(context, reading.page), options);
    if (!passes(shown) || !(await reading.isTrusted())) return served;
    const bare = reading.bare();
    if (bare) shown = await rule.run(viewOf(context, bare), options);
    if (!passes(shown)) return served;
  } catch {
    // The finding about the served HTML was measured, whatever failed after it
    return served;
  }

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
