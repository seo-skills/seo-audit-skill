import { describe, it, expect } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { addressText, fullAddressText, lowerCaseAddress, uppercaseLetters } from './url-text.js';
import { uppercaseRule } from './url/uppercase.js';
import { underscoresRule } from './url/underscores.js';
import { spacesRule } from './url/spaces.js';
import { lengthRule } from './url/length.js';
import { nonAsciiRule } from './url/non-ascii.js';
import { stopWordsRule } from './url/stop-words.js';
import { slugKeywordsRule } from './url/slug-keywords.js';
import { repetitivePathRule } from './url/repetitive-path.js';
import { urlStructureRule } from './technical/url-structure.js';
import { caseNormalizationRule } from './redirect/case-normalization.js';
import { formOnlyChanges } from './links/avoidable-redirect.js';
import type { AuditRule, RuleResult } from '../types.js';

async function judge(rule: AuditRule, path: string, html = '<p></p>'): Promise<RuleResult> {
  const context = createTestContext(html);
  context.url = new URL(path, 'https://example.com').href;
  return rule.run(context);
}

describe('addressText', () => {
  it.each([
    ['/t%C3%BCrk%C3%A7e', '/türkçe'],
    ['/t%c3%bcrk%C3%A7e', '/türkçe'],
    ['/türk%C3%A7e', '/türkçe'],
    ['/u%CC%88run', '/ürun'],
    ['/%F0%9F%8D%8B', '/🍋'],
    // Decoding these would give another address, or hide what is there
    ['/a%2fb', '/a%2Fb'],
    ['/a%20b+c', '/a%20b+c'],
    ['/100%25', '/100%25'],
    ['/%2541', '/%2541'],
    ['/a%C2%A0b', '/a%C2%A0b'],
    ['/a%E2%80%AEb', '/a%E2%80%AEb'],
    // Broken escapes and bytes of another encoding never throw
    ['/100%', '/100%'],
    ['/%zz%C3', '/%zz%C3'],
    ['/caf%E9-%C3%BC', '/caf%E9-ü'],
  ])('reads %s as %s', (written, read) => {
    expect(addressText(written)).toBe(read);
  });

  it('shows a punycode host in its own script', () => {
    expect(fullAddressText('https://xn--mnchen-3ya.de/')).toBe('https://münchen.de/');
    expect(fullAddressText('not a url')).toBe('not a url');
  });

  it('knows an uppercase letter of any script, and none in an escape', () => {
    expect(uppercaseLetters('/%C3/a%2Fb/türkçe')).toEqual([]);
    expect(uppercaseLetters('/Ürün/İzmir/Обувь')).toEqual(['Ü', 'İ', 'О']);
    expect(lowerCaseAddress('/İzmir/A%2Fb/100%')).toBe('/izmir/a%2Fb/100%');
  });
});

describe('url-uppercase', () => {
  it.each(['/t%C3%BCrk%C3%A7e', '/%C3%BCr%C3%BCn', '/%C4%B1%C5%9F%C4%B1k', '/a%2Fb', '/a%20b', '/caf%E9'])('passes %s', async (path) => {
    expect((await judge(uppercaseRule, path)).status).toBe('pass');
  });

  it.each([
    ['/T%C3%BCrk%C3%A7e', ['T'], '/türkçe'],
    ['/%C3%9Cr%C3%BCn', ['Ü'], '/ürün'],
    ['/%C4%B0zmir', ['İ'], '/izmir'],
    ['/About-Us', ['A', 'U'], '/about-us'],
    ['/%41bout', ['A'], '/about'],
  ])('warns for %s', async (path, letters, lower) => {
    const result = await judge(uppercaseRule, path);
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ uppercaseCharacters: letters, uppercaseCount: letters.length, fix: `Change URL to lowercase: ${lower}` });
  });
});

