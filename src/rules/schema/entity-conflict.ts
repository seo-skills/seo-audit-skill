import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { oncePerCrawl } from '../../site/groups.js';
import { isAbsoluteId, fromSchemaNodes, loadSchemaNodes, NEEDS_ENTITY_CRAWL, NO_SCHEMA_NODES, declaresId, mainLanguage, phoneKey, schemaNodesWithLanguage } from './entity-graph.js';

/** Every telephone published under each absolute @id */
const phonesById = fromSchemaNodes((nodes) => {
  const phones = new Map<string, Set<string>>();
  for (const { id, telephone } of nodes) {
    const phone = phoneKey(telephone ?? '');
    if (id && isAbsoluteId(id) && phone) phones.set(id, (phones.get(id) ?? new Set()).add(phone));
  }
  return phones;
});

/**
 * Every logo published under each absolute @id, by the language of its page.
 * An organization that works in several languages often draws its name into
 * the logo of each, and those versions do not contradict each other.
 */
const logosById = oncePerCrawl((site) => {
  const logos = new Map<string, Map<string, Set<string>>>();
  for (const { node, language } of schemaNodesWithLanguage(site)) {
    if (!node.id || !isAbsoluteId(node.id) || !node.logo) continue;
    const byLanguage = logos.get(node.id) ?? new Map<string, Set<string>>();
    logos.set(node.id, byLanguage);
    byLanguage.set(language, (byLanguage.get(language) ?? new Set()).add(node.logo));
  }
  // A page that names no language could be of any: its logo is a version only
  // when it is the logo of one of them
  for (const byLanguage of logos.values()) {
    const unnamed = byLanguage.get('');
    if (!unnamed || byLanguage.size === 1) continue;
    const known = new Set([...byLanguage].flatMap(([language, values]) => (language ? [...values] : [])));
    const strangers = [...unnamed].filter((logo) => !known.has(logo));
    for (const values of byLanguage.values()) for (const logo of strangers) values.add(logo);
  }
  return logos;
});

/**
 * Rule: Same @id, conflicting fields
 *
 * One organization declared on many pages with two logos or two phone
 * numbers leaves a search engine to pick one. Logos are compared among the
 * pages of one language. Relative @ids are ignored;
 * schema-entity-id already reports those.
 */
export const entityConflictRule = defineRule({
  id: 'schema-entity-conflict',
  name: 'Schema Entity Conflicts',
  description: 'Checks that one absolute @id is not declared with conflicting logos or phone numbers',
  category: 'schema',
  weight: 6,
  run: (context: AuditContext) => {
    const nodes = loadSchemaNodes(context);
    if (!nodes) {
      return notMeasured('schema-entity-conflict', NEEDS_ENTITY_CRAWL, undefined, 'needs-crawl');
    }
    if (nodes.length === 0) {
      return notMeasured('schema-entity-conflict', NO_SCHEMA_NODES);
    }

    const site = context.site!;
    const language = mainLanguage(site.pages?.get(site.normalize(context.url))?.lang);

    const conflicts: string[] = [];
    for (const [id, byLanguage] of logosById(site)) {
      const values = byLanguage.get(language);
      if (values && values.size > 1 && declaresId(context, id)) {
        conflicts.push(`${id} has ${values.size} logos${byLanguage.size > 1 && language ? ` on pages in ${language}` : ''}`);
      }
    }
    for (const [id, values] of phonesById(nodes)) {
      if (values.size > 1 && declaresId(context, id)) conflicts.push(`${id} has ${values.size} phone numbers`);
    }

    if (conflicts.length === 0) {
      return pass('schema-entity-conflict', 'Absolute @ids do not disagree on logo or telephone', {
        conflicts: [],
      });
    }

    return warn('schema-entity-conflict', conflicts.slice(0, 5).join('; '), {
      conflicts,
      recommendation:
        'Use one logo and one telephone for each @id. Pages that describe the same entity should repeat the same values.',
    });
  },
});
