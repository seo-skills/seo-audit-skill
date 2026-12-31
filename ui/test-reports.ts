/**
 * For tests: the reports of a large crawl of a shop that does not exist, with
 * what a real one has: numbers of six digits, addresses too long for a line,
 * parts nobody measured, and a crawl before it that knew less.
 */
import type { ReportBar, ReportChart, ReportFigure, ReportSection, ReportTarget, ReportTone } from '../src/storage/audits-db/site-reports-model.js';
import type { SiteReportsDto } from '../electron/shared/ipc-types.js';

const pages = (...filters: string[]): ReportTarget => ({ view: 'pages', filters });
const links = (query: Record<string, string>): ReportTarget => ({ view: 'links', query });
const groups = (query: Record<string, string>): ReportTarget => ({ view: 'duplicates', query });

const figure = (id: string, label: string, value: number | null, previous: number | null, target: ReportTarget | null = null, tone: ReportTone = 'neutral', more: Partial<ReportFigure> = {}): ReportFigure =>
  ({ id, label, unit: 'pages', value, previous, tone, target, ...more });
const bar = (id: string, label: string, value: number, previous: number | null = null, target: ReportTarget | null = null, tone: ReportTone = 'neutral'): ReportBar => ({ id, label, value, previous, tone, target });
const chart = (id: string, title: string, kind: ReportChart['kind'], total: number, bars: ReportBar[], more: Partial<ReportChart> = {}): ReportChart => ({ id, title, unit: 'pages', kind, total, bars, ...more });
const section = (id: ReportSection['id'], title: string, figures: ReportFigure[], charts: ReportChart[] = [], notes: string[] = []): ReportSection => ({ id, title, figures, charts, notes });

const SHOP = 'https://shop.test';
const LONG = `${SHOP}/collections/outdoor-and-garden/furniture/folding-chairs-with-armrests/products/oak-folding-chair-with-linen-seat-and-carrying-bag?variant=40211&colour=natural`;

const DEPTHS: Array<[ok: number, moved: number, missing: number, broken: number]> = [[1, 0, 0, 0], [84, 3, 0, 0], [1_902, 64, 11, 0], [6_120, 188, 97, 4], [3_214, 301, 142, 9], [288, 38, 12, 2]];
const statusBars = ([ok, moved, missing, broken]: (typeof DEPTHS)[number], before: Array<number | null> = [null, null, null, null], depth?: number) => {
  const at = depth === undefined ? [] : [`depth=${depth}`];
  return [
    bar('2xx', '2xx', ok, before[0], pages('status=2xx', ...at)),
    bar('3xx', '3xx', moved, before[1], pages('status=3xx', ...at)),
    bar('4xx', '4xx', missing, before[2], pages('status=4xx', ...at), 'fail'),
    bar('5xx', '5xx', broken, before[3], pages('status=5xx', ...at), 'fail'),
  ];
};
const sum = (numbers: readonly number[]) => numbers.reduce((all, one) => all + one, 0);
const STATUS = [0, 1, 2, 3].map((i) => sum(DEPTHS.map((row) => row[i]!))) as (typeof DEPTHS)[number];

