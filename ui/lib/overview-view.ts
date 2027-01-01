/**
 * How a section of the overview is laid out: what is open, what is a sentence,
 * and what waits in a closed row. Every figure and chart of the engine's answer
 * has a place. One that nobody placed here gets a closed row of its own, so a
 * chart the engine adds later is never lost.
 */

import { shareText, type ChartPart } from '../components/charts/model.js';
import type { ReportBar, ReportChart, ReportFigure, ReportSection, ReportSectionId, ReportTarget, ReportUnit } from '../../src/storage/audits-db/site-reports-model.js';
import { readableUrl } from '../../src/shared/readable-url.js';
import { UNITS, amount, changeOf, counted, isAddress, linkOf, type Compared } from './site-reports.js';

/** Open at first, in this order: at most three. Some are made here, from the engine's numbers (`MADE`). */
export const LEAD: Partial<Record<ReportSectionId, readonly string[]>> = {
  pages: ['status', 'status-by-depth', 'found-in'],
  indexability: ['reasons', 'sitemap', 'by-depth'],
  links: ['internal-check', 'broken-targets', 'pages-in'],
  redirects: ['final-status', 'chain-length', 'most-linked'],
  content: ['words', 'tags'],
  duplicates: ['groups'],
  social: ['present', 'missing'],
  languages: ['language', 'languages', 'hreflang-use'],
  speed: ['response-time', 'lcp'],
  files: ['status', 'largest'],
  ai: ['crawlers', 'search-crawlers', 'training-crawlers'],
};

interface RowPlan {
  id: string;
  title: string;
  charts: readonly string[];
  /** What the row has besides charts: read when it is opened */
  extra?: 'hosts' | 'broken-external' | 'link-scores';
}

/** Charts that answer one question share a closed row; its first chart gives the answer */
const ROWS: Partial<Record<ReportSectionId, readonly RowPlan[]>> = {
  pages: [
    { id: 'kinds', title: 'Kind of content', charts: ['kinds', 'content-types'] },
    { id: 'hosts', title: 'Hosts', charts: ['hosts'], extra: 'hosts' },
  ],
  links: [
    { id: 'external', title: 'External links', charts: ['external-check', 'external-status', 'external-out'], extra: 'broken-external' },
    { id: 'top-pages', title: 'Most linked pages', charts: ['top-pages'], extra: 'link-scores' },
    { id: 'top-hosts', title: 'Most linked sites', charts: ['top-hosts'] },
    { id: 'anchors', title: 'Most used link texts', charts: ['internal-anchors', 'external-anchors'] },
  ],
  redirects: [{ id: 'types', title: 'Types of redirect', charts: ['types', 'types-by-depth'] }],
  content: [
    { id: 'title', title: 'Length of the titles', charts: ['title-width', 'title-length'] },
    { id: 'description', title: 'Length of the descriptions', charts: ['description-width', 'description-length'] },
  ],
  speed: [{ id: 'html', title: 'Size of the HTML', charts: ['html-transfer', 'html-size'] }],
  files: [{ id: 'sizes', title: 'Files by size', charts: ['size-image', 'size-script', 'size-style'] }],
};

/** The chart a figure is written with, where none of its bars is that number */
const SAID_WITH: Partial<Record<ReportSectionId, Record<string, string>>> = {
  pages: { total: 'status' },
  links: { internal: 'internal-check', external: 'external-check', 'internal-no-text': 'internal-anchors' },
  indexability: { noindex: 'robots' },
  redirects: { total: 'final-status', broken: 'final-status', chains: 'chain-length' },
  content: { pages: 'words', thin: 'words' },
  social: { incomplete: 'missing' },
  languages: { 'hreflang-issues': 'hreflang', 'hreflang-codes': 'hreflang-codes' },
  speed: { slow: 'response-time', large: 'html-transfer', 'slow-lcp': 'lcp', shifting: 'cls', 'slow-inp': 'inp' },
  ai: { dated: 'modified' },
  files: { files: 'status' },
};

