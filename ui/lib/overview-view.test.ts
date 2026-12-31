/** Where the overview puts what the engine answers, and the sentences it says about what is closed */
import { describe, expect, it } from 'vitest';
import type { ReportBar, ReportChart, ReportFigure, ReportSection, ReportSectionId, ReportTone } from '../../src/storage/audits-db/site-reports-model.js';
import { LEAD, alone, answerOf, apart, glanceOf, named, sameEverywhere, sameSentence, sentenceOf, viewOf } from './overview-view.js';

const bar = (label: string, value: number, tone: ReportTone = 'neutral', more: Partial<ReportBar> = {}): ReportBar => ({ id: label, label, value, previous: null, tone, target: null, ...more });
const chart = (id: string, kind: ReportChart['kind'], bars: ReportBar[], more: Partial<ReportChart> = {}): ReportChart => ({ id, title: `Title of ${id}`, unit: 'pages', kind, total: bars.reduce((sum, { value }) => sum + value, 0), bars, ...more });
const figure = (id: string, value: number | null, tone: ReportTone = 'neutral', more: Partial<ReportFigure> = {}): ReportFigure => ({ id, label: id, unit: 'pages', value, previous: null, tone, target: null, ...more });
const section = (id: ReportSectionId, figures: ReportFigure[], charts: ReportChart[] = []): ReportSection => ({ id, title: id, figures, charts, notes: [] });
const some = (id: string) => chart(id, 'parts', [bar('A', 3), bar('B', 2)]);

describe('the place of a chart', () => {
  it('is open for at most three of a section', () => {
    for (const [id, charts] of Object.entries(LEAD)) expect(charts.length, id).toBeLessThanOrEqual(3);
  });

  it('is a closed row of its own when nobody has placed it, in a section nobody has described too', () => {
    const view = viewOf(section('content', [], [some('words'), some('brand-new')]));
    expect([view.lead.map(({ id }) => id), view.rows.map(({ id, title }) => [id, title])]).toEqual([['words'], [['brand-new', 'Title of brand-new']]]);
    const unknown = viewOf(section('structured-data' as ReportSectionId, [figure('types', 4)], [some('types'), some('errors')]));
    expect([unknown.lead, unknown.rows.map(({ id }) => id), unknown.facts.map(({ id }) => id)]).toEqual([[], ['types', 'errors'], ['types']]);
    expect(glanceOf(section('structured-data' as ReportSectionId, [figure('errors', 2, 'fail')], [some('types')]))).toMatchObject({ subject: '5 pages', worst: { id: 'errors' } });
  });

  it('is one row for those that say nothing apart, open ones too when they are empty', () => {
    const view = viewOf(section('redirects', [], [chart('final-status', 'parts', [bar('2xx', 0)]), chart('types', 'parts', [bar('301', 4), bar('302', 0)]), some('depth')]));
    expect([view.lead, view.rows.map(({ id }) => id), view.same.map(({ id }) => id)]).toEqual([[], ['depth'], ['final-status', 'types']]);
  });

  it('is beside the figures that are its numbers', () => {
    const target = { view: 'pages', filters: ['a'] } as const;
    const view = viewOf(section('speed', [figure('slow', 9, 'warn', { hint: 'Over 800 ms' }), figure('large', null, 'warn'), figure('a', 3, 'neutral', { target: { ...target, filters: ['a'] } })], [chart('response-time', 'buckets', [bar('A', 3, 'neutral', { target: { ...target, filters: ['a'] } }), bar('B', 9)]), some('html-transfer')]));
    expect([...view.placeOf]).toEqual([['slow', 'response-time'], ['large', null], ['a', 'response-time']]);
    expect(view.lead[0]).toMatchObject({ said: [{ id: 'slow' }], hints: ['slow: Over 800 ms.'] });
    // One that nobody counted is never hidden behind a chart
    expect(view.facts.map(({ id }) => id)).toEqual(['large']);
  });
});

describe('the same everywhere', () => {
  it('is one part, or every share whole', () => {
    expect(sameEverywhere(chart('c', 'parts', [bar('A', 5), bar('B', 0)]))).toBe(true);
    expect(sameEverywhere(chart('c', 'parts', [bar('A', 5), bar('B', 1)]))).toBe(false);
    expect(sameEverywhere(chart('c', 'coverage', [bar('A', 5), bar('B', 5)], { total: 5 }))).toBe(true);
    expect(sameEverywhere(chart('c', 'coverage', [bar('A', 5), bar('B', 4)], { total: 5 }))).toBe(false);
    expect(sameEverywhere(chart('c', 'coverage', [bar('A', 5, 'warn')], { total: 5 }))).toBe(false);
  });

  it('is not where something went away, more is left out, or there is none', () => {
    expect(sameEverywhere(chart('c', 'parts', [bar('A', 5), bar('B', 0, 'neutral', { previous: 2 })]))).toBe(false);
    expect(sameEverywhere(chart('c', 'ranking', [bar('A', 5)], { more: 3 }))).toBe(false);
    expect(sameEverywhere(chart('c', 'parts', [bar('A', 0)]))).toBe(false);
    const row = (id: string) => ({ id, label: id, total: 2, bars: [bar('A', 2)] });
    expect(sameEverywhere(chart('c', 'parts', [bar('A', 4)], { rows: [row('1'), row('2')] }))).toBe(false);
  });

  it('is said in a sentence', () => {
    expect(sameSentence(chart('c', 'parts', [bar('One', 721)]))).toMatchObject({ of: 'pages', says: 'one', bar: { value: 721 } });
    expect(sameSentence(chart('c', 'buckets', [bar('1', 29)])).says).toBe('1 each');
    expect(sameSentence(chart('c', 'coverage', [bar('og:title', 9), bar('og:image', 9)], { total: 9 }))).toEqual({ of: 'og:title, og:image', says: '100% of the pages', bar: null });
  });

  it('leaves full shares and checks that found nothing out of a coverage, not what changed', () => {
    const { drawn, rest } = apart(chart('c', 'coverage', [bar('all', 9), bar('most', 8), bar('was less', 9, 'neutral', { previous: 4 }), bar('problem', 1, 'warn'), bar('no problem', 0, 'warn')], { total: 9 }));
    expect([drawn.map(({ id }) => id), rest.map(({ id }) => id)]).toEqual([['most', 'was less', 'problem'], ['all', 'no problem']]);
  });
});

