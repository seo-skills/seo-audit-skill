/** The heading a page starts with is named by its words */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { hierarchyRule } from './heading-hierarchy.js';
describe('content-heading-hierarchy', () => {
  it('says which heading comes before the H1, without the style of its icon', async () => {
    const result = await hierarchyRule.run(createTestContext('<html><body><main><h3><svg><style>.a{fill:red}</style></svg>Join our newsletter</h3><h1>Guide</h1></main></body></html>'));
    expect(JSON.stringify(result.details)).toContain('starts with <h3> \\"Join our newsletter\\"');
    expect(JSON.stringify(result.details)).not.toContain('fill');
  });
});
