/**
 * One problem is one finding, whatever each page's message names.
 *
 * A message that ended with the page's own ids, addresses or selectors made
 * every page an entry of its own: 236 of one report's 852 entries were a single
 * cache setting.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { findingKey, normalizeMessage } from './findings.js';

const RULES = path.resolve(import.meta.dirname, '../rules');
const source = readdirSync(RULES, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
  .map((file) => readFileSync(path.join(RULES, file), 'utf8'))
  .join('\n');

/** Rule, two pages with the same problem, and words of the message the rule's source must still have */
const SAME: Array<[ruleId: string, one: string, other: string, written: string]> = [
  ['a11y-duplicate-id', '2 duplicated IDs are targeted by ARIA or label references: term-a1, term-b2', '1 duplicated ID is targeted by ARIA or label references: menu', 'targeted by ARIA or label references: '],
  ['a11y-color-contrast', 'axe found colour contrast problems: color-contrast (serious, 3 elements); colours: #737373 on #0a0a0a (4.17:1, needs 4.5:1)', 'axe found colour contrast problems: color-contrast (serious, 1 element); colours: #cc4444 on #ffffff (3:1, needs 4.5:1) and 2 more pairs', '; colours: '],
  ['a11y-duplicate-id', '1 duplicated ID is read as a description, with the same text in every copy, so what is read is right: a', '2 duplicated IDs are read as a description, with the same text in every copy, so what is read is right: b, c', 'so what is read is right: '],
  ['perf-lazy-above-fold', 'The LCP element (h1) loads without lazy loading; the 1 lazy image on the first screen is drawn at 100px or less, too small to matter', 'The LCP element (main>p) loads without lazy loading; the 2 lazy images on the first screen are drawn at 100px or less, too small to matter', ') loads without lazy loading; the '],
  ['a11y-duplicate-id', '1 duplicated ID found: a', '3 duplicated IDs found: b, c, d', 'found: ${documentLevel'],
  ['a11y-form-multiple-labels', '1 form control has multiple labels: #email (2)', '2 form controls have multiple labels: #a (2), #b (3)', 'multiple labels: '],
  ['a11y-identical-links-purpose', '1 link text points to different destinations: "GitHub" (2 targets)', '2 link texts point to different destinations: "Docs" (3 targets), "More" (2 targets)', 'to different destinations: '],
  ['a11y-touch-targets', "2 tap targets at a phone's width are smaller than 24x24px with another target too close, such as nav>a (20x22px)", "1 tap target at a phone's width is smaller than 24x24px with another target too close, such as li:nth-child(2)>a (18.5x9px)", ', such as ${first.element}'],
  ['a11y-axe-names', 'axe found name and label problems: label (2 elements, first li:nth-child(3))', 'axe found name and label problems: label (1 element, first #q)', ''],
  ['content-keyword-stuffing', 'Very high keyword density: "shoe" appears 40 times, 9% of the 400 words that carry meaning', 'Very high keyword density: "hat" appears 20 times, 8.5% of the 250 words that carry meaning', 'keyword density: "'],
  ['content-placeholder-text', 'Visible text contains template syntax: {{name}}. Unless the page shows it as an example, a template was not rendered', 'Visible text contains template syntax: {{a}}; {{b}}. Unless the page shows it as an example, a template was not rendered', 'template syntax: ${templates'],
  ['content-unrendered-markup', 'Visible text contains Markdown: **Fast**. Unless the page shows it as an example, it was printed and not rendered', 'Visible text contains Markdown: **Small:**. Unless the page shows it as an example, it was printed and not rendered', 'Visible text contains Markdown: '],
  ['content-unrendered-markup', 'Visible text contains unrendered Markdown: **Fast**', 'Visible text contains unrendered Markdown: **Small:**', ''],
  ['eeat-author-expertise', 'The page names Ada Bell as its author and does not say what makes them an expert, or link a page that does', 'The page names Jane van Doe as its author and does not say what makes them an expert, or link a page that does', 'The page names ${person} as its author and does not'],
  ['eeat-contact-page', 'No link on this page has a name this check knows for a contact page; the closest is "Reach (us)" (/a_(b)). The one way found to reach you here is phone', 'No link on this page has a name this check knows for a contact page. The one way found to reach you here is phone', '; the closest is "${nearest.text}" (${nearest.href})'],
  ['eeat-about-page', 'No link on this page has a name this check knows for an about page; the closest is "Our "other" story" (/story)', 'No link on this page has a name this check knows for an about page; the closest is "Team" (/team)', ''],
  ['eeat-privacy-policy', "This page does not link the site's privacy policy, which other pages link: https://example.com/a", "This page does not link the site's privacy policy, which other pages link: https://example.com/b", ', which other pages link: ${elsewhere}'],
  ['eeat-terms-of-service', 'No link on this page has a name this check knows for a terms of service page; the closest is "Legal" (/legal); the page shows cart and product price, so visitors may look for them', 'No link on this page has a name this check knows for a terms of service page; the page shows registration and sign-in, so visitors may look for them', '; the page shows ${evidence'],
  ['core-canonical-to-homepage', 'Non-homepage page canonicalizes to homepage: canonical is "https://example.com/" but page path is "/a"', 'Non-homepage page canonicalizes to homepage: canonical is "https://example.com/" but page path is "/b"', 'but page path is "'],
  ['core-title-length', 'Title has 1 word ("Pricing"): a one- or two-word title rarely says what this page is about', 'Title has 2 words ("Our (big) team"): a one- or two-word title rarely says what this page is about', '): a one- or two-word title'],
  ['crawl-hreflang-reciprocity', '1 hreflang target does not annotate this page in return; for en the set names https://example.com/, not the address of this page', '2 hreflang targets do not annotate this page in return; for pt-BR the set names https://example.com/pt, not the address of this page', '; for ${ownCode} the set names '],
  ['crawl-hreflang-reciprocity', '1 hreflang target does not annotate this page in return; https://example.com/en is also the en version of 1 other page in this language, so it is not the translation of this one', '2 hreflang targets do not annotate this page in return; https://example.com/de/news is also the de version of 9 other pages in this language, so it is not the translation of this one', ' is also the ${shared.code} version of '],
  ['crawl-canonical-form-drift', 'The canonical of this page names a.example.com, which 2 of 3 canonicals do not', 'The canonical of this page names b.example.com, which 2 of 3 canonicals do not', 'the canonical of this page names ${hostOf(own)}, which '],
  ['cwv-cls', 'CLS is 0.15 (needs improvement, should be under 0.1); the largest shift moved main>div', 'CLS is 0.2 (needs improvement, should be under 0.1); the largest shift moved #top', '; the largest shift moved '],
  ['cwv-lcp', 'LCP is 4.10s (poor, should be under 2.5s); LCP element: main>p', 'LCP is 5.00s (poor, should be under 2.5s); LCP element: #hero', '; LCP element: '],
  ['js-console-errors', "1 console error while rendering: Loading the script 'https://example.com/a.js' violates the following Content Security Policy directi...", "3 console errors while rendering: Loading the script 'https://example.com/b/c/d/e.js' violates the follo...", 'while rendering: ${consoleErrors[0]}'],
  ['mobile-font-size', '7% of the text is under 12px at a phone\'s width, such as "New" at 10px in div>b', '12% of the text is under 12px at a phone\'s width, such as "Beta" at 9px in nav>i', ', such as "${first.text}"'],
  ['mobile-horizontal-scroll', 'The page is 500px wide on a 390px phone screen and scrolls sideways; it reaches past the edge at div.a', 'The page is 420px wide on a 390px phone screen and scrolls sideways; it reaches past the edge at table', '; it reaches past the edge at '],
  ['perf-asset-cache-policy', '2 of 9 static assets can be reused from cache for less than 30 days: https://example.com/a.js (max-age=60s), https://cdn.example.com/b.js?x=(1)&y=2 (no cache lifetime), and 4 more', '1 of 3 static assets can be reused from cache for less than 30 days: https://example.com/c.css (max-age=3600s); 2 sent with no-cache, no-store, must-revalidate or private not judged', ' days: ${listed'],
  ['perf-asset-compression', '1 text asset served without compression: https://example.com/a.json (900 bytes)', '2 text assets served without compression: https://example.com/b.json (1 bytes), https://example.com/c.json (2 bytes)', 'without compression: '],
  ['perf-dom-size', 'DOM size could be optimized: 1,336 DOM nodes (recommended: <800); Max children: 177 in div.prose (recommended: <60)', 'DOM size could be optimized: 900 DOM nodes (recommended: <800); Max children: 61 in ul (recommended: <60)', 'Max children: ${widest.children} in '],
  ['perf-image-encoding', '1 image transferred over 100KB: https://example.com/a.png (300KB)', '9 images transferred over 100KB: https://example.com/b.png (200KB), https://example.com/c.png (101KB), and 7 more', 'transferred over 100KB: '],
  ['perf-lazy-above-fold', '1 of the first 3 images has loading="lazy" and is drawn on the first screen (the LCP element, main>p, does not)', '2 of the first 3 images have loading="lazy" and are drawn on the first screen (the LCP element, h1, does not)', '(the LCP element, ${lcpLabel}, does not)'],
  ['perf-lazy-above-fold', 'The image /a.webp is the first large image after the H1 and has loading="lazy", so the browser waits for layout before fetching it', 'The image //cdn.example.com/b.webp is the first large image after the H1 and has loading="lazy", so the browser waits for layout before fetching it', '`The image ${hero.src} ${hero.where} and has'],
  ['perf-lcp-hints', 'The LCP image https://example.com/a.webp (<img> main>img) has no fetchpriority="high"', 'The LCP image https://example.com/b.webp (<img> li:nth-child(2)>img) has no fetchpriority="high"', 'The LCP image ${resourceUrl} (${label}) has no'],
  ['perf-lcp-subparts', 'LCP is 4.00s and its largest part is time to first byte, 3.00s (LCP element: main>p)', 'LCP is 5.00s and its largest part is time to first byte, 2.00s (LCP element: h1)', ' (LCP element: '],
  ['security-cookie-flags', '1 cookie on an HTTPS page missing the Secure attribute: lang', '2 cookies on an HTTPS page missing the Secure attribute: cart, currency', 'missing the Secure attribute: '],
  ['social-og-image', 'Open Graph image URL is not a valid absolute URL: "/a.jpg"', 'Open Graph image URL is not a valid absolute URL: "/b.jpg"', 'Open Graph image URL is not a valid absolute URL: "'],
  ['social-og-url', 'Open Graph URL is not a valid absolute URL: "/a"', 'Open Graph URL is not a valid absolute URL: "/b"', 'Open Graph URL is not a valid absolute URL: "'],
  ['technical-trailing-slash', '1 path linked both with and without a trailing slash: /blog', '2 paths linked both with and without a trailing slash: /a, /b', 'without a trailing slash: '],
  ['url-internal-search', 'URL may be an internal search page (param: search=shoes)', 'URL may be an internal search page (param: search=hats)', '(param: ${param}=${value})'],
  ['url-non-ascii', 'URL path contains 1 non-ASCII character: ı', 'URL path contains 3 non-ASCII characters: ü, ş', "'non-ASCII character')}: "],
  ['url-stop-words', 'URL contains 3 stop words (how, to, a): 50% of the words in its path', 'URL contains 4 stop words (is, it, the, of): 60% of the words in its path', ' stop words ('],
  ['url-uppercase', 'URL path contains 1 uppercase character: L', 'URL path contains 2 uppercase characters: R, T', "'uppercase character')}: "],
  // Addresses alone, which no rule needs an entry for
  ['links-external-redirect', '1 external link redirects; first, https://example.com/a goes to https://example.com/a/', '4 external links redirect; first, https://example.org/ goes to https://example.org/home', ''],
  ['schema-main-entity-page', 'mainEntityOfPage names another address than this page: https://example.com/a', 'mainEntityOfPage names another address than this page: https://example.com/b_(c)', ''],
  ['js-failed-requests', '1 data request failed while rendering: fetch HTTP 503: https://example.com/collect?ua=Not)A%3BBrand&dl=1', '2 data requests failed while rendering: fetch HTTP 503: https://example.com/api', ''],
  // What was not looked at says how far a check got, not what is wrong
  ['images-size', '1 image file is over 200 KB; the largest is 526 KB (https://example.com/a.png)', '2 image files are over 200 KB; the largest is 300 KB (https://example.com/b.png); 4 more were not checked (request budget)', 'the largest is '],
  ['images-broken', 'Found 1 broken image of 3 checked', 'Found 2 broken images of 9 checked; for 2 the narrower files small screens load were not asked for', ' the narrower files small screens load were not asked for'],
  ['links-external-valid', 'Found 1 broken external link out of 3 checked', 'Found 1 broken external link out of 3 checked (2 could not be verified, 1 not checked)', ' could not be verified'],
];

