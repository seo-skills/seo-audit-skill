/** Text a form or a glossary repeats is not what a page says */
import { expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { duplicateNearRule } from './duplicate-near.js';
import { keywordStuffingRule } from './keyword-stuffing.js';
import { readingLevelRule } from './reading-level.js';
import { getFixSuggestion } from '../../reporters/fix-suggestions.js';

const words = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(' ');
const ZONES = Array.from({ length: 300 }, (_, i) => `<option>Zone/City${i}</option>`).join('');

const similarity = async (first: string, second: string) => {
  const { contexts } = await createTestSite([first, second].map((body, i) => ({ url: `https://example.com/${i}`, html: `<html><body><main>${body}</main></body></html>` })));
  return (await duplicateNearRule.run([...contexts.values()][0]!)).status;
};

it('does not call two translations alike for the time zones in their forms', async () => {
  const form = `<form><select>${ZONES}</select></form>`;
  expect(await similarity(`<p>${words('event', 60)}</p>${form}`, `<p>${words('evento', 60)}</p>${form}`)).toBe('pass');
  expect(await similarity(`<p>${words('event', 60)}</p>${form}`, `<p>${words('event', 60)}</p>${form}`)).toBe('fail');
});

const keywords = (extra: string) => keywordStuffingRule.run(createTestContext(`<html lang="en"><body><main><h1>Notes</h1><p>${words('plain', 260)}</p>${extra}</main></body></html>`));
const stuffing = async (extra: string) => (await keywords(extra)).status;
const TIP = 'Squash merge: joins the commits of a branch together into a single commit, before the branch lands.';

it('counts the hidden explanation of a term once, however often the term is used', async () => {
  const terms = Array.from({ length: 25 }, () => `<p><span aria-describedby="t1">term<span id="t1" hidden>${TIP}</span></span></p>`).join('');
  expect(await stuffing(terms)).toBe('pass');
});

it('still counts repeated text that only says hidden, and text that shows', async () => {
  expect(await stuffing(`<p hidden>${TIP}</p>`.repeat(25))).toBe('warn');
  expect(await stuffing(`<p>${TIP}</p>`.repeat(25))).toBe('warn');
});

it('does not answer "too simple" with "simplify", nor with harder words', async () => {
  const easy = `<p>${'The cat sat on the mat. The dog ran to the man. '.repeat(20)}</p>`;
  const result = await readingLevelRule.run(createTestContext(`<html lang="en"><body><main><h1>Cat</h1>${easy}</main></body></html>`));
  expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining('reads very easily') });
  expect(result.details?.recommendation).toMatch(/meant to be this easy to read .* leave it/);
  expect(getFixSuggestion('content-reading-level')).toMatch(/Under 50.*over 80/);
});

it('counts the words of a link once when 40 links to different pages say them', async () => {
  const stories = (text: (i: number) => string) => Array.from({ length: 40 }, (_, i) => text(i)).join('');
  expect(await stuffing(stories((i) => `<div><a href="/stories/${i}"><p>Read story</p></a></div>`))).toBe('pass');
  expect(await stuffing(stories((i) => `<p><a href="/stories/${i}">Read story</a></p>`))).toBe('pass');
  // Counted once, not left out
  expect((await keywords(stories((i) => `<p><a href="/stories/${i}">Read story</a></p>`))).details?.totalWords).toBe((await keywords('<p><a href="/stories/1">Read story</a></p>')).details?.totalWords);
  // The same address each time, and the same words in no link, are written so
  expect(await stuffing(stories(() => '<p><a href="/stories/1">Read story</a></p>'))).toBe('warn');
  expect(await stuffing(stories(() => '<p>Read story</p>'))).toBe('warn');
  // Two addresses are no list, and neither is one page written in many ways
  expect(await stuffing(stories((i) => `<p><a href="/stories/${i % 2}">Read story</a></p>`))).toBe('warn');
  for (const href of ['/stories#p', '#p', '/stories?utm_content=', 'javascript:open(']) {
    expect(await stuffing(stories((i) => `<p><a href="${href}${i}">Read story</a></p>`)), href).toBe('warn');
  }
  // A sentence is no label, whatever it links to
  const sentences = await keywords(stories((i) => `<p>As our reader${i} from town${i} wrote last week: <a href="/stories/${i}">Boats for rent, cheap boats, fast boats and more boats in every harbour town</a>, and we agree.</p>`));
  expect(sentences).toMatchObject({ status: 'warn', message: expect.stringContaining('"boats" appears 160 times') });
});