/** Three charts of one question, a bar for each */
const TAGS = ['titles', 'descriptions', 'h1s'];

/** A chart in its place. `charts` has more than one where they are drawn as one, a bar each. */
export interface Placed {
  id: string;
  title: string;
  /** Written above it, instead of what its charts say */
  hint?: string;
  charts: ReportChart[];
  /** Figures written in its heading */
  said: ReportFigure[];
  /** What its figures say about their number */
  hints: string[];
}

export interface Row {
  id: string;
  title: string;
  charts: Placed[];
  extra?: RowPlan['extra'];
}

export interface SectionView {
  lead: Placed[];
  rows: Row[];
  /** Closed charts that tell nothing apart, in one row */
  same: Placed[];
  /** Figures no chart has */
  facts: ReportFigure[];
  /** Where each figure is: the id of its chart, or null for the facts */
  placeOf: Map<string, string | null>;
}

const sameTarget = (a: ReportTarget | null, b: ReportTarget | null) => a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);
const isBarOf = (chart: ReportChart, figure: ReportFigure): boolean =>
  figure.value !== null &&
  (figure.unit === chart.unit || (figure.unit === 'pages' && chart.unit === 'urls')) &&
  [...chart.bars, ...(chart.rows ?? []).flatMap(({ bars }) => bars)].some((bar) => bar.value === figure.value && (sameTarget(bar.target, figure.target) || (MADE_OF_FIGURES.has(chart.id) && bar.id === figure.id)));

const MADE_OF_FIGURES = new Set(['language', 'hreflang-use', 'crawlers']);

/** A whole of figures that are its parts, under these names or their own; none when one of them is not known */
function ofFigures(id: string, title: string, unit: ReportUnit, figures: readonly ReportFigure[], names: Record<string, string | null>): ReportChart[] {
  const parts = Object.keys(names).map((one) => figures.find((figure) => figure.id === one));
  if (parts.some((part) => !part || part.value === null)) return [];
  const bars = parts.map((part): ReportBar => ({ id: part!.id, label: names[part!.id] ?? part!.label, value: part!.value!, previous: part!.previous, tone: part!.tone, target: part!.target }));
  return [{ id, title, unit, kind: 'parts', total: bars.reduce((sum, { value }) => sum + value, 0), bars }];
}

/** The charts that are made here: a question the engine answers in several places */
const MADE: Record<string, (section: ReportSection) => ReportChart[]> = {
  // The classes with their lists are the whole of the chart by depth
  status: ({ id, charts }) => charts.filter((chart) => id === 'pages' && chart.id === 'status-by-depth').map(({ rows: _, ...chart }) => ({ ...chart, id: 'status', title: 'Status of the URLs' })),
  tags: ({ charts }) => TAGS.flatMap((id) => charts.filter((chart) => chart.id === id)),
  language: ({ figures }) => ofFigures('language', 'Language of the pages', 'pages', figures, { 'with-language': 'With a language', 'no-language': 'Without one' }),
  'hreflang-use': ({ figures }) => ofFigures('hreflang-use', 'Hreflang', 'pages', figures, { 'with-hreflang': 'With hreflang', 'no-hreflang': 'Without hreflang' }),
  crawlers: ({ figures }) => ofFigures('crawlers', 'Known crawlers and robots.txt', 'crawlers', figures, { 'search-allowed': null, 'training-allowed': null, 'training-blocked': null, 'search-blocked': null }),
};

const WORDS: Record<string, Pick<Placed, 'title' | 'hint'>> = {
  tags: { title: 'Titles, descriptions and H1s' },
  'status-by-depth': { title: 'Status by depth', hint: 'Clicks from the start page' },
  'by-depth': { title: 'Indexable by depth', hint: 'Clicks from the start page' },
};

