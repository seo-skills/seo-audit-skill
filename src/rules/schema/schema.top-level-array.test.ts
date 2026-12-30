// Regression: schema-type and schema-required-fields ignored a top-level JSON-LD array
// Found on a 3,900-page Next.js site crawl, 2026-12-10
//
// The site writes one script whose body is an array of nodes,
// `[{"@type":"Organization",...},{"@type":"WebSite",...}]`, which JSON-LD
// reads the same way as a @graph. Both rules read only an object's own @type
// and its @graph, so schema-type failed the page ("No JSON-LD scripts contain
// a @type field") and schema-required-fields warned that it found no types.
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataTypeRule } from './type.js';
import { structuredDataRequiredFieldsRule } from './required-fields.js';

function page(jsonLd: unknown): string {
  return `<html><head><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body></body></html>`;
}

const ORGANIZATION = { '@context': 'https://schema.org', '@type': 'Organization', name: 'Example', url: 'https://example.com', logo: 'https://example.com/logo.png', contactPoint: {}, sameAs: [], address: {} };
const WEBSITE = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Example', url: 'https://example.com', potentialAction: {}, publisher: {} };

const EVENT = { '@context': 'https://schema.org', '@type': 'Event', name: 'Meetup', startDate: '2026-05-01', location: {} };
const JOB = { '@context': 'https://schema.org', '@type': 'JobPosting', title: 'Writer', description: 'Writes', datePosted: '2026-05-01', hiringOrganization: {} };

describe('a top-level JSON-LD array is read like @graph', () => {
  it('schema-type finds the types of every node in the array', async () => {
    const result = await structuredDataTypeRule.run(createTestContext(page([ORGANIZATION, WEBSITE])));
    expect(result.status).toBe('pass');
    expect(result.details?.types).toEqual(['Organization', 'WebSite']);
  });

  it('schema-required-fields checks every node in the array', async () => {
    const result = await structuredDataRequiredFieldsRule.run(createTestContext(page([EVENT, JOB])));
    expect(result.status).toBe('pass');
    expect(result.details?.typesChecked).toBe(2);
  });

  it('schema-required-fields still fails a node in the array that misses a required field', async () => {
    const { startDate: _startDate, ...undated } = EVENT;
    const result = await structuredDataRequiredFieldsRule.run(createTestContext(page([JOB, undated])));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('Event: missing startDate');
  });

  it('schema-type still fails an array whose nodes have no @type', async () => {
    const result = await structuredDataTypeRule.run(createTestContext(page([{ name: 'Example' }, { url: 'https://example.com' }])));
    expect(result.status).toBe('fail');
  });
});
