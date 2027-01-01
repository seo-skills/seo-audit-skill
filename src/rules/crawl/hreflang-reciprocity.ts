import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { incomingHreflang, resolveCanonical, resolveHreflangOut, lookupPage, isSameUrl } from './site-page-utils.js';
import { pageOutcome } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { nameable } from '../i18n/language-tag.js';

const primary = (code: string): string => code.toLowerCase().split(/[-_]/)[0]!;

const withoutQuery = (url: string): string => url.replace(/[?#].*$/, '').replace(/\/+$/, '');

/** The language a page is in: the code its own set gives it, else its `lang` */
function languageOf(site: SiteContext, key: string, info: Pick<SitePageInfo, 'hreflangOut' | 'lang'>): string | undefined {
  const code = Object.entries(info.hreflangOut).find(([code, url]) => code.toLowerCase() !== 'x-default' && site.normalize(url) === key)?.[0] ?? info.lang;
  return code === undefined ? undefined : primary(code);
}

/**
 * How many other pages in this page's language give the target the same code.
 * A page has one counterpart in each language, so a target many of them name is
 * a section's front page and not the translation of each. Regions of one
 * language (`de-AT`, `de-CH`) do share a counterpart, and name each other.
 */
function rivalsFor(site: SiteContext, own: { key: string; language: string; targets: ReadonlySet<string> }, code: string, target: string): number {
  const rivals = new Set<string>();
  for (const { source, code: given, repeated } of incomingHreflang(site, target)) {
    if (repeated || source === own.key || source === site.normalize(target) || given.toLowerCase() !== code.toLowerCase() || own.targets.has(source)) continue;
    const info = site.pages!.get(source)!;
    if (languageOf(site, source, info) !== own.language || Object.values(info.hreflangOut).some((url) => site.normalize(url) === own.key)) continue;
    rivals.add(source);
  }
  return rivals.size;
}

/** What to do where no return tag came back: an address that redirects is an old one, and the tag to correct is on this page */
function returnAdvice(missing: ReadonlyArray<{ code: string; target: string; redirectsTo?: string }>): string {
  const moved = missing.filter((entry) => entry.redirectsTo !== undefined);
  const addReturn = 'Add reciprocal hreflang annotations on the target pages pointing back at this URL.';
  const [first] = moved;
  if (!first) return addReturn;
  const correct = `Correct the annotation on this page: ${advisedAddress(first.target)} redirects to ${advisedAddress(first.redirectsTo)}, so give ${nameable(first.code, 'that version')} the current address of the translation, or remove the tag when there is none.`;
  return moved.length === missing.length ? correct : `${correct} For the targets that do not redirect: ${addReturn[0]!.toLowerCase()}${addReturn.slice(1)}`;
}

export const hreflangReciprocityRule = defineRule({
  id: 'crawl-hreflang-reciprocity',
  name: 'Hreflang Reciprocity',
  description:
    'Checks that crawled hreflang targets annotate this page in return (return tags)',
  category: 'crawl',
  weight: 6,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-reciprocity',
        'Checking hreflang return tags needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const own = resolveHreflangOut(context);
    const annotations = Object.entries(own);
    if (annotations.length === 0) {
      return pass('crawl-hreflang-reciprocity', 'No hreflang annotations on this page');
    }

    // The code this page has in its own set, when the set names it by another address
    const language = context.$('html').attr('lang')?.trim().toLowerCase();
    const key = site.normalize(finalUrlOf(context));
    const ownLanguage = languageOf(site, key, { hreflangOut: own, ...(language && { lang: language }) });
    const targets = new Set(Object.values(own).map((url) => site.normalize(url)));
    const ownCode = Object.keys(own).find((code) => code.toLowerCase() === language);
    const missingReturn: Array<{ code: string; target: string; namesInstead?: string; sharedWith?: number; withoutParameters?: true; redirectsTo?: string }> = [];
    let unknown = 0;
    // `/a?ref=1` whose canonical is `/a`: the set belongs to `/a`, and a return tag names that
    const canonical = resolveCanonical(context);
    const elsewhere = canonical && landingKey(site, canonical) !== landingKey(site, finalUrlOf(context)) ? canonical : undefined;
    let toCanonical = 0;
    for (const [code, targetUrl] of annotations) {
      const target = lookupPage(site, targetUrl);
      // One the crawl could not load, or that answered an error or a bot check, has no annotations to read
      if (!target || pageOutcome(target) !== 'ok') {
        unknown++;
        continue;
      }
      const reciprocates = Object.values(target.hreflangOut).some((back) =>
        // A return link names the URL that served this page, or the one requested
        isSameUrl(site, back, finalUrlOf(context)) || isSameUrl(site, back, context.url)
      );
      if (!reciprocates && elsewhere && Object.values(target.hreflangOut).some((back) => isSameUrl(site, back, elsewhere))) {
        toCanonical++;
      } else if (!reciprocates) {
        const instead = ownCode === undefined ? undefined : target.hreflangOut[ownCode];
        // Both sides name the same address for this page's language, and it is not this page's
        const alias = instead !== undefined && isSameUrl(site, instead, own[ownCode!]) && !isSameUrl(site, instead, targetUrl) ? instead : undefined;
        // `/list?page=3` that gives `/list` for its own language: the wrong address is here, not on `/list`
        const withoutParameters =
          !alias && ownLanguage === primary(code) && new URL(finalUrlOf(context)).search !== '' && withoutQuery(finalUrlOf(context)) === withoutQuery(targetUrl) && !targetUrl.includes('?');
        const sharedWith = alias || withoutParameters || ownLanguage === undefined ? 0 : rivalsFor(site, { key, language: ownLanguage, targets }, code, targetUrl);
        const landing = landingKey(site, targetUrl);
        const redirectsTo = landing === site.normalize(targetUrl) ? undefined : landing;
        missingReturn.push({ code, target: targetUrl, ...(redirectsTo && { redirectsTo }), ...(alias && { namesInstead: alias }), ...(withoutParameters && { withoutParameters }), ...(sharedWith > 0 && { sharedWith }) });
      }
    }

    if (unknown === annotations.length) {
      return notMeasured(
        'crawl-hreflang-reciprocity',
        'None of the hreflang targets were crawled, so their return tags cannot be checked',
        { hreflangCount: annotations.length, targetsCrawled: 0 }
      );
    }

    if (missingReturn.length > 0) {
      const alias = missingReturn.find((entry) => entry.namesInstead)?.namesInstead;
      const bare = missingReturn.find((entry) => entry.withoutParameters);
      const shared = missingReturn.find((entry) => entry.sharedWith);
      const why = alias
        ? `; for ${ownCode} the set names ${alias}, not the address of this page`
        : bare
          ? `; ${bare.target} is this page's address without its parameters, so the tag to correct is on this page`
          : shared
            ? `; ${shared.target} is also the ${shared.code} version of ${counted(shared.sharedWith!, 'other page', 'other pages')} in this language, so it is not the translation of this one`
            : '';
      return warn(
        'crawl-hreflang-reciprocity',
        `${counted(missingReturn.length, 'hreflang target does', 'hreflang targets do')} not annotate this page in return${why}`,
        {
          missingReturn: missingReturn.slice(0, 10),
          hreflangCount: annotations.length,
          targetsCrawled: annotations.length - unknown,
          uncheckedTargets: unknown,
          ...(toCanonical > 0 && { canonical: elsewhere, annotateCanonical: toCanonical }),
          recommendation: alias
            ? `Use one address for the ${nameable(ownCode, 'same')} page: put the address this page is served at in the whole hreflang set, or serve and canonicalise the page at ${advisedAddress(alias)}.`
            : bare
              ? `Correct the annotation on this page: give ${nameable(bare.code, 'that version')} the address of this page with its parameters, or leave the set out of a copy that names another canonical. Do not add this address to ${advisedAddress(bare.target)}.`
              : shared
                ? `Correct the annotation on this page: point ${nameable(shared.code, 'that version')} at the translation of this page, or leave it out when there is none. A tag back from ${advisedAddress(shared.target)} would not make it the counterpart.`
                : returnAdvice(missingReturn),
        }
      );
    }

    if (toCanonical > 0) {
      return notMeasured(
        'crawl-hreflang-reciprocity',
        `Not compared: this page names ${elsewhere} as its canonical, and that is the address the hreflang targets annotate`,
        { hreflangCount: annotations.length, targetsCrawled: annotations.length - unknown, uncheckedTargets: unknown, canonical: elsewhere, annotateCanonical: toCanonical },
        'not-compared'
      );
    }

    return pass(
      'crawl-hreflang-reciprocity',
      'All crawled hreflang targets annotate this page in return',
      { hreflangCount: annotations.length, targetsCrawled: annotations.length - unknown, uncheckedTargets: unknown }
    );
  },
});
