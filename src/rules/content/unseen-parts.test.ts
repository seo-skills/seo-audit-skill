/** What a page holds and nobody reads there: patterns a script fills, frames, a text no search result shows, and how wide a title is */
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { descriptionPresentRule } from '../core/description-present.js';
import { structuredDataPresentRule } from '../schema/present.js';
import { schemaDriftRule } from '../geo/schema-drift.js';
import { descriptionPixelWidthRule } from './description-pixel-width.js';
import { keywordStuffingRule } from './keyword-stuffing.js';
import { titlePixelWidthRule } from './title-pixel-width.js';
import { bodyText } from './utils/visible-text.js';
import { wordCountRule } from './word-count.js';

const page = (body: string, head = '', extra: Partial<AuditContext> = {}) =>
  createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, { url: 'https://example.com/a', ...extra });

describe('content-word-count', () => {
  const PATTERN = '<div class="card">${item.title} ${item.price}</div><p>{{ product.name }} in {{ product.colours }}</p>';

  it('does not judge a page whose text a script fills in', async () => {
    expect(await wordCountRule.run(page(`<main><h1>Chairs</h1>${PATTERN}</main>`))).toMatchObject({ status: 'not-measured', reason: 'needs-render', details: { wordCount: 2 } });
  });

  it('does once the script has run, and where the pattern stands in code, in the basket, in a box over the page or in a manual', async () => {
    const rendered = page('<main><h1>Chairs</h1><p>Two chairs.</p></main>');
    for (const context of [
      page(`<main><h1>Chairs</h1>${PATTERN}</main>`, '', { rendered$: rendered.$ }),
      page(`<main><h1>Chairs</h1><pre>${PATTERN}</pre><p>Two chairs.</p></main>`),
      page(`<main><h1>Chairs</h1><p>Two chairs.</p></main><div class="mini-cart">${PATTERN}</div>`),
      // A size chart that opens over the page, a hidden part and an example in a manual
      page(`<main><h1>Chairs</h1><p>Two chairs.</p><div><div class="size-chart-modal">${PATTERN}</div></div></main>`),
      page(`<main><h1>Chairs</h1><p>Two chairs.</p><div hidden>${PATTERN}</div></main>`),
      page(`<main><h1>Chairs</h1><p>An \${name("x")} stands for the name.</p></main>`, '', { url: 'https://example.com/docs/names' }),
    ]) expect(['warn', 'fail']).toContain((await wordCountRule.run(context)).status);
  });

  it('counts neither a pattern nor what stands in a frame', async () => {
    const text = `<p>${'word '.repeat(310)}</p>`;
    const plain = await wordCountRule.run(page(`<main>${text}</main>`));
    expect((await wordCountRule.run(page(`<main>${text}${PATTERN.replace(' in ', ' ')}<iframe src="/w">Your browser shows no frames</iframe></main>`))).details?.wordCount).toBe(plain.details?.wordCount);
  });
});

it('content-keyword-stuffing takes the language from the whole page where little of it is running text', async () => {
  const turkish = Array.from({ length: 60 }, () => '<li>Yılın her günü gönüllü öğretmenlerle çalışıyoruz</li>').join('');
  expect(await keywordStuffingRule.run(page(`<main><h1>Etkinlik</h1><ul>${turkish}</ul></main>`))).toMatchObject({ status: 'not-measured', reason: 'unsupported' });
});

describe('content-keyword-stuffing', () => {
  const words = (from: number, count: number) => Array.from({ length: count }, (_, i) => `term${String.fromCharCode(97 + ((from + i) % 26))}${String.fromCharCode(97 + (((from + i) / 26) % 26))}`).join(' ');
  const verdict = async (body: string) => (await keywordStuffingRule.run(page(`<main><h1>Plans</h1><p>${words(0, 300)}.</p>${body}</main>`))).status;
  const sentence = (i: number) => `<p>Our harbour office ${words(i * 9, 9)} near the harbour and ${words(i * 9 + 200, 6)} harbour.</p>`;

  it('warns of sentences that each say a word again', async () => {
    expect(await verdict(Array.from({ length: 60 }, (_, i) => sentence(i)).join(''))).toBe('warn');
  });

  it('reads the note under each price of a table once', async () => {
    const note = (i: number) => `<div><div>Servers in the harbour include the harbour traffic, and each further harbour unit costs ${i}.50 a month without tax.</div></div>`;
    expect(await verdict(Array.from({ length: 60 }, (_, i) => note(i)).join(''))).toBe('pass');
  });

  it('does not read the label before each address of a list of offices', async () => {
    const offices = (label: string) => Array.from({ length: 200 }, (_, i) => `<p>${words(i * 4, 4)} and it is for all of us and for all of you on the<br>Tel: +1 555 010 24<br>${label} office@example.com</p>`).join('');
    expect(await verdict(offices('Email:'))).toBe('pass');
    expect(await verdict(offices('Email, email or email'))).toBe('warn');
  });

  it('asks the whole page, where its text stands between lists of other words', async () => {
    const list = `<ul>${Array.from({ length: 500 }, (_, i) => `<li>${words(i * 6, 6)}</li>`).join('')}</ul>`;
    expect(await verdict(Array.from({ length: 60 }, (_, i) => sentence(i)).join('') + list)).toBe('pass');
  });
});