const wasThere = ({ previous }: ReportBar) => previous !== null && previous > 0;

/** It has nothing, and had nothing before */
export const isEmpty = ({ bars }: ReportChart): boolean => bars.every((bar) => bar.value === 0 && !wasThere(bar));

/**
 * Whether a chart tells nothing apart: one part is all of it, or every share is
 * whole. Not where a part has gone since the audit before, which is news, nor
 * where its rows still differ.
 */
export function sameEverywhere(chart: ReportChart): boolean {
  const { kind, bars, total, more = 0, rows = [] } = chart;
  if (total === 0 || more > 0 || rows.filter((row) => row.total > 0).length > 1) return false;
  if (kind === 'coverage') return bars.length > 0 && bars.every((bar) => bar.tone === 'neutral' && isWhole(chart, bar));
  const some = bars.filter((bar) => bar.value > 0);
  return some.length === 1 && some[0]!.value === total && bars.every((bar) => bar.value > 0 || !wasThere(bar));
}

const wholeOf = (chart: ReportChart, bar: ReportBar) => bar.total ?? chart.total;
const isWhole = (chart: ReportChart, bar: ReportBar) => wholeOf(chart, bar) > 0 && bar.value === wholeOf(chart, bar);

/** The bars of a coverage worth a line, and those that say the same: all of the pages have it, or no page has the problem */
export function apart(chart: ReportChart): { drawn: ReportBar[]; rest: ReportBar[] } {
  if (chart.kind !== 'coverage') return { drawn: chart.bars, rest: [] };
  const says = (bar: ReportBar) => (bar.tone === 'neutral' ? !isWhole(chart, bar) : bar.value > 0) || (bar.previous !== null && bar.previous !== bar.value);
  return { drawn: chart.bars.filter(says), rest: chart.bars.filter((bar) => !says(bar)) };
}

/** A chart of one part, in words: "All 721 pages: one". The number leads to its list. */
export function sameSentence(chart: ReportChart): { of: string; says: string; bar: ReportBar | null } {
  if (chart.kind === 'coverage') {
    const names = chart.bars.length <= 5 ? chart.bars.map(({ label }) => label).join(', ') : `All ${chart.bars.length}`;
    return { of: names, says: `100% of the ${plural(chart)}`, bar: null };
  }
  const bar = chart.bars.find(({ value }) => value > 0)!;
  return { of: UNITS[chart.unit][chart.total === 1 ? 0 : 1], says: /^\d+$/.test(bar.label) ? `${bar.label} each` : lower(bar.label), bar };
}

const plural = (chart: ReportChart) => UNITS[chart.unit][1];
const shortName = (label: string) => {
  if (!isAddress(label)) return label;
  const { host } = new URL(label);
  const path = readableUrl(label).split(host)[1] || '/';
  return path.length > 48 ? `${path.slice(0, 47)}…` : path;
};
const listed = (chart: ReportChart, names: number) => {
  const shown = chart.bars.filter(({ value }) => value > 0);
  const rest = shown.length - names + (chart.more ?? 0);
  return `${shown.slice(0, names).map(({ label }) => shortName(label)).join(', ')}${rest > 0 ? ` and ${rest.toLocaleString('en-US')} more` : ''}`;
};

