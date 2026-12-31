/** The social tags and languages sections, which say what the checks found */
import type { BarDraft, ReportSource, RuleCount, SectionDraft } from './draft.js';
import { HTML_PAGES, notStored, valueBars } from './parts.js';

const NO_RULES = (what: string) => `The ${what} checks did not run in this audit, or it did not keep their counts.`;

/**
 * What is wrong on the pages a check failed or warned on. The name of a check
 * says what is right ("Share Image Loads"), so beside a number of problems it
 * reads as the opposite.
 */
const PROBLEMS: Readonly<Record<string, string>> = {
  'social-og-image-reachable': 'Share image does not load, or has the wrong type, size or shape',
  'social-og-image-size': 'Declared share image size is not the real one',
  'social-og-url-canonical': 'og:url is not the canonical',
  'social-duplicate-og': 'Share title or description also on another page',
  'social-meta-multiple': 'A share tag has more than one value',
  'social-twitter-attribute': 'A twitter: tag is written wrong',
  'social-tags-in-body': 'Share tags written in the body',
  'social-share-buttons': 'No share buttons, or for one platform only',
  'social-profiles': 'Links to fewer than three social profiles',
  'i18n-hreflang': 'Hreflang tags missing, wrong or incomplete',
  'i18n-hreflang-return-links': 'Hreflang does not list the page itself',
  'i18n-hreflang-region': 'Hreflang region is not a country',
  'i18n-hreflang-relative-url': 'Hreflang address is not a full URL',
  'i18n-hreflang-conflicting': 'Hreflang tags contradict each other',
  'i18n-hreflang-lang-mismatch': 'Page language differs from its hreflang',
  'i18n-hreflang-multiple-methods': 'Hreflang in both the HTML and the HTTP header',
  'i18n-hreflang-to-non-canonical': 'Hreflang names the page by an address that is not its canonical',
  'i18n-hreflang-to-noindex': 'Noindex page has hreflang',
  'i18n-hreflang-to-redirect': 'Hreflang points to a redirect, or to http',
  'i18n-hreflang-to-broken': 'Hreflang points to a broken address',
  'i18n-hreflang-incoming-invalid': 'Another page names this one with a wrong hreflang code',
  'i18n-hreflang-x-default-missing': 'Several languages and no x-default, said once for the site',
  'crawl-hreflang-reciprocity': 'Hreflang target does not link back',
  'crawl-hreflang-target-canonicalized': 'Hreflang target names another canonical',
  'crawl-hreflang-to-noindex': 'Hreflang points to a noindex page',
  'crawl-hreflang-to-disallowed': 'Hreflang points to a page robots.txt blocks',
  'crawl-hreflang-disallowed-target': 'Blocked by robots.txt, but other pages name it in hreflang',
  'crawl-hreflang-incoming-conflict': 'Other pages give this one hreflang codes of different languages',
  'crawl-sitemap-hreflang': 'Hreflang in the sitemap is wrong or incomplete',
};
export const problemOf = (ruleId: string, name: string): string => (Object.hasOwn(PROBLEMS, ruleId) ? PROBLEMS[ruleId]! : `Problem with: ${name}`);

/** A bar for each check: the pages it failed or warned on, of those it took a reading on */
const issueBars = (rules: readonly RuleCount[]): BarDraft[] =>
  rules.map(({ ruleId, name, checked, failed }) => ({ id: ruleId, label: problemOf(ruleId, name), tone: failed > 0 ? 'fail' : 'warn', total: checked, filters: [`issue=${ruleId}`] }));

/** The checks that took a reading, those on the most pages first */
function checksOf(source: ReportSource, wanted: (ruleId: string) => boolean): RuleCount[] {
  return [...source.rules.values()].filter((rule) => rule.checked > 0 && wanted(rule.ruleId)).sort((a, b) => b.checked - b.passed - (a.checked - a.passed));
}

const pagesWith = (id: string, label: string, rules: readonly RuleCount[]) => ({
  id, label, tone: 'warn' as const, checks: rules.map(({ ruleId }) => ruleId), ...(rules.length > 0 ? { filters: [`issue=${rules.map(({ ruleId }) => ruleId).join(',')}`] } : { value: null }),
});

const TAGS: Record<string, string> = {
  'social-og-title': 'og:title',
  'social-og-description': 'og:description',
  'social-og-image': 'og:image',
  'social-og-url': 'og:url',
  'social-twitter-card': 'twitter:card',
};

