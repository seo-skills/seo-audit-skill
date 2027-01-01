/** What a finding says and advises where its first wording was too strong, or wrong for the case */
import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import type { SiteContext, UrlObservation } from '../types.js';
import { autocompleteRule } from './a11y/autocomplete.js';
import { duplicateExactRule } from './content/duplicate-exact.js';
import { documentWriteRule } from './js/document-write.js';
import { externalCountRule } from './links/external-count.js';
import { redirectChainsRule } from './links/redirect-chains.js';
import { domSizeRule } from './perf/dom-size.js';

describe('a11y-autocomplete', () => {
  const advice = async (html: string) => (await autocompleteRule.run(createTestContext(html))).details as { recommendation: string; missing: Array<{ token?: string }> };

  it.each([
    '<input type="tel" name="Faks">', '<input id="kvkk-fax" type="tel">', '<label for="n">Fax number</label><input type="tel" id="n">', '<label>Telefax <input type="tel"></label>',
    '<input type="tel" name="companyFaxNo">', '<input type="tel" placeholder="Numéro de télécopie">',
  ])('names the token of a fax number for %s', async (html) => {
    const { recommendation, missing } = await advice(html);
    expect(missing).toEqual([expect.objectContaining({ token: 'fax tel' })]);
    expect(recommendation).toContain('autocomplete="fax tel"');
    expect(recommendation).not.toContain('autocomplete="tel"');
  });

  it('keeps "tel" for a phone number, and names both where a form has both', async () => {
    expect((await advice('<input type="tel" name="phone">')).recommendation).not.toContain('fax');
    const both = (await advice('<input type="tel" name="phone"><input type="tel" name="fax">')).recommendation;
    expect(both).toContain('autocomplete="tel"');
    expect(both).toContain('autocomplete="fax tel"');
  });

  it('explains the choice where one field takes either number', async () => {
    for (const html of ['<label>Telefon / Faks <input type="tel" name="contact"></label>', '<input type="tel" name="phoneFax">', '<input type="tel" placeholder="Tel/Fax">']) {
      const { recommendation, missing } = await advice(html);
      expect(missing, html).toEqual([expect.objectContaining({ either: true })]);
      expect(missing[0], html).not.toHaveProperty('token');
      expect(recommendation, html).toMatch(/"tel" where .*"fax tel" where/);
    }
  });

  it('gives an email field its own token, whatever its name', async () => {
    const { recommendation, missing } = await advice('<input type="email" name="fax_email">');
    expect(missing[0]).not.toHaveProperty('token');
    expect(recommendation).toContain('autocomplete="email"');
    expect(recommendation).not.toContain('fax');
  });

  it('passes a fax field with its token', async () => {
    expect((await autocompleteRule.run(createTestContext('<input type="tel" name="fax" autocomplete="fax tel">'))).status).toBe('pass');
  });
});

describe('js-document-write', () => {
  const run = async (code: string) => documentWriteRule.run(createTestContext(`<script>${code}</script>`));

  it.each(['document.write(new Date().getFullYear());', 'var y = new Date(); document.write(y.getFullYear())', "document.write('<b>' + new Date().getFullYear() + '</b>')", 'document.write(`&copy; ${new Date().getFullYear()} Shop`)', `document.write('<p>Hello</p>')`])(
    'says that a few words cost little: %s',
    async (code) => {
      const { status, message } = await run(code);
      expect(status).toBe('warn');
      expect(message).toContain('costs little');
      expect(message).not.toContain('delays');
    }
  );

  it.each([`document.write('<script src="https://cdn.test/a.js"><\\/script>')`, `document.write('<scr' + 'ipt src="/a.js"></scr' + 'ipt>')`, `document.write(unescape("%3Cscript src='/a.js'%3E%3C/script%3E"))`, `document.write('<link rel="stylesheet" href="/a.css">')`])(
    'says that a file holds the page: %s',
    async (code) => {
      expect((await run(code)).message).toContain('delays the first paint');
    }
  );

  it.each([
    `document.write('<div>' + adCode + '</div>')`, 'document.write(`<p>${code}</p>`)', `document.write("(" + formatDate('2026-01-02') + ")")`, 'document.write(unescape("%41%42"))', `document.write('\\x41\\x42')`, `document.write('<b>a</b>'`,
    `document.write('<script>start()<\\/script>')`, `var tag = 'plain'; document.write(tag)`,
  ])('does not call it cheap where the content is not known: %s', async (code) => {
    const { message } = await run(code);
    expect(message).toContain('for long where that is a script');
    expect(message).not.toContain('costs little');
  });

  it.each([`var tag = '<script src="/a.js"><\\/script>'; document.write(tag)`, `var s = '<scr' + 'ipt src="' + host + '/a.js">'; document.write('<div>' + s + '</div>')`])('knows a script the same code put in a variable: %s', async (code) => {
    expect((await run(code)).message).toContain('delays the first paint');
  });

  it('does not guess what a variable holds, and speaks of the call that costs most', async () => {
    expect((await run('document.write(code)')).message).toContain('for long where that is a script');
    expect((await run('document.write(new Date().getFullYear()); document.write(\'<script src="/a.js"><\\/script>\')')).message).toContain('delays the first paint');
  });
});