/** What a closed chart answers, in one sentence. `wrongIsSaid`: a figure beside it says how many are wrong. */
export function sentenceOf(chart: ReportChart, wrongIsSaid = false): string {
  const some = chart.bars.filter(({ value }) => value > 0);
  if (some.length === 0) return 'None in this audit';
  if (sameEverywhere(chart)) return chart.kind === 'coverage' ? `The same for all ${chart.bars.length}` : shortName(some[0]!.label);
  const wrong = some.filter(({ tone }) => tone !== 'neutral');
  const largest = [...some].sort((a, b) => b.value - a.value);
  if (chart.kind === 'ranking') return listed(chart, some.length > 3 ? 3 : some.length);
  if (chart.kind === 'coverage') {
    const top = largest[0]!;
    const of = ` ${counted(top.value, chart.unit)}`;
    return wrong.length > 0 ? `${some.length} of ${chart.bars.length} found something; most often “${top.label}”,${of}` : `${top.label},${of} of ${wholeOf(chart, top).toLocaleString('en-US')}`;
  }
  if (chart.kind === 'buckets') {
    const past = wrong.reduce((sum, { value }) => sum + value, 0);
    return `Mostly ${lower(largest[0]!.label)}${past > 0 && !wrongIsSaid ? `; ${counted(past, chart.unit)} past the limit of a check` : `, ${shareText(largest[0]!.value, chart.total)} of the ${plural(chart)}`}`;
  }
  if (wrong.length > 0) return `${wrong.map((bar) => `${amount(bar.value, chart.unit)} ${/^(\d+$|No )/.test(bar.label) ? 'with ' : ''}${lower(bar.label.split(': ')[0]!)}`).join(', ')}, of ${counted(chart.total, chart.unit)}`;
  return largest.slice(0, 2).map((bar) => `${bar.label} ${shareText(bar.value, chart.total)}`).join(', ');
}

/** "No title" inside a sentence is "no title", and "H1s" and "og:image" stay */
export const lower = (label: string): string => (/^[A-Z][a-z]|^[A-Z] /.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label);

export function viewOf(section: ReportSection): SectionView {
  const { id, figures } = section;
  const left = new Map(section.charts.map((chart) => [chart.id, chart]));
  const place = (as: string, charts: ReportChart[]): Placed => ({ id: as, title: charts[0]!.title, charts, said: [], hints: [], ...(charts[0]!.hint && { hint: charts[0]!.hint }), ...(id in LEAD ? WORDS[as] : {}) });

  const open = (LEAD[id] ?? []).flatMap((lead) => {
    // Read apart from the answer, and only when there are some
    if (lead === 'broken-targets') return figures.some((figure) => figure.id === 'internal-broken' && figure.value) ? [place(lead, [{ id: lead, title: 'Where the broken links lead', unit: 'links', kind: 'ranking', total: 0, bars: [] }])] : [];
    const own = left.get(lead);
    const charts = own ? [own] : (MADE[lead]?.(section) ?? []);
    if (charts.length === 0) return [];
    for (const chart of charts) left.delete(chart.id);
    return [place(lead, charts)];
  });
  const nothing = (placed: Placed) => placed.id !== 'broken-targets' && placed.charts.every(isEmpty);

  const planned = (ROWS[id] ?? []).flatMap((plan): Row[] => {
    const charts = plan.charts.flatMap((chart) => left.get(chart) ?? []).map((chart) => place(chart.id, [chart]));
    if (charts.length === 0) return [];
    for (const chart of charts) left.delete(chart.id);
    return [{ id: plan.id, title: plan.title, charts, ...(plan.extra && { extra: plan.extra }) }];
  });
  const others = [...left.values()].map((chart): Row => ({ id: chart.id, title: chart.title, charts: [place(chart.id, [chart])] }));
  const closed = [...planned, ...others];
  const flat = (row: Row) => !row.extra && row.charts.every(({ charts }) => charts.every((chart) => isEmpty(chart) || sameEverywhere(chart)));

  const placed = [...open, ...closed.flatMap(({ charts }) => charts)];
  const placeOf = new Map<string, string | null>();
  const facts = figures.filter((figure) => {
    const bar = placed.find(({ charts }) => charts.some((chart) => isBarOf(chart, figure)));
    const with_ = figure.value === null ? undefined : placed.find((one) => one.id === SAID_WITH[id]?.[figure.id]);
    const at = bar ?? with_;
    placeOf.set(figure.id, at?.id ?? null);
    if (!at) return true;
    if (!bar) at.said.push(figure);
    if (figure.hint) at.hints.push(`${figure.label}: ${figure.hint}.`);
    return false;
  });
  return {
    lead: open.filter((one) => !nothing(one)),
    rows: closed.filter((row) => !flat(row)),
    same: [...open.filter(nothing), ...closed.filter(flat).flatMap(({ charts }) => charts)],
    facts,
    placeOf,
  };
}

