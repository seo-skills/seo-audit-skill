/** `seomator diff` finds a page under the site's other name, as the other commands do. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getAuditsDatabase } from '../storage/index.js';
import { HtmlRecorder } from '../storage/html-recorder.js';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { runDiff } from './diff.js';

const save = (url: string, html: string) => {
  const { auditId } = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url)), { run: { crawl: true } as never });
  const recorder = HtmlRecorder.begin(getAuditsDatabase().html, { save: true, rendered: false, crawlsPerSite: 9, maxBytes: 1e9 }, { auditId, url, crawl: true })!;
  recorder.add(url, () => ({ source: html }));
  recorder.finish();
};
beforeAll(() => {
  for (const url of ['http://lamps.test:8971/a', 'https://www.shades.test/a', 'https://www.both.test/a', 'https://both.test/a']) {
    save(url, '<p>Old words</p>');
    save(url, '<p>New words</p>');
  }
});
afterEach(() => void (process.exitCode = undefined));

async function diff(url: string) {
  const [out, err]: string[][] = [[], []];
  vi.spyOn(console, 'log').mockImplementation((...args) => void out!.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void err!.push(args.join(' ')));
  await runDiff(url, undefined, undefined, { html: false, raw: false, rendered: false, json: true, context: 3 });
  vi.restoreAllMocks();
  return { code: Number(process.exitCode ?? 0), document: JSON.parse(out!.join('')), err: err!.join('') };
}

describe('the address of a page to compare', () => {
  it.each([
    ['http://www.lamps.test:8971/a', 'http://lamps.test:8971/a'],
    ['https://shades.test/a', 'https://www.shades.test/a'],
  ])('%s opens %s, and says so beside the answer', async (typed, stored) => {
    const { code, document, err } = await diff(typed);
    expect(code).toBe(0);
    expect(document).toMatchObject({ url: stored, diff: { changed: true } });
    expect(err).toContain(`This is ${new URL(stored).host}.`);
  });

  it('is the one typed where both names are stored', async () => {
    const { document, err } = await diff('https://both.test/a');
    expect(document.url).toBe('https://both.test/a');
    expect(err).toBe('');
  });

  it('opens no other site and no other page', async () => {
    for (const url of ['https://blog.shades.test/a', 'https://shades.test/b', 'https://other.example/a']) {
      const { code, document } = await diff(url);
      expect(code).toBe(2);
      expect(document).toMatchObject({ code: 'no-html', message: expect.stringContaining(url) });
    }
  });
});
