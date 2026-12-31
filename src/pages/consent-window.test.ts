/** The consent window is none of the page's text, and the page's text is never taken for one */
import { describe, expect, it } from 'vitest';
import { countWords, extractMainContent } from '../rules/content/utils/text-extractor.js';
import { cookieDialogs } from '../rules/js/utils/page-parts.js';
import { cookieConsentRule } from '../rules/legal/cookie-consent.js';
import { createTestContext } from '../testing/test-context.js';
import { parseHtml } from './parse-html.js';

const TEXT = `<p>${'Every lamp is made by hand in our workshop near the harbour. '.repeat(12)}</p>`;
const ASKS = '<p>We use cookies to remember your choices.</p><button>Accept</button>';
const main = (body: string) => `<main><h1>Lamps</h1>${body}</main>`;

const read = (body: string) => {
  const $ = parseHtml(`<html lang="en"><body>${body}</body></html>`);
  return { words: countWords(extractMainContent($)), windows: cookieDialogs($).size };
};
const PLAIN = read(main(TEXT)).words;

describe('a consent window', () => {
  it.each(['id="cc-main"', 'id="cc--main"', 'id="cc-banner"', 'id="cmpbox"', 'id="cmpwrapper"', 'id="klaro"', 'id="coiOverlay"', 'class="cc-window cc-banner"', 'class="cookie-banner"', 'class="privacy-modal"', 'id="kvkkModal"'])(
    'is not of the page: %s',
    (name) => {
      expect(read(`${main(TEXT)}<div ${name}>${ASKS}</div>`)).toEqual({ words: PLAIN, windows: 1 });
    }
  );

  it.each(['cc-main', 'cc-banner', 'cmpbox', 'cmpwrapper', 'klaro', 'coioverlay', 'cc-windowsill'])('is none by a class that a site may use for its own parts: %s', async (name) => {
    const box = `<div class="${name}"><p>One more lamp for the garden.</p></div>`;
    expect(read(main(TEXT + box))).toEqual({ words: PLAIN + 6, windows: 0 });
    const consent = await cookieConsentRule.run(createTestContext(`<html><body>${main(TEXT + box.replace('One', 'Blue'))}</body></html>`));
    // The rule itself takes `cc-banner` for a sign of one, and always has
    if (name !== 'cc-banner' && name !== 'cc-windowsill') expect(consent.details).toMatchObject({ hasConsent: false });
  });

  it('is never what holds the page, whatever it is called', () => {
    const name = 'class="cookie-notice"';
    const cookies = TEXT.replace('lamp', 'cookie');
    for (const page of [
      `<main ${name}><h1>Lamps</h1>${cookies}</main>`,
      `<div ${name}>${main(cookies)}</div>`,
      `<div ${name}><h1>Lamps</h1>${cookies}</div>`,
      `<h1>Lamps</h1><article ${name}>${cookies}</article>`,
      `<h1>Lamps</h1><div ${name}><article>${cookies}</article></div>`,
      // Most of the text of the <main> it is in, cookies or not
      main(`<div ${name}>${cookies}</div>`),
      // Most of a page without a <main>, and not a word of consent
      `<h1>Lamps</h1><div ${name}>${TEXT}</div>`,
    ]) {
      expect(read(page), page.slice(0, 80)).toEqual({ words: PLAIN, windows: 0 });
    }
  });

  it('is still one where it says more than a short page does', () => {
    const long = `<div class="cookie-notice">${ASKS.repeat(40)}</div>`;
    expect(read(`<h1>Lamps</h1>${long}`)).toEqual({ words: 1, windows: 1 });
    expect(read(`${main('<p>Two lamps.</p>')}${long}`)).toEqual({ words: 3, windows: 1 });
    // Beside a <main> its name is enough
    expect(read(`${main('<p>Two lamps.</p>')}<div class="cookie-notice">${TEXT}</div>`)).toEqual({ words: 3, windows: 1 });
    // Beside the text of its <main>
    expect(read(main(`${TEXT}<div class="cookie-notice">${ASKS}</div>`))).toEqual({ words: PLAIN, windows: 1 });
  });
});
