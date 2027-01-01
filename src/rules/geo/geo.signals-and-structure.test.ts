import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contentSignalsRule } from './content-signals.js';
import { contentStructureRule } from './content-structure.js';
import { semanticHtmlRule } from './semantic-html.js';

describe('geo-content-signals: the fourth key', () => {
  const run = (robotsTxtContent: string) => contentSignalsRule.run(createTestContext('<p>x</p>', { robotsTxtContent }));

  it.each(['immediate', 'reference', 'full'])('accepts use=%s', async (use) => {
    expect((await run(`User-agent: *\nContent-Signal: search=yes, ai-train=yes, use=${use}`)).status).toBe('pass');
  });

  it('still names a wrong value and an unknown key, each once', async () => {
    const line = 'Content-Signal: use=yes, ai-input=maybe, crawl=no';
    expect((await run(`${line}\n${line}`)).message).toBe('Content-Signal problem: use=yes; ai-input=maybe; unknown key crawl');
  });
});

describe('geo-content-structure: which table holds data', () => {
  const run = (table: string) => contentStructureRule.run(createTestContext(`<html><body><main><h1>A</h1><h2>B</h2><p>${'word '.repeat(40)}</p>${table}</main></body></html>`));

  it.each([
    ['a header', '<table><tr><th>City</th></tr><tr><td>Bursa</td></tr></table>', true],
    ['a caption', '<table><caption>Cities</caption><tr><td>Bursa</td></tr></table>', true],
    ['neither', '<table width="785"><tr><td>Menu</td></tr></table>', false],
    ['a header and role="presentation"', '<table role="presentation"><tr><th>Menu</th></tr></table>', false],
  ])('with %s', async (_, table, hasTables) => {
    expect((await run(table)).details).toMatchObject({ hasTables });
  });
});

describe('a bot protection page', () => {
  it.each([semanticHtmlRule, contentStructureRule])('$id is not measured', async (rule) => {
    const page = createTestContext('<html><body><script>window._cf_chl_opt = {}</script></body></html>', { statusCode: 403 });
    expect((await rule.run(page)).reason).toBe('could-not-verify');
  });
});