it('leaves the text inside a frame, for browsers without frames, out of what a visitor reads', () => {
  expect(bodyText(page('<p>Chairs</p><iframe src="/w">No frames here</iframe>').$)).toBe('Chairs');
});

describe('core-description-present', () => {
  it('asks no description of a page that no search result shows', async () => {
    const run = (head: string, extra?: Partial<AuditContext>) => descriptionPresentRule.run(page('<h1>A</h1>', head, extra));
    expect(await run('<meta name="robots" content="noindex">')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(await run('<link rel="canonical" href="https://example.com/b">')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await run('<link rel="canonical" href="https://example.com/a">')).status).toBe('fail');
    expect((await run('')).status).toBe('fail');
    // One that has a description has it, whoever reads it
    expect((await run('<meta name="robots" content="noindex"><meta name="description" content="Chairs">')).status).toBe('pass');
  });
});

describe('the width of a title and a description', () => {
  it('counts a line break and the spaces after it as one space', async () => {
    const spaced = `Chairs and tables for\n${' '.repeat(80)}every room`;
    const width = async (title: string) => (await titlePixelWidthRule.run(page('', `<title>${title}</title>`))).details?.pixelWidth ?? (await titlePixelWidthRule.run(page('', `<title>${title}</title>`))).message;
    expect(await width(spaced)).toEqual(await width('Chairs and tables for every room'));
    const described = (text: string) => descriptionPixelWidthRule.run(page('', `<meta name="description" content="${text}">`));
    const sentence = 'Chairs, tables and lamps for every room of the house,';
    expect((await described(`${sentence}\n${' '.repeat(300)}${sentence}`)).status).toBe((await described(`${sentence} ${sentence}`)).status);
  });

  it('tells a Japanese or Chinese page how many of its letters fit', async () => {
    const advice = async (text: string) => (await descriptionPixelWidthRule.run(page('', `<meta name="description" content="${text}">`))).details?.recommendation;
    expect(await advice('部屋のための椅子と机を選びます。'.repeat(8))).toContain('about 65 characters');
    expect(await advice('Chairs, tables and lamps for every room of the house. '.repeat(5))).toContain('about 155 characters');
  });
});

describe('schema-present', () => {
  const ADDS = '<script>self.__data.push("{\\"type\\":\\"application/ld+json\\"}")</script>';

  it('does not say there is none where a script names JSON-LD', async () => {
    expect(await structuredDataPresentRule.run(page('<h1>A</h1>', ADDS))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect((await structuredDataPresentRule.run(page('<h1>A</h1>', '<script>var a = 1</script>'))).status).toBe('fail');
  });

  it('looks at the rendered page for it', async () => {
    const rendered = (head: string) => page('<h1>A</h1>', ADDS, { rendered$: page('<h1>A</h1>', head).$ });
    expect((await structuredDataPresentRule.run(rendered('<script type="application/ld+json">{"@type":"WebPage"}</script>'))).status).toBe('pass');
    expect(await structuredDataPresentRule.run(rendered(''))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

it('geo-schema-drift says that a text is not shown, not that it contradicts the page', async () => {
  const result = await schemaDriftRule.run(page('<h1>Chairs</h1><p>We sell chairs.</p>', '<title>Chairs</title><script type="application/ld+json">{"@type":"WebPage","name":"Chairs","description":"Seats made of oak and steel by hand"}</script>'));
  expect(result).toMatchObject({ status: 'warn', message: '1 schema field says what the page does not show in these words: description' });
  expect(result.details?.recommendation).toContain('the same thing in other words is no contradiction');
});
