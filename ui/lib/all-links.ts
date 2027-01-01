/** What the address of an audit's links asks for, and the words the screen says it in */

import { LINK_CHECKS, LINK_LISTS, LINK_LIST_SORTS, LINK_PLACEMENTS, LINK_RELS, LINK_SCOPES, LINK_TYPES, statusRange, type AllLinksCounts, type AllLinksQuery, type LinkCheck, type LinkList } from '../../src/storage/audits-db/links-model.js';
import type { ChartPart } from '../components/charts/index.js';
import { withoutPanel } from './panel-address.js';
import { CHECK_WORDS } from '../components/page-panel/Links.js';
import { count } from '../components/compare/words.js';

export const LINKS_PER_PAGE = 100;

/** Every filter of the address; `list`, `sort` and `from` are not filters */
export const LINK_FILTERS = ['scope', 'check', 'type', 'rel', 'placement', 'status', 'search', 'target', 'anchor', 'withoutAnchor', 'self', 'repeated'] as const;

/** Read from the address as the server is asked; what cannot be asked is left out */
export function allLinksAddress(params: URLSearchParams): { query: AllLinksQuery & { list: LinkList }; offset: number } {
  const of = <T extends string>(name: string, allowed: readonly T[]) => allowed.find((value) => value === params.get(name));
  const list = of('list', LINK_LISTS) ?? 'links';
  const sort = params.get('sort');
  const anchor = params.get('anchor') || undefined;
  const query = {
    list,
    scope: of('scope', LINK_SCOPES),
    check: of('check', [...LINK_CHECKS, 'redirect'] as const),
    type: of('type', LINK_TYPES),
    rel: of('rel', LINK_RELS),
    placement: of('placement', LINK_PLACEMENTS),
    status: statusOf(params.get('status')),
    search: params.get('search') || undefined,
    target: params.get('target') || undefined,
    anchor,
    withoutAnchor: (!anchor && params.get('withoutAnchor') === '1') || undefined,
    self: params.get('self') === '1' || undefined,
    repeated: params.get('repeated') === '1' || undefined,
    sort: sort !== null && (LINK_LIST_SORTS[list] as readonly string[]).includes(sort.replace(/^-/, '')) ? sort : undefined,
  };
  return {
    query: Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as unknown as AllLinksQuery & { list: LinkList },
    offset: Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0),
  };
}

function statusOf(status: string | null): string | undefined {
  if (!status) return undefined;
  try {
    statusRange(status);
    return status;
  } catch {
    return undefined;
  }
}

/** The order after a press on a header: numbers from the largest and words from A, then the other way round, then the list's own */
export function nextLinkSort(column: string, current: string | undefined): string | null {
  const text = ['source', 'url', 'anchor', 'type', 'status'].includes(column);
  const [first, second] = text ? [column, `-${column}`] : [`-${column}`, column];
  return current === first ? second! : current === second ? null : first!;
}

export const plural = (n: number, one: string): string => `${count(n)} ${n === 1 ? one : `${one}s`}`;

/**
 * The rows of the list by what came of the check, each a link to them under
 * the filters there are. Every row is in one of these; one that redirects is
 * in one of them too, so that is a filter and no part.
 */
export function checkParts(params: URLSearchParams, query: AllLinksQuery, checks: Record<LinkCheck, number>): ChartPart[] {
  return (['ok', 'unverified', 'not-checked', 'broken'] as const)
    .filter((check) => checks[check] > 0)
    .map((check) => {
      const next = withoutPanel(params);
      next.delete('from');
      next.set('check', check);
      // As the checks have it: a broken link of the site fails, one to another site is a warning
      return { id: check, label: CHECK_WORDS[check], value: checks[check], tone: check !== 'broken' ? 'neutral' : query.scope === 'external' ? 'warn' : 'fail', to: `?${next}` };
    });
}

/** What the audit has, in a sentence or two, and what the list leaves out */
export function countSentences(counts: AllLinksCounts, { self = false, repeated = false }: AllLinksQuery = {}): string {
  if (counts.links === 0) return 'No page of this audit links to another address.';
  const out = [
    !self && counts.self > 0 && `${plural(counts.self, 'link')} of a page to itself`,
    counts.canonicals > 0 && plural(counts.canonicals, 'canonical'),
    counts.redirects > 0 && plural(counts.redirects, 'redirect'),
    !repeated && counts.repeated > 0 && `${plural(counts.repeated, 'link')} read twice, through a URL that redirects to their page`,
  ].filter(Boolean) as string[];
  const listed = out.length > 1 ? `${out.slice(0, -1).join(', ')} and ${out.at(-1)}` : out[0];
  const nofollow = counts.nofollow > 0 ? ` ${count(counts.nofollow)} ${counts.nofollow === 1 ? 'is' : 'are'} nofollow.` : '';
  return `The audit has ${plural(counts.links, 'link')} on ${plural(counts.pages, 'page')} to ${plural(counts.targets, 'URL')}: ${count(counts.internal)} to this site, ${count(counts.external)} to others.${nofollow}${listed ? ` Not counted: ${listed}.` : ''}`;
}
