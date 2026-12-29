/** The likeness of two long pages is that of their first words, and the finding says so. */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { duplicateNearRule } from './duplicate-near.js';

const words = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name}${i}`).join(' ');
const page = (path: string, text: string) => ({ url: `https://example.com/${path}`, html: `<html lang="en"><body><main><h1>Guide</h1><p>${text}</p></main></body></html>` });
const near = async (...pages: ReturnType<typeof page>[]) => duplicateNearRule.run((await createTestSite(pages)).contexts.get(pages[0].url)!);

describe('content-duplicate-near on long pages', () => {
  it('says that only the first 500 words were compared', async () => {
    const start = words('same', 600);
    const result = await near(page('a', `${start} ${words('one', 900)}`), page('b', `${start} ${words('two', 900)}`));
    expect(result).toMatchObject({ status: 'fail', message: expect.stringMatching(/100% similar to .*, comparing the first 500 words of each$/), details: { comparedWords: 500 } });
  });

  it('says nothing of the kind when the whole pages were compared', async () => {
    const result = await near(page('a', words('same', 200)), page('b', words('same', 200)));
    expect(result.status).toBe('fail');
    expect(result.message).not.toContain('first 500 words');
    expect(result.details).not.toHaveProperty('comparedWords');
  });
});
