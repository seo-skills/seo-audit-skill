import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuditContext, fetchPage } from '../crawler/fetcher.js';
import { mimeTypeRule } from '../rules/content/mime-type.js';
import { missingCharsetRule } from '../rules/htmlval/missing-charset.js';
import { titlePresentRule } from '../rules/core/title-present.js';
import { decodeHtml } from './decode.js';

const TITLE = 'Şeker ve Işık: İğne, ağaç, çöl';
const SPECIAL: Record<string, number> = { Ş: 0xde, ş: 0xfe, İ: 0xdd, ı: 0xfd, Ğ: 0xd0, ğ: 0xf0 };
/** windows-1254 and iso-8859-9 agree on every letter used here */
const turkish = (text: string) => Buffer.from([...text].map((char) => SPECIAL[char] ?? char.charCodeAt(0)));
const page = (head: string) => `<!doctype html><html lang="tr"><head>${head}<title>${TITLE}</title></head><body><h1>${TITLE}</h1></body></html>`;

const pages: Record<string, { type: string; body: Buffer }> = {
  '/meta-1254': { type: 'text/html', body: turkish(page('<meta charset="windows-1254">')) },
  '/header-8859-9': { type: 'text/html; charset="ISO-8859-9"', body: turkish(page('')) },
  '/http-equiv': { type: 'text/html', body: turkish(page('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=iso-8859-9">')) },
  '/header-wins': { type: 'text/html; charset=windows-1254', body: turkish(page('<meta charset="utf-8">')) },
  '/utf-16le': { type: 'text/html', body: Buffer.from(`\uFEFF${page('')}`, 'utf16le') },
  '/utf-16be': { type: 'text/html; charset=utf-8', body: Buffer.from(`\uFEFF${page('')}`, 'utf16le').swap16() },
  '/wrong-label': { type: 'text/html; charset=turkish-8', body: Buffer.from(page('')) },
  '/wrong-header-right-meta': { type: 'text/html; charset=none', body: turkish(page('<meta charset=windows-1254>')) },
  '/undeclared': { type: 'text/html', body: Buffer.from(page('')) },
  '/meta-in-comment': { type: 'text/html', body: Buffer.from(page('<!-- <meta charset="windows-1254"> --><meta charset="utf-8">')) },
  '/meta-says-utf-16': { type: 'text/html', body: Buffer.from(page('<meta charset="utf-16">')) },
};

let base = '';
const server = http.createServer((req, res) => {
  const { type, body } = pages[req.url!];
  res.writeHead(200, { 'content-type': type }).end(body);
});
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const contextOf = async (path: string) => createAuditContext(base + path, await fetchPage(base + path));

describe('the text of a page', () => {
  it.each([
    ['/meta-1254', 'windows-1254', 'meta'],
    ['/header-8859-9', 'windows-1254', 'header'],
    ['/http-equiv', 'windows-1254', 'meta'],
    ['/header-wins', 'windows-1254', 'header'],
    ['/utf-16le', 'utf-16le', 'bom'],
    ['/utf-16be', 'utf-16be', 'bom'],
    ['/wrong-label', 'utf-8', 'default'],
    ['/wrong-header-right-meta', 'windows-1254', 'meta'],
    ['/undeclared', 'utf-8', 'default'],
    ['/meta-in-comment', 'utf-8', 'meta'],
    ['/meta-says-utf-16', 'utf-8', 'meta'],
  ])('%s is read as %s, from its %s', async (path, name, source) => {
    const context = await contextOf(path);
    expect(context.encoding).toMatchObject({ name, source });
    expect(context.$('title').text()).toBe(TITLE);
    expect(context.$('h1').text()).toBe(TITLE);
    expect(context.html).not.toContain('\uFFFD');
    expect(await titlePresentRule.run(context)).toMatchObject({ status: 'pass' });
  });

  it.each([
    ['shift_jis', [0x93, 0xfa, 0x96, 0x7b], '日本'],
    ['euc-kr', [0xc7, 0xd1, 0xb1, 0xb9], '한국'],
    ['gbk', [0xd6, 0xd0, 0xb9, 0xfa], '中国'],
    ['latin1', [0x80], '€'],
  ])('reads %s', (charset, bytes, text) => {
    expect(decodeHtml(new Uint8Array(bytes), `text/html; charset=${charset}`).text).toBe(text);
  });
});

describe('what is said about the declaration', () => {
  it('names a charset no browser knows', async () => {
    const context = await contextOf('/wrong-label');
    expect(context.encoding).toEqual({ name: 'utf-8', source: 'default', unknown: 'turkish-8' });
    expect(await mimeTypeRule.run(context)).toMatchObject({ status: 'warn', message: expect.stringContaining('Unknown charset "turkish-8"') });
  });

  it('does not call a page with a byte order mark undeclared', async () => {
    expect(await missingCharsetRule.run(await contextOf('/utf-16le'))).toMatchObject({ status: 'warn', details: { method: 'bom' } });
    expect(await missingCharsetRule.run(await contextOf('/undeclared'))).toMatchObject({ status: 'fail' });
  });

  it('notes a <meta> the header overrules', async () => {
    pages['/overruled'] = { type: 'text/html; charset=utf-8', body: Buffer.from(page('<meta charset="windows-1254">')) };
    expect(await mimeTypeRule.run(await contextOf('/overruled'))).toMatchObject({ status: 'pass', details: { metaCharsetIgnored: 'windows-1254' } });
  });
});
