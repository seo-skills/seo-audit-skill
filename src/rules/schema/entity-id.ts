import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { extractJsonLdScripts, extractTypedItems, isAffiliation, type TypedItem } from './utils.js';

const IDENTITY = new Set([
  'Organization',
  'Corporation',
  'NGO',
  'GovernmentOrganization',
  'NewsMediaOrganization',
  'OnlineStore',
  'LocalBusiness',
  'WebSite',
  'Person',
]);

function isIdentity(type: string): boolean {
  return IDENTITY.has(type) || type.endsWith('Organization') || type.endsWith('Business');
}

/** Properties that name whom a page is by or about, and a team's people, who write the site's articles */
const PERSON_OF_THE_SITE = new Set(['author', 'creator', 'editor', 'publisher', 'mainEntity', 'about', 'employee', 'member']);

/**
 * Whether other pages could mean the same entity. A review's author or a
 * company's founder is a name inside another node, and so is a person's
 * employer or school: nothing else on the site refers to it.
 */
function isSharedEntity(item: TypedItem): boolean {
  if (!isIdentity(item.type) || isAffiliation(item)) return false;
  if (item.type !== 'Person' || !item.within) return true;
  const holder = [item.within.data['@type']].flat();
  return PERSON_OF_THE_SITE.has(item.within.key) && !holder.includes('Review');
}

function idValue(data: Record<string, unknown>): string | null {
  const id = data['@id'];
  return typeof id === 'string' && id.trim().length > 0 ? id.trim() : null;
}

/**
 * Rule: Schema entity @id
 *
 * A relative @id such as #organization resolves against the page URL, so the
 * same fragment on forty pages is forty entities. Identity types with no @id
 * at all cannot be linked to from the rest of the graph.
 */
export const entityIdRule = defineRule({
  id: 'schema-entity-id',
  name: 'Schema Entity @id',
  description:
    'Checks that Organization, WebSite, Person, and Business entities have an absolute @id',
  category: 'schema',
  weight: 8,
  // No search engine requires an @id; it helps only a site that links its nodes
  advisory: true,
  run: (context: AuditContext) => {
    const missing: string[] = [];
    const relative: string[] = [];
    const seen = new Set<string>();

    for (const script of extractJsonLdScripts(context.$)) {
      for (const item of extractTypedItems(script)) {
        const id = idValue(item.data);
        if (id !== null) {
          const key = `${item.type}|${id}`;
          if (seen.has(key)) continue;
          seen.add(key);
        }

        if (id === null) {
          if (isSharedEntity(item)) missing.push(item.type);
          continue;
        }
        if (!/^https?:\/\//i.test(id)) relative.push(`${item.type} @id ${id}`);
      }
    }

    if (missing.length === 0 && relative.length === 0) {
      return pass('schema-entity-id', 'Schema entity identifiers are absolute, or no identity schema is present', {
        missing: [],
        relative: [],
      });
    }

    const parts: string[] = [];
    if (missing.length > 0) parts.push(`${[...new Set(missing)].join(', ')} missing @id`);
    if (relative.length > 0) parts.push(`relative @id: ${relative.slice(0, 5).join('; ')}`);

    return warn('schema-entity-id', parts.join('. '), {
      missing,
      relative,
      recommendation:
        'Give each Organization, WebSite, and Person one absolute @id, such as https://example.com/#organization, and reuse that URL on every page.',
    });
  },
});
