import { oncePerCrawl } from '../../site/groups.js';
import { repeatedRecords } from '../../site/redirect-aliases.js';
import type { AuditContext, SchemaNodeSummary } from '../../types.js';

/** A crawl of one page cannot show whether entities agree with each other. */
export const NEEDS_ENTITY_CRAWL =
  'Schema identity across pages needs a crawl of at least two pages — run with --crawl';

/** A crawl whose pages carry no JSON-LD gives the entity checks nothing to compare. */
export const NO_SCHEMA_NODES = 'No structured data on the crawled pages to compare';

const schemaNodesOf = oncePerCrawl((site) => {
  const nodes: SchemaNodeSummary[] = [];
  const repeated = repeatedRecords(site);
  for (const [key, info] of site.pages ?? []) {
    if (repeated.has(key)) continue;
    for (const node of info.schemaNodes ?? []) nodes.push(node);
  }
  return nodes;
});

const bareHost = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** Whether a page is another site's text kept here: its canonical names a page of that site */
function belongsElsewhere(url: string, canonical: string | null | undefined): boolean {
  return !!canonical && URL.canParse(canonical) && URL.canParse(url) && bareHost(canonical) !== bareHost(url);
}

/** Every JSON-LD summary but those of pages whose canonical is on another host: they describe that site */
export const schemaNodesOfTheSite = oncePerCrawl((site) => {
  const nodes: SchemaNodeSummary[] = [];
  const repeated = repeatedRecords(site);
  for (const [key, info] of site.pages ?? []) {
    if (!repeated.has(key) && !belongsElsewhere(key, info.canonical)) nodes.push(...(info.schemaNodes ?? []));
  }
  return nodes;
});

/** Every JSON-LD summary with the main language of its page (`en` of `en-GB`), empty where the page names none */
export const schemaNodesWithLanguage = oncePerCrawl((site) => {
  const nodes: Array<{ node: SchemaNodeSummary; language: string }> = [];
  const repeated = repeatedRecords(site);
  for (const [key, info] of site.pages ?? []) {
    if (repeated.has(key)) continue;
    for (const node of info.schemaNodes ?? []) nodes.push({ node, language: mainLanguage(info.lang) });
  }
  return nodes;
});

/** `en` of `en-GB` */
export function mainLanguage(lang: string | undefined): string {
  return (lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
}

/** What a check works out from every page's JSON-LD, once a crawl */
export const fromSchemaNodes = <T>(compute: (nodes: readonly SchemaNodeSummary[]) => T) => {
  const known = new WeakMap<readonly SchemaNodeSummary[], { value: T }>();
  return (nodes: readonly SchemaNodeSummary[]): T => {
    let entry = known.get(nodes);
    if (!entry) known.set(nodes, (entry = { value: compute(nodes) }));
    return entry.value;
  };
};

/**
 * Every JSON-LD summary recorded for the crawl.
 *
 * @param context - The audit context
 * @returns The nodes, or null when the crawl graph is absent or too small
 */
export function loadSchemaNodes(context: AuditContext): readonly SchemaNodeSummary[] | null {
  const site = context.site;
  if (!site?.pages || site.pageCount < 2) return null;
  return schemaNodesOf(site);
}

/** The digits that tell one telephone number from another, however it is written: `+90 212 111 11 11` is `0212 111-11-11` */
export function phoneKey(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** True when the value is an absolute http(s) URL. */
export function isAbsoluteId(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/**
 * The JSON-LD summaries of the page being judged, or null when the crawl has
 * no record of it. A disagreement between pages is reported on the pages that
 * take part in it, not on every page of the crawl.
 */
export function ownSchemaNodes(context: AuditContext): SchemaNodeSummary[] | null {
  const site = context.site;
  const info = site?.pages?.get(site.normalize(context.url));
  return info ? (info.schemaNodes ?? []) : null;
}

/** Whether the page being judged declares this @id */
export function declaresId(context: AuditContext, id: string): boolean {
  const own = ownSchemaNodes(context);
  return own === null || own.some((node) => node.id === id);
}
