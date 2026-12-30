import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { hreflangReturnLinksRule } from './hreflang-return-links.js';
import { hreflangRule } from './hreflang.js';

type Entry = [code: string, path: string];
const page = (path: string, entries: Entry[], { canonical, lang = 'en' }: { canonical?: string; lang?: string | null } = {}) =>
  createTestContext(
    `<html${lang ? ` lang="${lang}"` : ''}><head>${canonical ? `<link rel="canonical" href="${canonical}">` : ''}${entries
      .map(([code, target]) => `<link rel="alternate" hreflang="${code}" href="https://example.com${target}">`)
      .join('')}</head><body></body></html>`,
    { url: `https://example.com${path}` }
  );
const issuesOf = async (context: ReturnType<typeof page>) => {
  const result = await hreflangRule.run(context);
  return [result.status, ...((result.details?.issues ?? []) as Array<{ issue: string }>).map(({ issue }) => issue)];
};
const SET: Entry[] = [['x-default', '/qr'], ['es', '/es/qr'], ['tr', '/tr/qr']];

describe('a page listed only as x-default', () => {
  it('is told that, with the code its own HTML states', async () => {
    expect(await issuesOf(page('/qr', SET))).toEqual(['warn', 'This page is listed only as x-default; add hreflang="en" for its own language too']);
  });

  it('is told no code when the page states none, or another entry has it', async () => {
    const text = 'This page is listed only as x-default; add an hreflang entry for its own language too';
    expect(await issuesOf(page('/qr', SET, { lang: null }))).toEqual(['warn', text]);
    expect(await issuesOf(page('/qr', SET, { lang: 'es' }))).toEqual(['warn', text]);
  });

  it('keeps the old message when the set leaves the page out', async () => {
    expect(await issuesOf(page('/other', SET))).toEqual(['warn', 'Missing self-referencing hreflang for current page']);
  });
});

describe('a page whose canonical is another address', () => {
  const FULL: Entry[] = [['en', '/qr'], ...SET];

  it('finds its self-reference at the canonical', async () => {
    const context = page('/qr-code-generator', FULL, { canonical: '/qr' });
    expect((await hreflangReturnLinksRule.run(context)).status).toBe('pass');
    expect((await hreflangRule.run(context)).status).toBe('pass');
  });

  it('is told to add the canonical, not itself, when the set lacks it', async () => {
    const context = page('/qr-code-generator', [['es', '/es/qr']], { canonical: '/qr' });
    expect(await issuesOf(context)).toEqual(['warn', "This page's canonical address (https://example.com/qr) is missing from the hreflang set"]);
    const result = await hreflangReturnLinksRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.details?.recommendation).toContain('pointing to the canonical address');
  });

  it('still warns a page that names itself as canonical and is missing', async () => {
    const context = page('/a', FULL, { canonical: '/a' });
    expect((await hreflangReturnLinksRule.run(context)).message).toBe('Hreflang set does not include a self-referencing link for the current page');
    expect((await hreflangRule.run(context)).status).toBe('warn');
  });
});