describe('the answer of a closed row', () => {
  it('says what is wrong, or what most of it is', () => {
    expect(sentenceOf(chart('c', 'parts', [bar('200', 90), bar('404', 8, 'fail'), bar('No canonical', 2, 'warn')]))).toBe('8 with 404, 2 with no canonical, of 100 pages');
    expect(sentenceOf(chart('c', 'parts', [bar('Content', 20), bar('Navigation', 80)]))).toBe('Navigation 80%, Content 20%');
    expect(sentenceOf(chart('c', 'buckets', [bar('Under 1 s', 7), bar('Over 1 s', 3)]))).toBe('Mostly under 1 s, 70% of the pages');
    expect(sentenceOf(chart('c', 'buckets', [bar('Under 1 s', 7), bar('Over 1 s', 3, 'warn')]))).toBe('Mostly under 1 s; 3 pages past the limit of a check');
    expect(sentenceOf(chart('c', 'coverage', [bar('Bad image', 5, 'fail'), bar('No tag', 0, 'warn')], { total: 9 }))).toBe('1 of 2 found something; most often “Bad image”, 5 pages');
    expect(sentenceOf(chart('c', 'parts', [bar('A', 0)]))).toBe('None in this audit');
  });

  it('counts what a ranking does not name, and names addresses by their path', () => {
    const url = (path: string, value: number) => bar(`https://shop.test/${path}`, value);
    expect(sentenceOf(chart('c', 'ranking', [url('', 9), url('a', 8), url('b', 7), url('c', 6)], { more: 1_000 }))).toBe('/, /a, /b and 1,001 more');
    expect(sentenceOf(chart('c', 'ranking', [bar('en', 9), bar('tr', 8)]))).toBe('en, tr');
  });

  it('does not say a number twice', () => {
    const { rows } = viewOf(section('speed', [figure('shifting', 3, 'warn', { label: 'Layout shifts' })], [chart('cls', 'buckets', [bar('Under 0.1', 97), bar('Over 0.1', 3, 'warn')])]));
    expect(answerOf(rows[0]!)).toBe('Mostly under 0.1, 97% of the pages; 3 layout shifts');
  });
});

it('names a number as one says it', () => {
  expect([named(1, 'Broken internal links'), named(3, 'Broken internal links'), named(1, 'No title'), named(1, 'Same H1, open'), named(4, 'Same title, open')]).toEqual(['broken internal link', 'broken internal links', 'without a title', 'open group: same H1', 'open groups: same title']);
  expect([alone('Leave the site'), alone('No H1'), alone('Same title, open'), alone('Similar content, open'), alone('Loops')]).toEqual(['redirects that leave the site', 'pages without an H1', 'open groups with the same title', 'open groups with similar content', 'loops']);
});

describe('at a glance', () => {
  it('has the worst number: what fails before what warns, then the most', () => {
    const worst = (...figures: ReportFigure[]) => glanceOf(section('links', figures)).worst?.id;
    expect(worst(figure('a', 50, 'warn'), figure('b', 1, 'fail'), figure('c', 9, 'fail'))).toBe('c');
    expect(worst(figure('a', 900), figure('b', 0, 'fail'), figure('c', 1, 'warn'))).toBe('c');
    // Every page of the narrower number is in the wider one too
    expect(glanceOf(section('social', [figure('incomplete', 2, 'warn'), figure('issues', 40, 'warn')])).worst?.id).toBe('incomplete');
  });

  it('says that nothing is wrong only of what was looked at', () => {
    const says = (...figures: ReportFigure[]) => glanceOf(section('content', figures, [some('words')])).otherwise;
    expect(says(figure('a', 0, 'fail'))).toBe('nothing');
    expect(says(figure('a', 0, 'fail'), figure('b', null, 'warn'))).toBe('partly');
    expect(says(figure('a', null, 'fail'), figure('b', null, 'warn'))).toBe('unknown');
    expect(glanceOf(section('files', [figure('files', null)]))).toMatchObject({ subject: null, chart: null, otherwise: 'unknown' });
  });

  it('adds what can be indexed to the reasons for what cannot', () => {
    const { subject, chart: whole } = glanceOf(section('indexability', [figure('indexable', 90)], [chart('reasons', 'parts', [bar('Noindex', 10)])]));
    expect([subject, whole!.total, whole!.bars.map(({ value }) => value)]).toEqual(['90 indexable', 100, [90, 10]]);
  });

  it('makes no whole of parts of which one is not known', () => {
    const crawlers = (blocked: number | null) => glanceOf(section('ai', [figure('search-allowed', 13), figure('training-allowed', 14), figure('training-blocked', 1), figure('search-blocked', blocked, 'warn')])).chart;
    expect(crawlers(0)!.total).toBe(28);
    expect(crawlers(null)).toBeNull();
  });
});