const ONE = /\b(code|link|page|chain|loop|shift|crawler|script|image|stylesheet|file)s\b/i;

/** Labels that are no noun, after one, after more, and by themselves */
const PHRASES: Record<string, [one: string, many: string, alone: string]> = {
  'URLs that redirect': ['URL that redirects', 'URLs that redirect', 'URLs that redirect'],
  'End in an error': ['ends in an error', 'end in an error', 'redirects that end in an error'],
  'Leave the site': ['leaves the site', 'leave the site', 'redirects that leave the site'],
  'Slow to answer': ['slow to answer', 'slow to answer', 'pages slow to answer'],
  'Slow to react': ['slow to react', 'slow to react', 'pages slow to react'],
  'Large HTML': ['with large HTML', 'with large HTML', 'pages with large HTML'],
  'No title': ['without a title', 'without a title', 'pages without a title'],
  'No meta description': ['without a meta description', 'without a meta description', 'pages without a meta description'],
  'No H1': ['without an H1', 'without an H1', 'pages without an H1'],
  'More than one H1': ['with more than one H1', 'with more than one H1', 'pages with more than one H1'],
  'No answer': ['without an answer', 'without an answer', 'URLs without an answer'],
};
const OPEN_GROUPS = /^(.+), open$/;

/** The name of a figure after its number: "3 broken links", "1 broken link", "8 open groups: same title" */
export function named(value: number, label: string): string {
  const group = OPEN_GROUPS.exec(label);
  if (group) return `open ${value === 1 ? 'group' : 'groups'}: ${lower(group[1]!)}`;
  return PHRASES[label]?.[value === 1 ? 0 : 1] ?? lower(value === 1 ? label.replace(ONE, '$1') : label);
}

/** The name of a figure without its number: "None in this audit: pages without a title" */
export function alone(label: string): string {
  const group = OPEN_GROUPS.exec(label);
  return group ? `open groups with ${group[1]!.startsWith('Same') ? 'the ' : ''}${lower(group[1]!)}` : (PHRASES[label]?.[2] ?? lower(label));
}

/** What the figures of a closed row add to its sentence; its total is in there already */
export function answerOf(row: Row): string {
  const chart = row.charts[0]!.charts[0]!;
  const said = row.charts.flatMap(({ said: figures }) => figures).filter(({ value }) => value && value !== chart.total);
  return [sentenceOf(chart, row.charts[0]!.said.some(({ value, tone }) => value && tone !== 'neutral')), ...said.map(({ value, label }) => `${value!.toLocaleString('en-US')} ${named(value!, label)}`)].join('; ');
}

/** What the drawing parts take, from the engine's bars */
export function partsOf(auditId: string, chart: Pick<ReportChart, 'unit' | 'bars'>, compared: Compared): Array<ChartPart & { value: number }> {
  const changes = compared && chart.bars.some(({ previous }) => previous !== null);
  return chart.bars.map((bar) => ({
    id: bar.id,
    label: bar.label,
    value: bar.value,
    tone: bar.tone,
    to: linkOf(auditId, bar),
    ...(changes && { change: changeOf(bar.value, bar.previous, bar.tone, chart.unit, compared) }),
    ...(bar.total !== undefined && { total: bar.total }),
  }));
}

export interface Glance {
  /** What the section counted: "359 URLs". Null when the audit does not hold it. */
  subject: string | null;
  /** One bar of all of it; null when the audit does not hold it, empty when there is none */
  chart: ReportChart | null;
  /** The worst number of a check in it */
  worst: ReportFigure | null;
  /** Without a worst: nothing is wrong, some of it is not known, or none of it is */
  otherwise: 'nothing' | 'partly' | 'unknown';
}

