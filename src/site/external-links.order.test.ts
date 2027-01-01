/** Which external links are checked first, and which twice */
import { describe, expect, it } from 'vitest';
import type { LinkInfo, UrlInfo } from '../types.js';
import { checkExternalLinks } from './external-links.js';

const answer = (url: string, more: Partial<UrlInfo> = {}) => ({ url, status: 200, verdict: 'ok', ...more }) as UrlInfo;
const page = (url: string, hrefs: string[]) => ({ url, links: hrefs.map((href) => ({ href, isInternal: false }) as LinkInfo) });

async function check(pages: ReturnType<typeof page>[], maxUrls = 100, first: (url: string) => Partial<UrlInfo> = () => ({})) {
  const asked: string[] = [];
  const again: string[] = [];
  const service = {
    status: async (url: string) => (asked.push(url), answer(url, first(url))),
    statusAgain: async (url: string) => (again.push(url), answer(url, { status: 404, verdict: 'broken' })),
  } as unknown as Parameters<typeof checkExternalLinks>[0];
  const result = await checkExternalLinks(service, pages, { maxUrls, budgetMs: 5000 });
  return { asked, again, result };
}

describe('checkExternalLinks', () => {
  it("starts with the audited domain's other hosts, then takes one link from each page in turn", async () => {
    const directory = page('https://example.com/list', Array.from({ length: 20 }, (_, i) => `https://a${String(i).padStart(2, '0')}.test/`));
    const post = page('https://example.com/post', ['https://z.test/source', 'https://app.example.com/terms']);
    const { asked } = await check([directory, post], 3);
    expect(asked).toEqual(['https://app.example.com/terms', 'https://a00.test/', 'https://z.test/source']);
  });

  it('asks a link that did not answer in time once more', async () => {
    const { again, result } = await check([page('https://example.com/', ['https://slow.test/', 'https://ok.test/'])], 100, (url) =>
      url.includes('slow') ? { status: 0, failure: 'timeout', verdict: 'unknown' as UrlInfo['verdict'] } : {}
    );
    expect(again).toEqual(['https://slow.test/']);
    expect(result.results.get('https://slow.test/')).toMatchObject({ verdict: 'broken', status: 404 });
  });
});