/** Two problems of one rule */
const APART: Array<[ruleId: string, one: string, other: string]> = [
  ['core-h1-present', 'Missing H1', 'Missing H2'],
  ['social-profiles', 'No social media profile links found', 'Only 2 social profiles found (LinkedIn, YouTube)'],
  ['a11y-duplicate-id', '1 duplicated ID is targeted by ARIA or label references: a', '1 duplicated ID found: a'],
  ['a11y-axe-names', 'axe found name and label problems: label (2 elements, first #a)', 'axe found name and label problems: select-name (2 elements, first #a)'],
  ['perf-asset-cache-policy', '1 of 3 static assets can be reused from cache for less than 30 days: https://example.com/a.js (max-age=60s)', '1 of 3 static assets can be reused from cache for less than 30 days: https://example.com/a.js (max-age=60s); 1 of them has a content hash in the name and is still checked with the server on every use: send max-age=31536000, immutable'],
  ['security-cookie-flags', '1 cookie on an HTTPS page missing the Secure attribute: a', '1 cookie has no SameSite attribute: a'],
  ['social-og-image-reachable', 'og:image https://example.com/a.jpg cannot be loaded (HTTP 404)', 'og:image https://example.com/a.jpg is 100×100; under 200×200 Facebook shows a small picture'],
  ['links-avoidable-redirect', '1 internal link redirects; first, http://example.com/a goes to https://example.com/a (https)', '1 internal link redirects; first, https://example.com/a goes to https://example.com/a/ (trailing slash)'],
  ['js-console-errors', "1 console error while rendering: Framing 'https://example.com/' violates the following Content...", "1 console error while rendering: Loading the script 'https://example.com/' violates the following Content..."],
  ['core-robots-meta', 'Restrictive indexing directives found: robots: "noindex"', 'Restrictive indexing directives found: robots: "noindex", robots: "nofollow"'],
  ['schema-article', 'Article: missing recommended fields: image', 'Article: missing recommended fields: datePublished'],
  ['url-internal-search', 'URL may be an internal search page (param: search=a)', 'URL may be an internal search page (param: q=a)'],
];

describe('the key a report groups findings by', () => {
  it.each(SAME)('%s: pages that name something else are one finding', (ruleId, one, other) => {
    expect(findingKey(ruleId, one)).toBe(findingKey(ruleId, other));
  });

  it.each(SAME.filter(([, , , written]) => written))('%s still writes the words its names are found by', (_ruleId, _one, _other, written) => {
    expect(source).toContain(written);
  });

  it.each(APART)('%s: two problems stay two findings', (ruleId, one, other) => {
    expect(findingKey(ruleId, one)).not.toBe(findingKey(ruleId, other));
  });

  it('takes a number with a thousands separator, and a width by height, for a number', () => {
    expect(normalizeMessage('1,336 nodes')).toBe(normalizeMessage('900 nodes'));
    expect(normalizeMessage('12x20px')).toBe(normalizeMessage('9x7px'));
  });
});
