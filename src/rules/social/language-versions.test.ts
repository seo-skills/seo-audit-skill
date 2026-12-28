import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { duplicateOgRule } from './duplicate-og.js';

const ROOT = 'https://www.unicef.org';
// As served: /fr and /es name themselves under another of their URLs
const ALTERNATES = [['en', '/'], ['fr', '/fr/page-d-accueil'], ['es', '/es/pagina-de-inicio']]
  .map(([code, path]) => `<link rel="alternate" hreflang="${code}" href="${ROOT}${path}">`)
  .join('');
const home = (path: string, lang: string, alternates = ALTERNATES) => ({
  url: `${ROOT}${path}`,
  html: `<html lang="${lang}"><head><meta property="og:title" content="UNICEF">${alternates}</head><body><h1>${path}</h1></body></html>`,
});

describe('social-duplicate-og and language versions', () => {
  it('lets the versions of one page share a title (unicef.org)', async () => {
    const { contexts } = await createTestSite([home('/', 'en'), home('/fr', 'fr'), home('/es', 'es')]);
    for (const context of contexts.values()) expect((await duplicateOgRule.run(context)).status).toBe('pass');
  });

  it('still reports a page of the same language, and one of another that is no version of it', async () => {
    const { contexts } = await createTestSite([home('/', 'en'), home('/fr', 'fr'), home('/youth', 'en'), home('/de', 'de', '')]);
    const result = await duplicateOgRule.run(contexts.get(`${ROOT}/`)!);
    expect(result.status).toBe('warn');
    expect(result.details?.sameTitleUrls).toEqual([`${ROOT}/de`, `${ROOT}/youth`]);
  });
});