const SUBJECT: Partial<Record<ReportSectionId, [chart: string, figure: string | null, words: [one: string, many: string]]>> = {
  pages: ['status', 'total', ['URL', 'URLs']],
  indexability: ['indexable', 'indexable', ['indexable', 'indexable']],
  links: ['internal-check', 'internal', ['internal link', 'internal links']],
  redirects: ['chain-length', 'total', ['redirect', 'redirects']],
  content: ['words', 'pages', ['page, by words', 'pages, by words']],
  duplicates: ['groups', null, ['group', 'groups']],
  social: ['share', null, ['page, by share tags', 'pages, by share tags']],
  languages: ['language', 'with-language', ['page with a language', 'pages with a language']],
  speed: ['response-time', null, ['page, by response time', 'pages, by response time']],
  files: ['status', 'files', ['file', 'files']],
  ai: ['crawlers', null, ['known crawler', 'known crawlers']],
};

/** One bar for sections whose charts each answer a part of the question */
const GLANCED: Record<string, (section: ReportSection) => ReportChart | null> = {
  indexable: ({ figures, charts }) => {
    const reasons = charts.find(({ id }) => id === 'reasons');
    const indexable = figures.find(({ id }) => id === 'indexable');
    if (!reasons || !indexable || indexable.value === null) return null;
    const bar: ReportBar = { ...indexable, value: indexable.value };
    return { ...reasons, title: 'Indexability', total: indexable.value + reasons.total, bars: [bar, ...reasons.bars] };
  },
  share: ({ figures, charts }) => {
    const all = charts.find(({ id }) => id === 'present')?.total;
    const wrong = figures.find(({ id }) => id === 'incomplete');
    if (all === undefined || !wrong || wrong.value === null || wrong.value > all) return null;
    const bars: ReportBar[] = [{ id: 'complete', label: 'Every tag right', value: all - wrong.value, previous: null, tone: 'neutral', target: null }, { ...wrong, value: wrong.value }];
    return { id: 'share', title: 'Share tags', unit: 'pages', kind: 'parts', total: all, bars };
  },
};

/** Counts every page of another figure again, so it is the worst only without that one */
const WIDER: Partial<Record<ReportSectionId, string>> = { social: 'issues' };

export function glanceOf(section: ReportSection): Glance {
  const { id, figures, charts } = section;
  const [chartId, figureId, words] = SUBJECT[id] ?? [null, null, null];
  const named = chartId === null ? undefined : (GLANCED[chartId]?.(section) ?? MADE[chartId]?.(section)[0] ?? charts.find((chart) => chart.id === chartId));
  // A section nobody described here: its first whole
  const chart = (chartId === null ? charts.find(({ kind }) => kind === 'parts' || kind === 'buckets') : named) ?? null;
  const number = figureId ? (figures.find((figure) => figure.id === figureId)?.value ?? null) : (chart?.total ?? null);
  const subject = number === null ? null : words ? `${number.toLocaleString('en-US')} ${words[number === 1 ? 0 : 1]}` : counted(number, chart!.unit);

  const checked = figures.filter(({ tone }) => tone !== 'neutral');
  const wrong = checked.filter((figure) => figure.value);
  const rank = (figure: ReportFigure) => (figure.id === WIDER[id] ? 2 : figure.tone === 'fail' ? 0 : 1);
  const worst = wrong.sort((a, b) => rank(a) - rank(b) || b.value! - a.value!)[0] ?? null;
  const known = checked.filter(({ value }) => value !== null).length;
  return { subject, chart, worst, otherwise: known === 0 && (checked.length > 0 || chart === null) ? 'unknown' : known < checked.length ? 'partly' : 'nothing' };
}