export function socialSection(source: ReportSource): SectionDraft {
  const tags = Object.keys(TAGS).flatMap((ruleId) => source.rules.get(ruleId) ?? []).filter(({ checked }) => checked > 0);
  const others = checksOf(source, (ruleId) => ruleId.startsWith('social-') && !(ruleId in TAGS));
  const checked = (rules: readonly RuleCount[]) => Math.max(...rules.map((rule) => rule.checked));
  return {
    figures: [
      { ...pagesWith('incomplete', 'Pages with a tag missing or wrong', tags), hint: 'og:title, og:description, og:image, og:url or twitter:card' },
      { ...pagesWith('issues', 'Pages with any share issue', [...tags, ...others]), hint: 'Those, and the other checks on share previews' },
    ],
    charts: tags.length === 0 ? [] : [
      {
        id: 'present',
        title: 'Pages with the tag',
        hint: 'Written in the head with a value that can be used. A page with no Open Graph tag at all is judged once, under og:title.',
        kind: 'coverage',
        of: checked(tags),
        bars: tags.map(({ ruleId, checked: total, passed }) => ({ id: ruleId, label: TAGS[ruleId]!, total, value: passed })),
      },
      { id: 'missing', title: 'Pages with the tag missing or wrong', kind: 'coverage', of: checked(tags), bars: issueBars(tags).map((bar) => ({ ...bar, label: TAGS[bar.id]! })) },
      others.length > 0 && { id: 'checks', title: 'Pages with a problem, by check', hint: 'The other checks on share previews', kind: 'coverage', of: checked(others), bars: issueBars(others) },
    ],
    notes: [source.hasPages && tags.length === 0 && NO_RULES('social tag')],
  };
}

export function languagesSection(source: ReportSource): SectionDraft {
  const languages = source.values('lang', HTML_PAGES).map((row) => ({ ...row, value: String(row.value) })).filter(({ value }) => value.trim() !== '');
  const shown = source.ranked(languages);
  const hreflang = checksOf(source, (ruleId) => ruleId.includes('hreflang'));
  const codes = source.has('hreflang') ? hreflangCodes(source) : null;
  const named = source.ranked(codes ?? []);
  return {
    figures: [
      { id: 'with-language', label: 'Pages with a language', hint: 'The lang attribute of the HTML element', filters: [...HTML_PAGES, 'lang:set'] },
      { id: 'no-language', label: 'Pages without a language', tone: 'fail', filters: [...HTML_PAGES, 'lang:empty'] },
      { ...pagesWith('hreflang-issues', 'Pages with an hreflang issue', hreflang), hint: 'Failed or warned on by a check below' },
      { id: 'with-hreflang', label: 'Pages with hreflang', hint: 'In the HTML or the HTTP header, not the sitemap', ...(codes ? { filters: [...HTML_PAGES, 'hreflang:set'] } : { value: null }) },
      { id: 'no-hreflang', label: 'Pages without hreflang', ...(codes ? { filters: [...HTML_PAGES, 'hreflang:empty'] } : { value: null }) },
      { id: 'hreflang-codes', label: 'Different hreflang codes', unit: 'codes', hint: 'x-default is one of them', value: codes?.length ?? null },
    ],
    charts: [
      { id: 'languages', title: 'Languages', hint: 'As the pages declare them', kind: 'ranking', of: [...HTML_PAGES, 'lang:set'], bars: valueBars('lang', HTML_PAGES, shown.rows), more: shown.more },
      codes && { id: 'hreflang-codes', title: 'Hreflang codes', hint: 'Pages that name each code. A page can name several.', kind: 'ranking', of: [...HTML_PAGES, 'hreflang:set'], bars: valueBars('hreflang', HTML_PAGES, named.rows), more: named.more },
      hreflang.length > 0 && {
        id: 'hreflang',
        title: 'Pages with an hreflang problem, by check',
        hint: 'Pages each check failed or warned on. A page without hreflang passes most of them.',
        kind: 'coverage',
        of: Math.max(...hreflang.map((rule) => rule.checked)),
        bars: issueBars(hreflang),
      },
    ],
    notes: [source.hasPages && hreflang.length === 0 && NO_RULES('hreflang'), source.hasPages && !codes && notStored('Which hreflang codes a page names')],
  };
}

/** Every hreflang code on the HTML pages, with how many name it: most first */
function hreflangCodes(source: ReportSource): Array<{ value: string; count: number }> {
  const pages = new Map<string, number>();
  for (const { value, count } of source.values('hreflang', HTML_PAGES)) for (const code of String(value).split(', ')) pages.set(code, (pages.get(code) ?? 0) + count);
  return [...pages].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
}
