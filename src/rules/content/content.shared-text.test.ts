/**
 * Pages that share a heading or a text for a reason: language versions of one
 * page, and the code samples of a reference.
 */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { duplicateH1Rule } from './duplicate-h1.js';
import { duplicateNearRule } from './duplicate-near.js';

const HOST = 'https://example.com';
const prose = (count: number, from = 0): string => Array.from({ length: count }, (_, i) => `word${i + from}`).join(' ');
const page = (path: string, body: string, { lang = 'en', to = {} as Record<string, string> } = {}) => ({
  url: HOST + path,
  html: `<html lang="${lang}"><head>${Object.entries(to).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${HOST}${href}">`).join('')}</head><body><main>${body}</main></body></html>`,
});

describe('content-duplicate-h1', () => {
  it('lets pages linked with hreflang share a name, and no others', async () => {
    const name = '<h1>Jane Doe</h1>';
    const { contexts } = await createTestSite([
      page('/author/jane', name, { to: { tr: '/tr/yazar/jane' } }),
      page('/tr/yazar/jane', name, { lang: 'tr' }),
      page('/one', '<h1>Same</h1>'),
      page('/two', '<h1>Same</h1>'),
    ]);
    const run = async (path: string) => duplicateH1Rule.run(contexts.get(HOST + path)!);
    expect((await run('/author/jane')).status).toBe('pass');
    expect((await run('/tr/yazar/jane')).status).toBe('pass');
    expect((await run('/one')).status).toBe('warn');
  });

  it('reads an H1 of invisible characters as none, and keeps those in a word', async () => {
    const { contexts } = await createTestSite([page('/a', '<h1>\u200c</h1>'), page('/b', '<h1>\u200c</h1>'), page('/c', '<h1>می\u200cخواهم</h1>'), page('/d', '<h1>می\u200cخواهم</h1>')]);
    expect((await duplicateH1Rule.run(contexts.get(`${HOST}/a`)!)).status).toBe('not-measured');
    expect((await duplicateH1Rule.run(contexts.get(`${HOST}/c`)!)).details).toMatchObject({ h1: 'می\u200cخواهم' });
  });
});

describe('content-duplicate-near', () => {
  const near = async (pages: ReturnType<typeof page>[]) => duplicateNearRule.run((await createTestSite(pages)).contexts.get(pages[0].url)!);

  it('does not ask for the hreflang two untranslated pages have', async () => {
    const text = `<h1>T</h1><p>${prose(200)}</p>`;
    const linked = await near([page('/de/t', text, { lang: 'de', to: { tr: '/tr/t' } }), page('/tr/t', text, { lang: 'tr' })]);
    expect(linked.status).toBe('fail');
    expect(linked.details!.recommendation).toContain('translate the one');
    expect(linked.details!.recommendation).not.toContain('hreflang');
    expect(linked.details!.impact).not.toContain('compete');

    // The regional page is not in its own list, so nothing says what it is a version for
    const region = await near([page('/gb', text, { lang: 'en-GB', to: { 'en-US': '/us' } }), page('/us', text, { lang: 'en-US' })]);
    expect(region.status).toBe('fail');
    expect(region.details!.recommendation).toContain('list both on both pages');

    const apart = await near([page('/de/t', text, { lang: 'de' }), page('/tr/t', text, { lang: 'tr' })]);
    expect(apart.details!.recommendation).toContain('link them with hreflang');
    expect(apart.details!.impact).toContain('compete');
  });

  it('does not call two endpoints alike for the code samples they share', async () => {
    const sample = `<pre>${prose(300)}</pre>`;
    const endpoint = (path: string, from: number, code = sample) => page(path, `<h1>E</h1><p>${prose(40, from)}</p>${code}`);
    expect((await near([endpoint('/a', 1000), endpoint('/b', 2000)])).status).toBe('pass');
    // The same words too: still one text on two addresses
    expect((await near([endpoint('/a', 1000), endpoint('/b', 1000)])).status).toBe('fail');
    // Alike beside other code: no finding before, none now
    expect((await near([endpoint('/a', 1000), endpoint('/b', 1000, `<pre>${prose(300, 5000)}</pre>`)])).status).toBe('pass');
    // Hardly more than code: compared by it
    expect((await near([page('/a', `<h1>A</h1>${sample}`), page('/b', `<h1>B</h1>${sample}`)])).status).toBe('fail');
  });
});
