import type { AuditContext, SchemaNodeSummary } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { fromSchemaNodes, loadSchemaNodes, NEEDS_ENTITY_CRAWL, NO_SCHEMA_NODES, phoneKey } from '../schema/entity-graph.js';

function isIdentity(node: SchemaNodeSummary): boolean {
  return node.types.some(
    (type) => type === 'Organization' || type.endsWith('Organization') || type.endsWith('Business')
  );
}

/**
 * A name or an address in any script, without what differs from one spelling to
 * the next: case, accents, punctuation. "İSTANBUL" is "Istanbul"; "Öz" is not "Üz".
 */
function textKey(value: string): string {
  return value
    .replace(/[İIı]/g, 'i')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // A vowel of an Indic script is a mark, and part of the word
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

/** Organization names with more than one phone number or address */
const disagreements = fromSchemaNodes((nodes) => {
  const phones = new Map<string, Set<string>>();
  const addresses = new Map<string, Set<string>>();
  const labels = new Map<string, string>();
  /** How often each phone or address is stated for a name: once is nothing to compare */
  const stated = new Map<string, number>();
  const count = (what: string): void => void stated.set(what, (stated.get(what) ?? 0) + 1);

  for (const node of nodes) {
    if (!isIdentity(node) || !node.name) continue;
    const key = textKey(node.name);
    if (!key) continue;
    labels.set(key, node.name);
    if (node.telephone) {
      const phone = phoneKey(node.telephone);
      if (phone) {
        const set = phones.get(key) ?? new Set<string>();
        set.add(phone);
        count(`phone ${key}`);
        phones.set(key, set);
      }
    }
    if (node.address) {
      const address = textKey(node.address);
      if (address) {
        const set = addresses.get(key) ?? new Set<string>();
        set.add(address);
        count(`address ${key}`);
        addresses.set(key, set);
      }
    }
  }

  const issues: string[] = [];
  const compared = [...stated.values()].some((count) => count > 1);
  for (const [key, values] of phones) {
    if (values.size > 1) issues.push(`${labels.get(key)} has ${values.size} phone numbers`);
  }
  for (const [key, values] of addresses) {
    if (values.size > 1) issues.push(`${labels.get(key)} has ${values.size} addresses`);
  }
  return { issues, compared };
});

/**
 * Rule: NAP consistency
 *
 * For one organization name, the phone number and postal address should
 * match across the crawl. Different names are treated as different places.
 */
export const napConsistencyRule = defineRule({
  id: 'eeat-nap-consistency',
  name: 'NAP Consistency',
  description: 'Checks that one organization name keeps a single phone number and address across the crawl',
  category: 'eeat',
  weight: 4,
  run: (context: AuditContext) => {
    const nodes = loadSchemaNodes(context);
    if (!nodes) {
      return notMeasured('eeat-nap-consistency', NEEDS_ENTITY_CRAWL, undefined, 'needs-crawl');
    }
    if (nodes.length === 0) {
      return notMeasured('eeat-nap-consistency', NO_SCHEMA_NODES);
    }

    const { issues, compared } = disagreements(nodes);

    if (!compared) {
      return notMeasured('eeat-nap-consistency', 'No organization in the structured data states a phone number or an address more than once, so there is nothing to compare', { issues: [] }, 'not-applicable');
    }

    if (issues.length === 0) {
      return pass('eeat-nap-consistency', 'Organization names agree on phone and address', { issues: [] });
    }

    return warn('eeat-nap-consistency', issues.slice(0, 4).join('; '), {
      issues,
      recommendation: 'Publish one phone number and one postal address for each organization name.',
    });
  },
});
