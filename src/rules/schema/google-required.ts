import { defineRule } from '../define-rule.js';
import { judgeMarkup } from './markup-findings.js';

const ID = 'schema-google-required';

/**
 * Rule: what a Google rich result needs and the markup leaves out
 *
 * For the fields no other rule reports: those of `schema-product`,
 * `schema-review`, `schema-video`, `schema-local-business`,
 * `schema-breadcrumb`, `schema-website-search` and `schema-required-fields`
 * stay theirs (`scoredBy` in `google-features.ts`), on the items they look at.
 */
export const googleRequiredRule = defineRule({
  id: ID,
  name: 'Google Rich Result Fields',
  description: 'Checks the fields Google Search documents as required for a rich result, where no other rule does',
  category: 'schema',
  weight: 5,
  advisory: true,
  run: (context) =>
    judgeMarkup(context, {
      id: ID,
      wanted: ({ source }) => source === 'google',
      problem: 'Structured data lacks what a Google rich result needs',
      fine: 'Nothing else is missing for a Google rich result',
      recommendation: 'Add the field if visitors can see its content on this page. Without a required field Google does not show the rich result; the page itself can still be found.',
    }),
});
