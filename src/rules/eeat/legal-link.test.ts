import { expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';
import { legalHubLink } from './legal-link.js';
import { lacksLegalTexts } from './legal-texts.js';

const hub = (text: string) => legalHubLink(createTestContext(`<footer><a href="/p/12">${text}</a></footer>`, { url: 'https://www.example.com/shoes' }), 'privacy')?.text;

it('knows the page for all legal texts, on one page with the contact too', () => {
  for (const text of ['Legal', 'Mentions légales', 'Mentions légales et contact', 'Aviso legal y contacto', 'Contact & legal notice']) expect(hub(text), text).toBe(text);
});

it('takes no department for one', () => {
  for (const text of ['Legal and tax', 'Legal & compliance', 'Illegal contact']) expect(hub(text), text).toBeUndefined();
});

/** What the two rules say of a shop's page whose footer links `/legal`, in a crawl where that page is `hubPage` */
async function verdicts(hubPage: string | undefined, { lang = 'en', footer = '<a href="/legal">Legal notice</a>', statusCode = 200 } = {}): Promise<Record<string, [string, string]>> {
  const url = 'https://www.example.com/shoes';
  const shop = `<html lang="en"><body><main><h1>Shoes</h1><p>Our shoes.</p><button class="add-to-cart">Add to cart</button><a href="/cart">Cart</a></main><footer>${footer}</footer></body></html>`;
  const pages = [{ url, html: shop }];
  const { contexts } = await createTestSite(hubPage === undefined ? pages : [...pages, { url: 'https://www.example.com/legal', html: `<html lang="${lang}"><body><h1>Legal notice</h1>${hubPage}</body></html>`, statusCode }]);
  const answer = async (id: string): Promise<[string, string]> => {
    const { status, message } = await getRuleById(id)!.run(contexts.get(url)!);
    return [status, message];
  };
  return { privacy: await answer('eeat-privacy-policy'), terms: await answer('eeat-terms-of-service') };
}
const PUBLISHER = `<p>Example Ltd, 1 High Street. Director: Jane Doe. Hosted by Shop Test. ${'Example is a registered trade mark of its owner. '.repeat(4)}</p>`;

it('says the text is missing once the crawl read that page and it is not there', async () => {
  expect(await verdicts(PUBLISHER)).toEqual({
    privacy: ['warn', `No link names a privacy policy, and the footer's "Legal notice" page has none`],
    terms: ['warn', `No link names terms of service, and the footer's "Legal notice" page has none`],
  });
});

it('tells the two texts apart', async () => {
  expect(await verdicts(`${PUBLISHER}<h2>Your personal data</h2>`)).toMatchObject({ privacy: ['not-measured', expect.anything()], terms: ['warn', expect.anything()] });
  expect(await verdicts(`${PUBLISHER}<a href="/files/terms-2026.pdf">Download</a>`)).toMatchObject({ privacy: ['warn', expect.anything()], terms: ['not-measured', expect.anything()] });
});

it('leaves it open where the page was not read, or cannot be', async () => {
  const open = { privacy: ['not-measured', expect.anything()], terms: ['not-measured', expect.anything()] };
  expect(await verdicts(undefined)).toMatchObject(open);
  expect(await verdicts(PUBLISHER, { statusCode: 503 })).toMatchObject(open);
  expect(await verdicts(''), 'a title alone').toMatchObject(open);
  expect(await verdicts(PUBLISHER, { lang: 'fi' }), 'a language without words here').toMatchObject(open);
  expect(await verdicts(`${PUBLISHER}<iframe src="https://policies.test/42"></iframe>`), 'a frame').toMatchObject(open);
  expect(await verdicts(PUBLISHER, { footer: '<a href="/legal">Legal notice</a><a href="/legal-2">Legal information</a>' }), 'a second such page').toMatchObject(open);
});

it('reads for the two texts only a page that calls itself legal', () => {
  const lacks = (title: string, url: string) => lacksLegalTexts(createTestContext(`<html lang="fr"><title>${title}</title><body>${PUBLISHER}</body></html>`, { url }), PUBLISHER);
  expect(lacks('Mentions légales', 'https://www.example.com/p/12')).toEqual(['privacy', 'terms']);
  expect(lacks('Société', 'https://www.example.com/mentions-l%C3%A9gales')).toEqual(['privacy', 'terms']);
  expect(lacks('Société', 'https://www.example.com/p/12')).toBeUndefined();
});
