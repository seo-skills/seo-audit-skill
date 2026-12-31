import { defineRule } from '../define-rule.js';
import { judgeMarkup } from './markup-findings.js';

const ID = 'schema-vocabulary-terms';

/**
 * Rule: names schema.org does not have
 *
 * A type or a property that is not in the vocabulary, by a slip of the
 * keyboard, another case or a wrong guess, is read by nobody. Names of other
 * vocabularies are left alone.
 */
export const vocabularyTermsRule = defineRule({
  id: ID,
  name: 'Schema.org Names',
  description: 'Checks that every type and property in the structured data is one schema.org has',
  category: 'schema',
  weight: 5,
  advisory: true,
  run: (context) =>
    judgeMarkup(context, {
      id: ID,
      wanted: ({ code }) => code === 'unknown-type' || code === 'unknown-property' || code === 'no-context',
      problem: 'Structured data uses names schema.org does not have',
      fine: 'Every type and property is one schema.org has',
      recommendation: 'Write the name as schema.org does, upper and lower case included, and take out a property it does not have.',
    }),
});
