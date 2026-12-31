/** Which crawlers of AI services the site's robots.txt lets in, and how old its pages say they are */
import { noRulesWords, onOrigin, RobotsMatcher } from '../../../crawler/robots.js';
import { AI_BOTS_BY_PURPOSE } from '../../../rules/geo/ai-bot-access.js';
import { blockedBots } from '../../../rules/geo/blocked-bots.js';
import { getSiteFiles } from '../site-files.js';
import type { ChartDraft, ReportSource, SectionDraft } from './draft.js';
import { HTML_PAGES, notStored, within } from './parts.js';

const PURPOSES = [
  { id: 'search', bots: AI_BOTS_BY_PURPOSE.citation, label: 'Search crawlers', title: 'Crawlers that fetch pages for an answer', hint: 'Their answers can link to the site', blocked: 'warn' },
  { id: 'training', bots: AI_BOTS_BY_PURPOSE.training, label: 'Training crawlers', title: 'Crawlers that collect text for training', hint: 'Keeping them out does not take the site out of answers', blocked: 'neutral' },
] as const;

/** 3 months and 12, in days */
const [QUARTER, YEAR] = [90, 365];

/** Told, never judged: an old page can be a right one */
const AGES: ChartDraft = {
  id: 'modified',
  title: 'When pages were last changed',
  hint: 'By the date a page gives itself in its structured data or meta tags, on the day of the audit. 3 months are 90 days here. For information only.',
  kind: 'parts',
  of: HTML_PAGES,
  bars: within(HTML_PAGES, [
    // The day of the audit is in UTC, so a page changed today may be a day ahead
    { id: 'under-3-months', label: 'Less than 3 months ago', filters: ['modified_days>=-1', `modified_days<${QUARTER}`] },
    { id: '3-12-months', label: '3 to 12 months ago', filters: [`modified_days>=${QUARTER}`, `modified_days<=${YEAR}`] },
    { id: 'over-12-months', label: 'More than 12 months ago', filters: [`modified_days>${YEAR}`] },
    { id: 'future', label: 'A date after the audit', rare: true, filters: ['modified_days<-1'] },
    { id: 'none', label: 'No date given', filters: ['modified_days:empty'] },
  ]),
};

export function aiSection(source: ReportSource): SectionDraft {
  const robots = getSiteFiles(source.db, source.auditId)?.robots ?? null;
  const known = robots !== null && robots.outcome !== 'error';
  const content = robots?.content ?? '';
  const urls = known && source.hasPages ? pagesOf(source, robots.url) : [];

  const dated = source.has('modified_on');

  return {
    figures: [...PURPOSES.flatMap(({ id, bots, label, blocked }) => {
      const out = known ? blockedBots<string>(content, bots).length : null;
      return [
        { id: `${id}-allowed`, label: `${label} let in`, unit: 'crawlers' as const, hint: `Of ${bots.length} known`, value: out === null ? null : bots.length - out },
        { id: `${id}-blocked`, label: `${label} kept out`, unit: 'crawlers' as const, tone: blocked, hint: 'From the whole site', value: out },
      ];
    }), { id: 'dated', label: 'Pages with a date of change', hint: 'Given by the page itself', ...(dated ? { filters: [...HTML_PAGES, 'modified_days:set'] } : { value: null }) }],
    charts: [...PURPOSES.map(({ id, bots, title, hint }): ChartDraft | false => {
      if (urls.length === 0) return false;
      const allowed = pagesAllowed(content, bots, urls);
      return {
        id: `${id}-crawlers`,
        title,
        hint: `HTML pages robots.txt lets each of them fetch. ${hint}.`,
        kind: 'coverage',
        of: urls.length,
        bars: bots.map((bot) => ({ id: bot, label: bot, value: allowed.get(bot)! })),
      };
    }), dated && AGES],
    notes: [
      robots === null && 'The robots.txt was not stored for this audit, so what it lets in is not known.',
      robots?.outcome === 'error' && `The robots.txt could not be read${robots.problem ? ` (${robots.problem})` : ''}, so what it lets in is not known.`,
      robots?.outcome === 'absent' && `${noRulesWords(robots.status)}, so every crawler is let in.`,
      robots?.truncated === true && 'Only the first part of the robots.txt was stored; the rest is not read here.',
      known && 'A firewall can still turn a crawler away that robots.txt lets in; an audit does not see that.',
      source.hasPages && !dated && notStored('When pages say they were last changed'),
    ],
  };
}

/** The HTML pages this robots.txt is about: another host or port has its own */
function pagesOf(source: ReportSource, robotsUrl: string): string[] {
  const { origin } = new URL(robotsUrl);
  const urls = source.db
    .prepare("SELECT url FROM audit_pages WHERE audit_id = ? AND state = 'audited' AND redirects = 0 AND status_code BETWEEN 200 AND 299")
    .pluck()
    .all(source.auditId) as string[];
  return urls.filter((url) => onOrigin(url, origin));
}

/** How many of the pages each crawler may fetch */
function pagesAllowed(content: string, bots: readonly string[], urls: readonly string[]): Map<string, number> {
  return new Map(
    bots.map((bot) => {
      const matcher = new RobotsMatcher(content, bot);
      return [bot, urls.filter((url) => matcher.isAllowed(url)).length];
    })
  );
}
