import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contentDatesRule } from './content-dates.js';

const run = async (html: string) => contentDatesRule.run(createTestContext(`<script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script>${html}`, { url: 'https://example.com/blog/a-post' }));
const prose = `<p>${'word '.repeat(40)}</p>`;
const visible = async (html: string): Promise<unknown> => {
  const result = await run(html);
  expect(result.status).toBe('warn');
  return result.details?.visibleDate;
};

describe('a date shown beside the title', () => {
  it('is said to be there, without a form a machine reads', async () => {
    expect(await visible(`<h1>A post</h1><dl><dt>Published</dt><dd>April 30th, 2020</dd></dl>${prose}`)).toBe('April 30th, 2020');
    expect(await visible(`<span>Jan 27th, 2023</span><h1>A post</h1>${prose}`)).toBe('Jan 27th, 2023');
    expect(await visible(`<h1>News</h1><h2>A post</h2> <time>28.12.2026</time>${prose}`)).toBe('28.12.2026');
    expect(await visible(`<h1>A post</h1><cite>Jane Doe, May 2012</cite>${prose}`)).toBe('May 2012');
    expect(await visible(`<h1>A post</h1><span>Preview — Dec 23, 2026</span>${prose}`)).toBe('Dec 23, 2026');
  });

  it('is no date of another post, an event or the text', async () => {
    expect(await visible(`<h1>A post</h1>${prose}<span>Dec 23, 2026</span>`)).toBeUndefined();
    expect(await visible(`<h1>A post</h1><a href="/blog/b"><span>Dec 23, 2026</span></a>${prose}`)).toBeUndefined();
    expect(await visible(`<h1>A post</h1><div class="event"><span>Dec 23, 2026</span></div>${prose}`)).toBeUndefined();
    expect(await visible(`<h1>A post</h1>${prose}`)).toBeUndefined();
  });
});

it('reads a date box whatever space its markup leaves around the date', async () => {
  expect((await run(`<h1>A post</h1><div class="date">\n${' '.repeat(60)}12 Mayıs 2024\n${' '.repeat(60)}</div>${prose}`)).status).toBe('pass');
});
