import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isHomepageUrl } from '../content/page-kind.js';
import { findItemsByType, getMissingFields, hasField, isAffiliation, isReference, wholeNode } from './utils.js';
import { counted } from '../count.js';

/**
 * Organization and its schema.org subtypes. LocalBusiness and what is under it
 * are schema-local-business's, which asks for an address too.
 */
export const ORG_TYPES = [
  'Organization', 'Airline', 'Consortium', 'Cooperative', 'Corporation', 'GovernmentOrganization', 'LibrarySystem',
  'NGO', 'NewsMediaOrganization', 'OnlineBusiness', 'OnlineStore', 'PoliticalParty', 'Project', 'FundingAgency',
  'ResearchProject', 'ResearchOrganization', 'SearchRescueOrganization', 'WorkersUnion',
  'EducationalOrganization', 'CollegeOrUniversity', 'ElementarySchool', 'HighSchool', 'MiddleSchool', 'Preschool', 'School',
  'MedicalOrganization', 'DiagnosticLab', 'VeterinaryCare',
  'PerformingGroup', 'DanceGroup', 'MusicGroup', 'TheaterGroup', 'SportsOrganization', 'SportsTeam',
];
const REQUIRED = ['name'];
const RECOMMENDED = ['url', 'logo'];
const OPTIONAL = ['sameAs', 'contactPoint', 'address'];

/**
 * Rule: Organization Schema
 *
 * Validates Organization schema for brand knowledge panel eligibility.
 * Every Organization needs a name; the homepage's also a url and a logo, which
 * Google uses for the logo in search results. Nodes that share an `@id` are one
 * organization, and are judged together.
 */
export const structuredDataOrganizationRule = defineRule({
  id: 'schema-organization',
  name: 'Organization Schema',
  description: 'Validates Organization schema for brand knowledge panel eligibility',
  category: 'schema',
  weight: 8,
  run: (context: AuditContext) => {
    // A node with two of these types is one organization
    const seen = new Set<unknown>();
    const orgs = findItemsByType(context, ORG_TYPES)
      .filter((org) => !isReference(org) && !seen.has(org.data) && seen.add(org.data))
      .map((org) => wholeNode(context.$, org));

    if (orgs.length === 0) {
      return pass('schema-organization', 'No Organization schema found (not required)', {
        found: false,
      });
    }

    const warnings: string[] = [];

    for (const org of orgs) {
      // A parent company is often given by its legal name
      const missing = getMissingFields(org, REQUIRED).filter((field) => field !== 'name' || !hasField(org, 'legalName'));
      if (missing.length > 0) {
        // Beside the site's own, complete Organization, say which one it is
        const where = org.within ? ` in ${org.within.key}` : '';
        return warn('schema-organization', `Organization${where} missing: ${missing.join(', ')}`, {
          orgCount: orgs.length,
          missing,
          ...(org.within && { within: org.within.key }),
          ...(hasField(org, '@id') && { id: org.data['@id'] }),
          ...(hasField(org, 'sameAs') && { sameAs: org.data.sameAs }),
        });
      }

      const logo = org.data.logo;
      if (typeof logo === 'string' && !/^https?:\/\//i.test(logo)) warnings.push('logo should be an absolute URL');
    }

    // The homepage describes the organisation itself. An article's publisher
    // or a person's employer only has to be named.
    // Useful on the homepage, and free to leave out
    const optional: string[] = [];
    const own = orgs.filter((org) => !isAffiliation(org));
    if (own.length > 0 && isHomepageUrl(finalUrlOf(context), context.$)) {
      optional.push(...OPTIONAL.filter((field) => !own.some((org) => hasField(org, field))));
      const missing = RECOMMENDED.filter((field) => !own.some((org) => hasField(org, field)));
      if (missing.length > 0) warnings.push(`the homepage's Organization has no ${missing.join(' or ')}`);
    }

    if (warnings.length > 0) {
      return warn('schema-organization', `Organization schema: ${warnings.join('; ')}`, {
        orgCount: orgs.length,
        warnings,
        optional,
      });
    }

    return pass('schema-organization', `${counted(orgs.length, 'Organization schema')} properly configured`, {
      orgCount: orgs.length,
      optional,
    });
  },
});
