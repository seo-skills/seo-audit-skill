/** The social tags and languages sections, which say what the checks found */
import type { BarDraft, ReportSource, RuleCount, SectionDraft } from './draft.js';
import { HTML_PAGES, valueBars } from './parts.js';

const NO_RULES = (what: string) => `The ${what} checks did not run in this audit, or it did not keep their counts.`;

/** A bar for each check: the pages it failed or warned on, of those it took a reading on */
const issueBars = (rules: readonly RuleCount[]): BarDraft[] =>
  rules.map(({ ruleId, name, checked, failed }) => ({ id: ruleId, label: name, tone: failed > 0 ? 'fail' : 'warn', total: checked, filters: [`issue=${ruleId}`] }));

/** The checks that took a reading, those on the most pages first */
function checksOf(source: ReportSource, wanted: (ruleId: string) => boolean): RuleCount[] {
  return [...source.rules.values()].filter((rule) => rule.checked > 0 && wanted(rule.ruleId)).sort((a, b) => b.checked - b.passed - (a.checked - a.passed));
}

const pagesWith = (id: string, label: string, rules: readonly RuleCount[]) => ({
  id, label, tone: 'warn' as const, ...(rules.length > 0 ? { filters: [`issue=${rules.map(({ ruleId }) => ruleId).join(',')}`] } : { value: null }),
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
      others.length > 0 && { id: 'checks', title: 'Other checks on share previews', kind: 'coverage', of: checked(others), bars: issueBars(others) },
    ],
    notes: [source.hasPages && tags.length === 0 && NO_RULES('social tag')],
  };
}

export function languagesSection(source: ReportSource): SectionDraft {
  const languages = source.values('lang', HTML_PAGES).map((row) => ({ ...row, value: String(row.value) })).filter(({ value }) => value.trim() !== '');
  const shown = source.ranked(languages);
  const hreflang = checksOf(source, (ruleId) => ruleId.includes('hreflang'));
  return {
    figures: [
      { id: 'with-language', label: 'Pages with a language', hint: 'The lang attribute of the HTML element', filters: [...HTML_PAGES, 'lang:set'] },
      { id: 'no-language', label: 'Pages without a language', tone: 'fail', filters: [...HTML_PAGES, 'lang:empty'] },
      { ...pagesWith('hreflang-issues', 'Pages with an hreflang issue', hreflang), hint: 'Failed or warned on by a check below' },
    ],
    charts: [
      { id: 'languages', title: 'Languages', hint: 'As the pages declare them', kind: 'ranking', of: [...HTML_PAGES, 'lang:set'], bars: valueBars('lang', HTML_PAGES, shown.rows), more: shown.more },
      hreflang.length > 0 && {
        id: 'hreflang',
        title: 'Hreflang checks',
        hint: 'Pages each check failed or warned on. A page without hreflang passes most of them.',
        kind: 'coverage',
        of: Math.max(...hreflang.map((rule) => rule.checked)),
        bars: issueBars(hreflang),
      },
    ],
    notes: [source.hasPages && hreflang.length === 0 && NO_RULES('hreflang')],
  };
}
