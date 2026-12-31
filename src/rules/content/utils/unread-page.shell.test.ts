/** An application's shell is not a page without words: every rule that counts says so */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../../testing/test-context.js';
import { contentStructureRule } from '../../geo/content-structure.js';
import { semanticHtmlRule } from '../../geo/semantic-html.js';
import { wordCountRule } from '../word-count.js';
import { textIsInScript } from './unread-page.js';

const SCRIPT = '<script src="/app.js"></script>';
const page = (body: string) => `<html><body>${body}</body></html>`;
const results = (body: string) => Promise.all([wordCountRule, contentStructureRule, semanticHtmlRule].map((rule) => rule.run(createTestContext(page(body), { url: 'https://example.com/a' }))));
const statuses = async (body: string) => (await results(body)).map(({ status }) => status);

describe('a shell with a root of any name', () => {
  it('is not measured by the rules on words and structure', async () => {
    for (const result of await results(`<shop-root></shop-root>${SCRIPT}`)) {
      expect(result.status, result.ruleId).toBe('not-measured');
      expect(result.reason, result.ruleId).toBe('needs-render');
    }
  });

  it('is judged with no script to fill it, or with a part of the page in it', async () => {
    expect(await statuses('<shop-root></shop-root>')).toEqual(['fail', 'fail', 'fail']);
    for (const part of ['<main><p>Soon</p></main>', '<h1>Shoes</h1>', '<a href="/">Home</a>']) expect(await statuses(`${part}${SCRIPT}`), part).toEqual(['fail', 'fail', 'fail']);
  });
});

describe('the empty root of an application', () => {
  const skip = '<a href="#main">Skip to main content</a>';
  const inScript = (body: string) => textIsInScript(load(page(body)));

  it('is where the text will be, a skip link beside it or not', async () => {
    expect(inScript(`${skip}<div id="app"></div>${SCRIPT}`)).toBe(true);
    expect((await results(`${skip}<div id="app"></div>${SCRIPT}`))[0]).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('says nothing beside a text, without a script, or in the footer', () => {
    expect(inScript(`<p>${'word '.repeat(120)}</p><div id="app"></div>${SCRIPT}`)).toBe(false);
    expect(inScript(`${skip}<div id="app"></div>`)).toBe(false);
    expect(inScript(`<p>Short text</p><footer><div id="app"></div></footer>${SCRIPT}`)).toBe(false);
  });
});
