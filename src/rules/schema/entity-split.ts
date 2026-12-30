import type { AuditContext, SchemaNodeSummary } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { isAbsoluteId, fromSchemaNodes, loadSchemaNodes, NEEDS_ENTITY_CRAWL, NO_SCHEMA_NODES, ownSchemaNodes, schemaNodesOfTheSite } from './entity-graph.js';

function isIdentity(node: SchemaNodeSummary): boolean {
  return node.types.some(
    (type) => type === 'Organization' || type === 'Person' || type.endsWith('Organization') || type.endsWith('Business')
  );
}

/** A name to compare: its letters and numbers, in any script */
function normalName(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

/** Names published under more than one absolute @id */
const splitIdentities = fromSchemaNodes((nodes) => {
  /** By the name compared; `written` is the name as the first node writes it */
  const idsByName = new Map<string, { written: string; ids: Set<string> }>();
  for (const node of nodes) {
    if (!isIdentity(node) || !node.name || !node.id || !isAbsoluteId(node.id)) continue;
    const name = normalName(node.name);
    if (!name) continue;
    const known = idsByName.get(name) ?? { written: node.name, ids: new Set<string>() };
    known.ids.add(node.id);
    idsByName.set(name, known);
  }

  return new Map([...idsByName].filter(([, { ids }]) => ids.size > 1).map(([name, { written, ids }]) => [name, `${written}: ${[...ids].join(', ')}`]));
});

/** The names this page publishes under an absolute @id, or null when the crawl has no record of it */
function namesOnPage(context: AuditContext): Set<string> | null {
  const own = ownSchemaNodes(context);
  return own && new Set(own.filter((node) => isIdentity(node) && node.name && node.id && isAbsoluteId(node.id)).map((node) => normalName(node.name!)));
}

/**
 * Rule: One name, two @ids
 *
 * Two plugins that each mint an @id for "Acme" leave a search engine with
 * two organizations. Relative @ids are ignored, and so is a page whose
 * canonical is on another host: it describes that site. Reported on the pages
 * that publish the name.
 */
export const entitySplitRule = defineRule({
  id: 'schema-entity-split',
  name: 'Split Schema Identity',
  description: 'Checks that one organization or person name is not published under two absolute @ids',
  category: 'schema',
  weight: 6,
  run: (context: AuditContext) => {
    const nodes = loadSchemaNodes(context);
    if (!nodes) {
      return notMeasured('schema-entity-split', NEEDS_ENTITY_CRAWL, undefined, 'needs-crawl');
    }
    if (nodes.length === 0) {
      return notMeasured('schema-entity-split', NO_SCHEMA_NODES);
    }

    const all = splitIdentities(schemaNodesOfTheSite(context.site!));
    const names = namesOnPage(context);
    const splits = [...all].filter(([name]) => names === null || names.has(name)).map(([, split]) => split);

    if (splits.length === 0) {
      return pass('schema-entity-split', all.size === 0 ? 'Each named identity uses one absolute @id' : 'No name on this page is published under two absolute @ids', { splits: [] });
    }

    return warn('schema-entity-split', `One name is published under more than one @id: ${splits[0]}`, {
      splits,
      recommendation: 'Pick one absolute @id for that name and reuse it everywhere.',
    });
  },
});
