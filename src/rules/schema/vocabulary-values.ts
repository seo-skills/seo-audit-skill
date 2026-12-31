import { typeName } from '../../structured-data/model.js';
import { defineRule } from '../define-rule.js';
import { judgeMarkup } from './markup-findings.js';

const ID = 'schema-vocabulary-values';

/**
 * Rule: values schema.org cannot read
 *
 * A date, duration, number, address or enumeration member that is not written
 * in the form schema.org gives it. A plain text where a thing is expected is
 * allowed by schema.org, and no finding.
 */
export const vocabularyValuesRule = defineRule({
  id: ID,
  name: 'Schema.org Values',
  description: 'Checks that dates, durations, numbers, addresses and enumeration members in the structured data are written in the form schema.org gives them',
  category: 'schema',
  weight: 4,
  advisory: true,
  run: (context) =>
    judgeMarkup(context, {
      id: ID,
      // The availability of an offer is `schema-product`'s to judge
      wanted: ({ source, code, url }, item) => source === 'schema.org' && code === 'wrong-value' && !(typeName(item) === 'Offer' && url.endsWith('/availability')),
      problem: 'Structured data has values schema.org cannot read',
      fine: 'Dates, numbers and other values are in the form schema.org gives them',
      recommendation: 'Write dates and times in ISO 8601 (2026-01-31T09:00:00+00:00), durations as PT1H30M, numbers without separators or symbols, and members of an enumeration by their schema.org address.',
    }),
});
