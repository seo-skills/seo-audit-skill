import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { isAbsoluteId, fromSchemaNodes, loadSchemaNodes, NEEDS_ENTITY_CRAWL, NO_SCHEMA_NODES, ownSchemaNodes } from './entity-graph.js';
import { agree, counted } from '../count.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readCanonical } from '../../pages/indexability.js';
import { pageKey } from './main-entity-page.js';
import { extractJsonLdScripts, extractTypedItems, REF_KEYS } from './utils.js';

/** What the crawl knows about the page an @id lives on */
function pageState(context: AuditContext, id: string): 'page' | 'unread' | 'missing' {
  const site = context.site;
  if (!site?.pages) return 'missing';
  const key = site.normalize(id);
  if (site.pages.has(key)) return id.includes('#') ? 'missing' : 'page';
  return site.inboundLinksByUrl.has(key) ? 'unread' : 'missing';
}

/**
 * The page addresses this page gives in `mainEntityOfPage`: its own, or one of
 * another site (a republished article, a newsletter under its own domain).
 * The property takes a page's address, which no JSON-LD has to declare. An
 * address with a fragment is an @id, and one of a page this site does not have
 * is still a reference to nothing.
 */
function namedPages(context: AuditContext): ReadonlySet<string> {
  const { $, headers, url } = context;
  const finalUrl = finalUrlOf(context);
  const canonical = readCanonical({ $, headers, url, finalUrl, baseUrl: baseUrlOf(context) });
  const own = [url, finalUrl, canonical].filter((address): address is string => !!address && URL.canParse(address)).map((address) => new URL(address));
  const ownKeys = new Set(own.map(pageKey));
  const ownHosts = new Set(own.map((address) => pageKey(new URL('/', address))));

  const named = new Set<string>();
  const elsewhere = new Set<unknown>();
  const idOf = (value: unknown): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)['@id'] : value);
  for (const { data } of extractJsonLdScripts($).flatMap((script) => extractTypedItems(script))) {
    for (const key of REF_KEYS) {
      for (const id of [data[key]].flat().map(idOf)) {
        if (key !== 'mainEntityOfPage') elsewhere.add(id);
        else if (typeof id === 'string' && isAbsoluteId(id.trim()) && !id.includes('#') && URL.canParse(id.trim())) {
          const address = new URL(id.trim());
          if (ownKeys.has(pageKey(address)) || !ownHosts.has(pageKey(new URL('/', address)))) named.add(id.trim());
        }
      }
    }
  }
  // The same text as somebody's publisher or author is a reference all the same
  return new Set([...named].filter((id) => !elsewhere.has(id)));
}

/** Every absolute @id the crawl declares */
const declaredIds = fromSchemaNodes(
  (nodes) => new Set(nodes.flatMap((node) => (node.id && isAbsoluteId(node.id) ? [node.id] : [])))
);

/**
 * Rule: Dangling schema @id references
 *
 * An article that points at a publisher @id which no crawled page declares
 * is a reference to nothing. Only absolute @ids are compared.
 */
export const entityDanglingRule = defineRule({
  id: 'schema-entity-dangling',
  name: 'Dangling Schema References',
  description: 'Checks that absolute publisher, author, and isPartOf @ids are declared somewhere in the crawl',
  category: 'schema',
  weight: 6,
  run: (context: AuditContext) => {
    const nodes = loadSchemaNodes(context);
    if (!nodes) {
      return notMeasured('schema-entity-dangling', NEEDS_ENTITY_CRAWL, undefined, 'needs-crawl');
    }
    if (nodes.length === 0) {
      return notMeasured('schema-entity-dangling', NO_SCHEMA_NODES);
    }

    const declared = declaredIds(nodes);
    const missing = new Set<string>();
    const unread = new Set<string>();
    const pagesNamed = namedPages(context);
    for (const node of ownSchemaNodes(context) ?? nodes) {
      for (const ref of node.refs) {
        if (!isAbsoluteId(ref) || declared.has(ref) || pagesNamed.has(ref)) continue;
        // A plain page URL (mainEntityOfPage, usually) names that page, and an
        // @id may be declared on a page this crawl knows of but did not read
        const state = pageState(context, ref);
        if (state === 'unread') unread.add(ref);
        else if (state === 'missing') missing.add(ref);
      }
    }

    if (missing.size === 0 && unread.size > 0) {
      return notMeasured(
        'schema-entity-dangling',
        `${counted(unread.size, '@id reference')} ${agree(unread.size, 'belongs', 'belong')} to pages this crawl did not read: ${[...unread].slice(0, 3).join(', ')}`,
        { unread: [...unread].slice(0, 10) },
        'could-not-verify'
      );
    }

    if (missing.size === 0) {
      return pass('schema-entity-dangling', 'Schema @id references resolve inside the crawl', {
        missing: [],
      });
    }

    const list = [...missing];
    return warn(
      'schema-entity-dangling',
      `${counted(list.length, 'schema @id reference')} ${agree(list.length, 'is', 'are')} never declared: ${list.slice(0, 3).join(', ')}`,
      {
        missing: list.slice(0, 10),
        recommendation:
          'Declare the referenced entity on at least one crawled page, or point the reference at an @id that page already publishes.',
      }
    );
  },
});
