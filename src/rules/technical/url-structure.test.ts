import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { urlStructureRule } from './url-structure.js';

const judge = async (path: string) => urlStructureRule.run(createTestContext('', { url: `https://shop.test${path}` }));

it('technical-url-structure: takes an underscore between words for a fault, and no other', async () => {
  for (const path of ['/a-_b/', '/_next/x', '/dress-_27x-red/5529']) expect((await judge(path)).status).toBe('pass');
  // Asked twice: a pattern that keeps its place would miss the second
  for (const path of ['/a_b', '/a_b', '/cleaning_191', '/blouse__red']) expect((await judge(path)).status).toBe('fail');
});
