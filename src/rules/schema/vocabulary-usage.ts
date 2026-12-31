import { defineRule } from '../define-rule.js';
import { judgeMarkup } from './markup-findings.js';

const ID = 'schema-vocabulary-usage';

/**
 * Rule: a property on a type it is not listed for
 *
 * schema.org calls its lists of properties and values guidelines: this is
 * markup that can be read and most likely says something else than was meant.
 */
export const vocabularyUsageRule = defineRule({
  id: ID,
  name: 'Schema.org Property Use',
  description: 'Checks that each property in the structured data is on a type schema.org lists it for, and holds a type it lists for it',
  category: 'schema',
  weight: 3,
  advisory: true,
  run: (context) =>
    judgeMarkup(context, {
      id: ID,
      wanted: ({ code }) => code === 'property-not-for-type' || code === 'wrong-type',
      problem: 'Structured data uses properties where schema.org does not list them',
      fine: 'Each property is on a type schema.org lists it for',
      recommendation: 'Move the property to the item it describes, or use the type or property schema.org lists for it.',
    }),
});
