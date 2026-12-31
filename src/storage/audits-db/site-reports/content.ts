/** Words, titles, descriptions and H1s of the pages a search engine may index */
import type { BarDraft, ChartDraft, ReportSource, SectionDraft } from './draft.js';
import { INDEXABLE, rangeChart, within } from './parts.js';

/** Whether a page has more than one is not known: neither "one" nor "several" */
const UNCOUNTED = { bar: 'uncounted', parts: ['one', 'several'] };

export function contentSection(source: ReportSource): SectionDraft {
  source.readKnown(['word_count', 'h1_count', 'title_px', 'title_length', 'description_px', 'description_length']);
  const missing = (field: string) => [...INDEXABLE, `${field}:empty`];
  const headings = source.has('h1_count');
  return {
    figures: [
      { id: 'pages', label: 'Indexable pages', hint: 'The pages this section is about', filters: INDEXABLE },
      source.has('word_count')
        ? { id: 'thin', label: 'Under 300 words', tone: 'warn', filters: [...INDEXABLE, 'word_count<300'] }
        : { id: 'thin', label: 'Under 300 words', tone: 'warn', value: null },
      { id: 'no-title', label: 'No title', tone: 'fail', filters: missing('title') },
      { id: 'no-description', label: 'No meta description', tone: 'fail', filters: missing('description') },
      { id: 'no-h1', label: 'No H1', tone: 'fail', filters: missing('h1') },
      headings
        ? { id: 'several-h1', label: 'More than one H1', tone: 'warn', filters: [...INDEXABLE, 'h1:set', 'h1_count>1'] }
        : { id: 'several-h1', label: 'More than one H1', tone: 'warn', value: null },
    ],
    charts: [
      rangeChart(source, { id: 'words', title: 'Words of main content', field: 'word_count', of: INDEXABLE, cuts: [500, 1000, 2500], scale: 'count' }),
      tags(source, 'titles', 'Titles', 'title', 'htmlval-multiple-titles'),
      tags(source, 'descriptions', 'Meta descriptions', 'description', 'htmlval-multiple-descriptions'),
      {
        id: 'h1s',
        title: 'H1 headings',
        kind: 'parts',
        of: INDEXABLE,
        lump: UNCOUNTED,
        bars: within(INDEXABLE, [
          ...(headings
            ? [
                { id: 'one', label: 'One', filters: ['h1:set', 'h1_count<=1'] },
                { id: 'several', label: 'More than one', tone: 'warn' as const, filters: ['h1:set', 'h1_count>1'] },
                { id: 'uncounted', label: 'At least one', rare: true, filters: ['h1:set', 'h1_count:empty'] },
              ]
            : [{ id: 'uncounted', label: 'At least one', filters: ['h1:set'] }]),
          { id: 'none', label: 'None, or an empty one', tone: 'fail', filters: ['h1:empty'] },
        ]),
      },
      rangeChart(source, { id: 'title-length', title: 'Title length, in characters', field: 'title_length', of: [...INDEXABLE, 'title:set'], cuts: [15, 30, 45, 60, 75], scale: 'count' }),
      rangeChart(source, { id: 'title-width', title: 'Title width in search results', hint: 'Estimated; a wider title is cut', field: 'title_px', of: [...INDEXABLE, 'title:set'], cuts: [200, 400], scale: 'px' }),
      rangeChart(source, { id: 'description-length', title: 'Description length, in characters', field: 'description_length', of: [...INDEXABLE, 'description:set'], cuts: [40, 80, 120, 200], scale: 'count' }),
      rangeChart(source, { id: 'description-width', title: 'Description width in search results', hint: 'Estimated; a wider description is cut', field: 'description_px', of: [...INDEXABLE, 'description:set'], cuts: [300, 600], scale: 'px' }),
    ],
    notes: [source.hasPages && !headings && 'How many H1s a page has is not stored for this audit, only whether it has one.'],
  };
}

/** Pages with one, several and none of a tag; `several` is a check that reports the pages with more than one */
function tags(source: ReportSource, id: string, title: string, field: string, several: string): ChartDraft | false {
  if (!source.hasPages) return false;
  const none: BarDraft = { id: 'none', label: 'None, or an empty one', tone: 'fail', filters: [...INDEXABLE, `${field}:empty`] };
  const has = [...INDEXABLE, `${field}:set`];
  if (!source.rules.get(several)?.checked) return { id, title, kind: 'parts', of: INDEXABLE, lump: UNCOUNTED, bars: [{ id: 'uncounted', label: 'At least one', filters: has }, none] };
  const more = [...has, `issue=${several}`];
  const [all, repeated] = source.count(has, more) as [number, number];
  return {
    id,
    title,
    kind: 'parts',
    of: INDEXABLE,
    lump: UNCOUNTED,
    bars: [
      // No filter names the pages a check passed on, so these can be listed only when they are all of them
      repeated === 0 ? { id: 'one', label: 'One', filters: has } : { id: 'one', label: 'One', value: all - repeated },
      { id: 'several', label: 'More than one', tone: 'fail', filters: more },
      none,
    ],
  };
}