describe('links-redirect-chains', () => {
  const HOME = 'https://shop.test/';
  async function advice(links: Record<string, string>): Promise<string> {
    const formStatus = new Map<string, UrlObservation>(Object.entries(links).flatMap(([from, to]) => [[HOME + from, { status: 301, location: to }], [to, { status: 200 }]] as const));
    const site = { formStatus, normalize: (url: string) => url } as unknown as SiteContext;
    const context = createTestContext('', { url: HOME, site, links: Object.keys(links).map((path) => ({ href: HOME + path, text: path, isInternal: true, isNoFollow: false })) });
    const result = await redirectChainsRule.run(context);
    expect(result.status).toBe('warn');
    return result.details?.recommendation as string;
  }

  it('does not tell a short address for an invitation to be replaced by where it leads', async () => {
    const text = await advice({ chat: 'https://team.chat.example/join/zt-1' });
    expect(text).toContain(`${HOME}chat`);
    expect(text).not.toContain('Update links');
  });

  it('keeps the advice for the pages of the site beside it', async () => {
    const text = await advice({ chat: 'https://team.chat.example/join/zt-1', old: `${HOME}new` });
    expect(text).toMatch(/^Update links to point directly/);
    expect(text).toContain(`${HOME}chat`);
    expect(await advice({ shop: 'https://other.example/' })).toMatch(/^Find the page the link means/);
    expect(await advice({ old: `${HOME}new` })).toBe('Update links to point directly to final destination URLs');
  });
});

describe('content-duplicate-exact', () => {
  const html = `<title>Same</title><main><h1>Same</h1><p>${Array.from({ length: 120 }, (_, i) => `same${i}`).join(' ')}</p></main>`;

  it('names the page a copy ends at, and the address that leads there', async () => {
    const { site, contexts } = await createTestSite([{ url: 'https://example.com/a', html }, { url: 'https://example.com/b', html }]);
    site.formStatus = new Map([['https://example.com/b', { status: 301, location: 'https://example.com/b/' }]]);
    const { status, message, details } = await duplicateExactRule.run(contexts.get('https://example.com/a')!);
    expect(status).toBe('fail');
    expect(message).toContain('(matches https://example.com/b/, where https://example.com/b redirects)');
    expect(details).toMatchObject({ duplicateUrls: ['https://example.com/b'], redirectedCopies: [{ url: 'https://example.com/b', endsAt: 'https://example.com/b/' }] });
  });

  it('keeps the address of a copy in a loop', async () => {
    const { site, contexts } = await createTestSite([{ url: 'https://example.com/a', html }, { url: 'https://example.com/b', html }]);
    site.formStatus = new Map([['https://example.com/b', { status: 301, location: 'https://example.com/c' }], ['https://example.com/c', { status: 301, location: 'https://example.com/d' }], ['https://example.com/d', { status: 301, location: 'https://example.com/c' }]]);
    expect((await duplicateExactRule.run(contexts.get('https://example.com/a')!)).message).toContain('(matches https://example.com/b)');
  });

  it('says nothing of redirects where there are none', async () => {
    const { contexts } = await createTestSite([{ url: 'https://example.com/a', html }, { url: 'https://example.com/b', html }]);
    const { message, details } = await duplicateExactRule.run(contexts.get('https://example.com/a')!);
    expect(message).toContain('(matches https://example.com/b)');
    expect(details).not.toHaveProperty('redirectedCopies');
  });
});

describe('the limits of a count', () => {
  it('links-external-count does not call a list of sources a fault', async () => {
    const links = Array.from({ length: 101 }, (_, i) => ({ href: `https://site-${i}.test/`, text: 'x', isInternal: false, isNoFollow: false }));
    const { status, message, details } = await externalCountRule.run(createTestContext('', { links }));
    expect(status).toBe('warn');
    expect(message).toContain('101 external links, more than 100. That is fine for a list of sources');
    expect(details?.recommendation).toContain('Keep the links a reader has a use for');
  });

  it('perf-dom-size does not call a small page with one long list large', async () => {
    const list = (n: number) => domSizeRule.run(createTestContext(`<body><ul>${'<li>x</li>'.repeat(n)}</ul></body>`));
    const small = await list(85);
    expect(small.status).toBe('warn');
    expect(small.message).toMatch(/^DOM is small as a whole, .*Max children: 85/);
    expect((await list(900)).message).toMatch(/^DOM size could be optimized/);
    expect((await list(1600)).message).toMatch(/^DOM size is too large/);
    const deep = await domSizeRule.run(createTestContext(`<body>${'<div>'.repeat(60)}</body>`));
    expect(deep).toMatchObject({ status: 'fail', message: expect.stringMatching(/^DOM is nested deeper than recommended/) });
  });
});