describe('technical-url-structure', () => {
  it('passes a lowercase address in any script; url-non-ascii reports its letters', async () => {
    expect((await judge(urlStructureRule, '/t%C3%BCrk%C3%A7e')).status).toBe('pass');
    expect((await judge(nonAsciiRule, '/t%C3%BCrk%C3%A7e')).status).toBe('warn');
  });

  it('leaves an uppercase letter to url-uppercase, and says nothing of a % that is not in it', async () => {
    expect(await judge(urlStructureRule, '/T%C3%BCrk%C3%A7e')).toMatchObject({ status: 'pass', message: 'URL follows SEO best practices' });
    expect((await judge(uppercaseRule, '/T%C3%BCrk%C3%A7e')).status).toBe('warn');
  });

  it.each([
    ['/a%20b', 'space'],
    ['/100%25', '%'],
    ['/a%2Fb', '%2F'],
    ['/a%28b', '('],
    ['/a+b', '+'],
    ['/caf%E9', '%E9'],
    ['/100%', '%'],
  ])('names the special character of %s', async (path, name) => {
    const result = await judge(urlStructureRule, path);
    expect(result.status).toBe('warn');
    expect(result.message).toContain(`special characters: ${name}`);
  });

  it('measures the path as it reads', async () => {
    expect((await judge(urlStructureRule, `/${'ü'.repeat(60)}`)).status).toBe('pass');
    expect((await judge(urlStructureRule, `/${'ü'.repeat(101)}`)).message).toContain('102 characters');
  });
});

describe('the other rules that read the address', () => {
  it('url-length counts characters, and still fails a long address', async () => {
    const short = await judge(lengthRule, `/${'б'.repeat(40)}`);
    expect(short.status).toBe('pass');
    expect(short.details).toMatchObject({ length: 60, encodedLength: 260 });
    expect((await judge(lengthRule, `/${'б'.repeat(200)}`)).status).toBe('fail');
    expect((await judge(lengthRule, `/${'a'.repeat(200)}`)).details).not.toHaveProperty('encodedLength');
  });

  it('url-stop-words finds no "a" in %C3%AA', async () => {
    const result = await judge(stopWordsRule, '/for%C3%AAt/f%C3%AAte');
    expect(result.details).toMatchObject({ words: ['forêt', 'fête'], stopWordsFound: [] });
    expect((await judge(stopWordsRule, '/this-is-the-best-of-all')).status).toBe('warn');
  });

  it('url-slug-keywords reads words of any script, and still knows an id', async () => {
    expect((await judge(slugKeywordsRule, '/обувь')).status).toBe('pass');
    expect((await judge(slugKeywordsRule, '/東京')).status).toBe('pass');
    expect((await judge(slugKeywordsRule, '/t%C3%BCrk%C3%A7e')).message).toContain('türkçe');
    expect((await judge(slugKeywordsRule, '/ürün-12345')).status).toBe('fail');
    expect((await judge(slugKeywordsRule, '/product-12345')).status).toBe('fail');
    expect((await judge(slugKeywordsRule, '/ü')).status).toBe('warn');
  });

  it('url-spaces sees a space beside bytes that are not UTF-8, and quotes the address', async () => {
    expect((await judge(spacesRule, '/a%20b%FC')).status).toBe('fail');
    expect((await judge(spacesRule, '/t%C3%BCrk%20kahvesi')).details?.fix).toBe('Replace spaces with hyphens: /türk-kahvesi');
    expect((await judge(spacesRule, '/t%C3%BCrk')).status).toBe('pass');
  });

  it('url-underscores, url-repetitive-path and url-non-ascii quote the address', async () => {
    expect((await judge(underscoresRule, '/%C3%BCr%C3%BCn_ad%C4%B1')).details?.fix).toBe('Replace underscores with hyphens: /ürün-adı');
    expect((await judge(repetitivePathRule, '/Ürün/ürün')).message).toContain('/ürün/ürün/');
    expect((await judge(nonAsciiRule, '/🍋')).message).toBe('URL path contains 1 non-ASCII character: 🍋');
  });

  it('links-avoidable-redirect knows a redirect that only changes the case of a letter outside ASCII', () => {
    const at = (path: string) => `https://example.com${path}`;
    expect(formOnlyChanges(at('/%C3%9Cr%C3%BCn'), at('/%C3%BCr%C3%BCn'))).toEqual(['letter case']);
    expect(formOnlyChanges(at('/a%2fb'), at('/a%2Fb'))).toEqual(['letter case']);
    expect(formOnlyChanges(at('/About'), at('/about/'))).toEqual(['letter case', 'trailing slash']);
    expect(formOnlyChanges(at('/%C3%BCr%C3%BCn'), at('/urun'))).toBeNull();
  });

  it('redirect-case-normalization compares letters, not the hex digits of their encoding', async () => {
    const canonical = (href: string) => `<link rel="canonical" href="https://example.com${href}">`;
    expect((await judge(caseNormalizationRule, '/t%C3%BCrk', canonical('/t%c3%bcrk'))).status).toBe('pass');
    expect((await judge(caseNormalizationRule, '/Ürün', canonical('/ürün'))).status).toBe('warn');
    expect((await judge(caseNormalizationRule, '/About', canonical('/about'))).status).toBe('warn');
  });
});