export const SHOP_REPORTS: SiteReportsDto = {
  auditId: '2026-12-31-shop01',
  domain: 'shop.test',
  startedAt: '2026-12-31T09:12:00.000Z',
  previous: { auditId: '2026-12-24-shop00', domain: 'shop.test', startedAt: '2026-12-24T09:05:00.000Z' },
  notCompared: null,
  notice: null,
  coverageDiffers: false,
  urls: { total: sum(STATUS), files: 0 },
  sections: [
    section(
      'pages',
      'Pages',
      [
        figure('urls', 'URLs requested', sum(STATUS), 11_902, pages()),
        figure('html', 'HTML pages', 11_609, 11_120, pages('status=2xx')),
        figure('redirects', 'Redirects', STATUS[1], 594, pages('redirects>0')),
        figure('broken', 'Broken pages', STATUS[2] + STATUS[3], 301, pages('final_status=4xx,5xx'), 'fail'),
        figure('no-answer', 'No answer', 0, 6, pages('state=error'), 'fail'),
        figure('orphans', 'In a sitemap, linked from nowhere', 418, null, pages('in_sitemap=yes', 'inlinks=0'), 'warn', { hint: 'No crawled page links to them' }),
      ],
      [
        chart('status-by-depth', 'Status by depth', 'parts', sum(STATUS), statusBars(STATUS, [11_007, 594, 296, 5]), {
          hint: 'Depth is the number of clicks from the start page. Every URL requested is counted once.',
          rows: DEPTHS.map((row, depth) => ({ id: String(depth), label: `Depth ${depth}`, total: sum(row), bars: statusBars(row, undefined, depth) })),
        }),
        chart('source', 'How they were found', 'parts', sum(STATUS), [
          bar('both', 'Links and sitemap', 9_406, 9_118, pages('in_sitemap=yes', 'inlinks>0')),
          bar('links', 'Links only', 2_656, 2_401, pages('in_sitemap=no')),
          bar('sitemap', 'Sitemap only', 418, 383, pages('in_sitemap=yes', 'inlinks=0'), 'warn'),
        ]),
        chart('type', 'Kind of content', 'parts', sum(STATUS), [bar('html', 'HTML', 12_438, null, pages('content_type~html')), bar('pdf', 'PDF', 39, null, pages('content_type~pdf')), bar('other', 'Other', 3)]),
        chart('hosts', 'Subdomains', 'ranking', 3, [bar('shop.test', 'shop.test', 11_902, 11_400, pages('host=shop.test')), bar('help.shop.test', 'help.shop.test', 512, 502, pages('host=help.shop.test')), bar('blog.shop.test', 'blog.shop.test', 66, null, pages('host=blog.shop.test'))]),
      ]
    ),
    section(
      'indexability',
      'Indexability',
      [figure('indexable', 'Indexable', 10_204, 9_870, pages('indexability=indexable')), figure('not-indexable', 'Not indexable', 2_276, 2_032, pages('indexability!=indexable')), figure('sitemap-not-indexable', 'In a sitemap, not indexable', 137, 164, pages('in_sitemap=yes', 'indexability!=indexable'), 'warn')],
      [
        chart('reasons', 'Why not indexable', 'parts', 2_276, [
          bar('canonicalised', 'Canonical elsewhere', 1_214, 1_040, pages('indexability=canonicalised')),
          bar('redirect', 'Redirect', 594, 594, pages('indexability=redirect')),
          bar('error', 'Error', 277, 301, pages('indexability=error'), 'fail'),
          bar('noindex', 'Noindex', 140, 97, pages('indexability=noindex')),
          bar('blocked', 'Blocked by robots.txt', 51, 0, pages('indexability=blocked'), 'warn'),
        ]),
        chart('canonical', 'Canonical', 'parts', 11_609, [bar('self', 'Names itself', 10_310, 9_902, pages('canonical:set')), bar('other', 'Names another page', 1_214, 1_040, pages('indexability=canonicalised')), bar('none', 'None', 85, 178, pages('canonical:empty'), 'warn')]),
      ]
    ),
    section(
      'links',
      'Links',
      [
        figure('internal', 'Internal links', 412_906, 398_114, links({ kind: 'internal' }), 'neutral', { unit: 'links' }),
        figure('external', 'External links', 100_482, 100_020, links({ kind: 'external' }), 'neutral', { unit: 'links' }),
        figure('broken-links', 'Broken links', 1_318, 1_702, links({ status: 'broken' }), 'fail', { unit: 'links' }),
        figure('nofollow', 'Internal, nofollow', null, null, null, 'neutral', { unit: 'links' }),
      ],
      [
        chart('target-status', 'What internal links lead to', 'parts', 412_906, [bar('2xx', '2xx', 405_110, 390_001, links({ kind: 'internal', status: '2xx' })), bar('3xx', '3xx', 6_478, 6_411, links({ kind: 'internal', status: '3xx' }), 'warn'), bar('4xx', '4xx', 1_300, 1_702, links({ kind: 'internal', status: '4xx' }), 'fail'), bar('5xx', '5xx', 18, 0, links({ kind: 'internal', status: '5xx' }), 'fail')], { unit: 'links' }),
        chart('inlinks', 'Links to a page', 'buckets', 11_609, [bar('0', 'None', 418, 383, pages('inlinks=0'), 'warn'), bar('1', '1', 1_640, 1_602, pages('inlinks=1')), bar('2-5', '2 to 5', 4_811, 4_620, pages('inlinks>=2', 'inlinks<=5')), bar('6-20', '6 to 20', 3_207, 3_104, pages('inlinks>=6', 'inlinks<=20')), bar('21', 'Over 20', 1_533, 1_411, pages('inlinks>20'))]),
        chart('anchors', 'Most used link texts', 'ranking', 412_906, [bar('a1', 'Add to basket', 23_214, null, links({ anchor: 'Add to basket' })), bar('a2', '(no text)', 18_002, null, links({ anchor: '' }), 'warn'), bar('a3', 'Free delivery on orders over 50 and free returns within 30 days of the purchase', 12_480, null, links({ anchor: 'Free delivery' })), bar('a4', 'Çanta', 9_120, null, links({ anchor: 'Çanta' }))], { unit: 'links', more: 8_214 }),
        chart('domains', 'Sites linked to most', 'ranking', 100_482, [bar('d1', 'social.example', 49_920, null, links({ kind: 'external', search: 'social.example' })), bar('d2', 'payments.example', 24_960, null, links({ kind: 'external', search: 'payments.example' })), bar('d3', 'averyveryverylongsubdomainwithoutanyplacetobreak.partners.example', 12_480)], { unit: 'links', more: 61 }),
        chart('most-linked', 'Pages with the most links to them', 'ranking', 412_906, [bar('p1', `${SHOP}/`, 23_218, 22_240, links({ url: `${SHOP}/` })), bar('p2', LONG, 12_480, 11_902, links({ url: LONG })), bar('p3', LONG.replace('natural', 'black'), 12_477, null, links({ url: LONG.replace('natural', 'black') })), bar('p4', `${SHOP}/%C3%A7anta`, 9_120, 9_201, links({ url: `${SHOP}/%C3%A7anta` }))], { unit: 'links', more: 11_605 }),
      ],
      ['Nofollow links are counted since engine 9.0; this audit was made before it.']
    ),
    section('redirects', 'Redirects', [figure('redirects', 'Redirects', 594, 594, pages('redirects>0')), figure('chains', 'Chains', 38, 51, pages('redirects>1'), 'warn'), figure('loops', 'Loops', 0, 0, pages('state=redirect-loop'), 'fail')], [
      chart('type', 'Kind of redirect', 'parts', 594, [bar('301', '301', 502, 498, pages('status=301')), bar('302', '302', 88, 96, pages('status=302'), 'warn'), bar('308', '308', 4, 0, pages('status=308'))]),
      chart('hops', 'Steps to the end', 'buckets', 594, [bar('1', '1', 556, 543, pages('redirects=1')), bar('2', '2', 33, 44, pages('redirects=2'), 'warn'), bar('3', '3 or more', 5, 7, pages('redirects>2'), 'warn')]),
    ]),
    section('content', 'Content', [figure('no-title', 'No title', 12, 31, pages('title:empty'), 'fail'), figure('no-description', 'No description', 1_402, 1_377, pages('description:empty'), 'warn'), figure('thin', 'Under 300 words', 2_118, 2_004, pages('word_count<300'), 'warn')], [
      chart('words', 'Words on a page', 'buckets', 11_609, [bar('0', 'Under 100', 402, 377, pages('word_count<100'), 'warn'), bar('100', '100 to 299', 1_716, 1_627, pages('word_count>=100', 'word_count<300'), 'warn'), bar('300', '300 to 999', 7_204, 6_998, pages('word_count>=300', 'word_count<1000')), bar('1000', '1,000 or more', 2_287, 2_118, pages('word_count>=1000'))]),
      chart('title-length', 'Length of the title', 'buckets', 11_597, [bar('short', 'Under 30', 988, 1_004, pages('title_length<30')), bar('fit', '30 to 60', 8_113, 7_702, pages('title_length>=30', 'title_length<=60')), bar('long', 'Over 60', 2_496, 2_383, pages('title_length>60'))]),
    ]),
    section('duplicates', 'Duplicates', [figure('open', 'Open groups', 214, 240, groups({ state: 'open' }), 'warn', { unit: 'groups' }), figure('titles', 'Same title', 161, 170, groups({ kind: 'title', state: 'open' }), 'warn', { unit: 'groups' })], [
      chart('state', 'State of the groups', 'parts', 431, [bar('open', 'Open', 214, 240, groups({ state: 'open' }), 'warn'), bar('canonicalised', 'Settled by a canonical', 198, 176, groups({ state: 'canonicalised' })), bar('not-competing', 'Not competing', 19, 19, groups({ state: 'not-competing' }))], { unit: 'groups' }),
    ]),
    section('social', 'Social tags', [figure('og', 'Open Graph complete', 9_870, 9_310, null), figure('twitter', 'Twitter card complete', 7_112, 7_004, null)], [
      chart('tags', 'Pages with each tag', 'coverage', 11_609, [bar('og:title', 'og:title', 11_402, 10_990), bar('og:image', 'og:image', 9_870, 9_310), bar('twitter:card', 'twitter:card', 7_112, 7_004)], { hint: 'Each tag is counted by itself, so the shares do not add up.' }),
    ]),
    section('languages', 'Languages', [figure('hreflang', 'With hreflang', 0, 0, null)], [chart('hreflang', 'hreflang', 'parts', 0, [bar('some', 'With hreflang', 0), bar('none', 'Without', 0)])]),
    section('speed', 'Speed and size', [figure('slow', 'Slow to answer', 312, 288, pages('response_ms>800'), 'warn', { hint: 'Over 800 ms' })], [
      chart('ttfb', 'Time to answer', 'buckets', 11_609, [bar('200', 'Under 200 ms', 7_010, 6_902, pages('response_ms<200')), bar('800', '200 to 800 ms', 4_287, 3_930, pages('response_ms>=200', 'response_ms<=800')), bar('more', 'Over 800 ms', 312, 288, pages('response_ms>800'), 'warn')]),
    ], ['The pages were not opened in a browser, so there is no loading time. Run the audit with Core Web Vitals to have it.']),
    section('files', 'Images, scripts and styles', [], [], ['The files of this audit were not stored. An audit made now stores them.']),
    section('ai', 'AI search', [figure('allowed', 'Crawlers allowed', 7, 9, null, 'neutral', { unit: 'crawlers' }), figure('blocked', 'Crawlers blocked', 2, 0, null, 'warn', { unit: 'crawlers', hint: 'By robots.txt, on the start page' })]),
  ],
};
