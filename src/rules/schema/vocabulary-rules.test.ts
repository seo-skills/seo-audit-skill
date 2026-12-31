import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { googleRequiredRule } from './google-required.js';
import { structuredDataRequiredFieldsRule } from './required-fields.js';
import { vocabularyTermsRule } from './vocabulary-terms.js';
import { vocabularyUsageRule } from './vocabulary-usage.js';
import { vocabularyValuesRule } from './vocabulary-values.js';

const URL_ = 'https://example.com/mug';
const judge = (rule: AuditRule, data: object) =>
  rule.run(createTestContext(`<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data })}</script>`, { url: URL_ }));
const rules = [googleRequiredRule, vocabularyTermsRule, vocabularyUsageRule, vocabularyValuesRule];

describe('the rules that read the checked structured data', () => {
  it('count for no score', () => {
    expect(rules.map(({ advisory }) => advisory)).toEqual([true, true, true, true]);
  });

  it('measure nothing without schema.org markup', async () => {
    for (const rule of rules) {
      expect(await rule.run(createTestContext('<p>Text</p>'))).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
      expect((await judge(rule, { '@context': 'https://example.com/terms.json', '@type': 'Mug' })).status).toBe('not-measured');
    }
  });

  it('pass on markup with nothing wrong', async () => {
    for (const rule of rules) expect((await judge(rule, { '@type': 'Article', headline: 'Mugs', datePublished: '2026-01-31' })).status).toBe('pass');
  });

  it('each say their own problem, by type and field and without a value', async () => {
    const data = { '@type': 'VideoGame', nme: 'Quest', jobTitle: 'x', datePublished: '31.01.2026', publication: undefined };
    expect((await judge(vocabularyTermsRule, data)).message).toBe('Structured data uses names schema.org does not have: VideoGame.nme');
    expect((await judge(vocabularyUsageRule, data)).message).toBe('Structured data uses properties where schema.org does not list them: VideoGame.jobTitle');
    const values = await judge(vocabularyValuesRule, data);
    expect(values).toMatchObject({ status: 'warn', message: 'Structured data has values schema.org cannot read: VideoGame.datePublished' });
    expect(values.details).toMatchObject({ problems: [{ at: 'VideoGame.datePublished', documentation: 'https://schema.org/datePublished' }] });
  });

  it('say one mistake of a list once, and are the same for two pages of a template', async () => {
    const list = (from: number) => ({ '@graph': [0, 1, 2].map((n) => ({ '@type': 'Event', name: `Fair ${from + n}`, startDate: `${from + n} May`, location: 'Hall' })) });
    const [one, other] = await Promise.all([judge(vocabularyValuesRule, list(1)), judge(vocabularyValuesRule, list(7))]);
    expect(one.message).toBe('Structured data has values schema.org cannot read: Event.startDate');
    expect(other.message).toBe(one.message);
    expect(one.details?.problems).toHaveLength(1);
  });

  it('name a script without @context', async () => {
    const result = await vocabularyTermsRule.run(createTestContext('<script type="application/ld+json">{"@type":"Article","headline":"Mugs"}</script>'));
    expect(result.message).toBe('Structured data uses names schema.org does not have: Article (no @context)');
  });
});

describe('schema-google-required', () => {
  it('leaves what another rule reports to that rule', async () => {
    expect((await judge(googleRequiredRule, { '@type': 'Product', description: 'A mug' })).status).toBe('pass');
    expect((await judge(googleRequiredRule, { '@type': 'VideoObject' })).status).toBe('pass');
  });

  it('reports a field no other rule looks at', async () => {
    const result = await judge(googleRequiredRule, { '@type': 'ProfilePage', name: 'Ada' });
    expect(result.message).toBe('Structured data lacks what a Google rich result needs: ProfilePage.mainEntity');
    expect(result.details?.problems).toMatchObject([{ result: 'Profile page' }]);
  });

  it('reports an item Google may not read as a result, and says that it may not', async () => {
    const result = await judge(googleRequiredRule, { '@type': 'WebPage', about: { '@type': 'Event', name: 'Fair', description: 'Held each May' } });
    expect(result.message).toBe('Structured data lacks what a Google rich result needs: Event.location, Event.startDate');
    expect(result.details?.problems).toMatchObject([{ problem: expect.stringContaining('does not say whether it reads an item in this place') }, {}]);
    expect((await judge(googleRequiredRule, { '@type': 'WebPage', mentions: { '@type': 'Event', name: 'Fair', description: 'Held each May' } })).status).toBe('pass');
  });

  const app = { '@type': 'SoftwareApplication', name: 'App', operatingSystem: 'Web' };
  const event = { name: 'Fair', location: 'Hall' };
  it.each<[string, object]>([
    ['the page itself', app],
    ['what a page is about, under another name', { '@type': 'WebPage', name: 'How to connect', about: app }],
    ['what a page is about, under its own name', { '@type': 'WebPage', name: 'App', about: app }],
    ['a part of a page', { '@type': 'WebPage', hasPart: app }],
    ['the main entity', { '@type': 'WebPage', mainEntity: app }],
    ['an event', { '@type': 'Event', ...event }],
    ['a kind of event', { '@type': 'MusicEvent', ...event }],
  ])('and schema-required-fields never say one gap twice, nor leave it out: %s', async (_, data) => {
    const said = await Promise.all([googleRequiredRule, structuredDataRequiredFieldsRule].map(async (rule) => ['warn', 'fail'].includes((await judge(rule, data)).status)));
    expect(said.filter(Boolean)).toHaveLength(1);
  });
});

it('leaves the availability of an offer to schema-product', async () => {
  expect((await judge(vocabularyValuesRule, { '@type': 'Product', name: 'Mug', offers: { '@type': 'Offer', availability: 'yes' } })).status).toBe('pass');
});
