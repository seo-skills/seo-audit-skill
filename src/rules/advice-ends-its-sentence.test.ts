/** No check leaves a hole in a sentence where a list it names is empty: "the page also lacks " */
import { afterEach, describe, expect, it, vi } from 'vitest';
import './loader.js';
import { adviceText } from '../reporters/own-advice.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { landmarkRegionsRule } from './a11y/landmark-regions.js';
import { getAllRules } from './registry.js';

/** An end that waits for a name, an empty pair of brackets or quotes, two separators in a row, or a value that is none */
const HOLE = new RegExp(
  [
    String.raw`(?:[:;,(]|\s(?:lacks?|from|by|of|and|or|the|an))\s*[.!]?$`,
    String.raw`(?<!\w)\(\s*\)|""|“”|<>|\s$`,
    String.raw`[,;:]\s*[,;:)]|\(\s*[,;:]|\s[,;.](?:\s|$)|\S {2,}\S`,
    String.raw`\b(?:undefined|NaN|null|\[object Object\])(?!\w)`,
  ].join('|'),
  'i'
);

/** Every way to have or not have the parts of a page, each with the menu once or twice */
const PARTS = ['main', 'nav', 'header', 'footer', 'article'];
const words = (n: number, seed: number) => Array.from({ length: n }, (_, i) => ['stone', 'river', 'garden', 'window', 'letter', 'market'][(i * 7 + seed) % 6]).join(' ');
const pages = Array.from({ length: 2 ** PARTS.length }, (_, mask) => {
  const has = (part: string) => (mask & (1 << PARTS.indexOf(part))) !== 0;
  const part = (name: string, inner: string) => (has(name) ? `<${name}>${inner}</${name}>` : `<div>${inner}</div>`);
  const menu = `<a href="/p${(mask + 1) % 32}">Next</a><a href="/p${(mask + 7) % 32}">Other</a>`;
  const head = [
    '',
    '<title>Lamps</title><meta name="description" content="">',
    `<title>Lamps and shades ${mask}</title><meta name="robots" content="noindex, nofollow"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product"}</script>`,
    `<title>Lamps</title><link rel="canonical" href="/p${mask}"><meta property="og:title" content=""><script type="application/ld+json">{"@type":"Article","author":{}}</script><link rel="alternate" hreflang="" href="">`,
  ][mask % 4];
  return {
    url: `https://shop.test/p${mask}`,
    html: `${mask % 3 === 0 ? '' : '<!doctype html>'}<html${mask % 2 ? ' lang="en"' : ''}><head>${head}</head><body>${part('header', 'Shop')}${part('nav', menu)}${part('nav', menu)}
      ${part('main', part('article', `${mask % 5 ? `<h1>Lamps ${mask}</h1>` : ''}<p>${words(20 * (mask % 9), mask)}</p><img src="/a.png"><a href="">x</a><form><input></form>`))}${part('footer', 'f')}</body></html>`,
  };
});

afterEach(() => void vi.unstubAllGlobals());

describe('the sentences of every check', () => {
  it('have no hole in them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    const { contexts } = await createTestSite(pages);
    const holes = new Set<string>();
    const spoke = new Set<string>();
    for (const context of contexts.values()) {
      for (const rule of getAllRules()) {
        // A check that needs what this small context has not got says nothing here
        const result = await Promise.resolve().then(() => rule.run(context)).catch(() => null);
        if (result === null) continue;
        for (const text of [result.message, adviceText(result.details)]) {
          if (!text) continue;
          spoke.add(rule.id);
          if (HOLE.test(text)) holes.add(`${rule.id}: ${text}`);
        }
      }
    }
    expect([...holes]).toEqual([]);
    expect(spoke.size).toBeGreaterThan(300);
  });

  it('FIXED ask for the labels where <main> is all that is missing beside two menus without labels', async () => {
    const html = '<header>Shop</header><nav>a</nav><nav>b</nav><div>Text</div><footer>f</footer>';
    const { details } = await landmarkRegionsRule.run(createTestContext(html));
    expect(adviceText(details)).toBe('Add <main> landmark to wrap primary content, and give each <nav> its own aria-label');
  });

  it.each(['the page also lacks ', 'Missing: .', 'Add  around the part', 'Fonts ()', 'found: , b', 'It is "" here', 'undefined words'])('a hole is seen in "%s"', (text) => {
    expect(text).toMatch(HOLE);
  });
});
