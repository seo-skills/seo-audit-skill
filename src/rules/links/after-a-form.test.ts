import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { followsAForm } from './linked-by-design.js';
import { orphanPagesRule } from './orphan-pages.js';

const O = 'https://example.com';
async function orphan(path: string, title: string, h1 = title) {
  const { contexts } = await createTestSite([
    { url: `${O}/`, html: '<h1>Home</h1><a href="/a">A</a>' },
    { url: `${O}/a`, html: '<h1>A</h1>' },
    { url: O + path, html: `<title>${title}</title><h1>${h1}</h1><p>Text</p>` },
  ]);
  return contexts.get(O + path)!;
}

describe('links-orphan-pages, on the page after a form', () => {
  it.each([
    ['/survey/thanks/tool/', 'Survey sent', 'Thank you for your answers'],
    ['/thank-you-download/', 'Thank you for downloading our report!', ''],
    ['/iletisim/tesekkurler', 'Mesajınız gönderildi', 'Teşekkürler'],
    ['/survey/thanks/', 'アンケートが送信されました', 'ありがとうございました'],
    ['/kontakt/danke', 'Ihre Nachricht wurde gesendet', 'Danke'],
  ])('%s is still found, with the advice to take it out of the sitemap', async (path, title, h1) => {
    const result = await orphanPagesRule.run(await orphan(path, title, h1));
    expect(result.status).toBe('fail');
    expect(result.details?.recommendation).toContain('out of the sitemap');
    expect(result.details?.recommendation).not.toContain('Link to this page');
  });

  it.each([
    ['/thank-you-for-being-a-friend/', 'Thank You For Being a Friend'],
    ['/news/company-successfully-closes-deal', 'Company successfully closes deal'],
    ['/case/thankyou/', 'Customer story: Thank You Inc.'],
    ['/contact-sent', 'Your message was sent'],
  ])('%s is a page to link to', async (path, title) => {
    const context = await orphan(path, title);
    expect(followsAForm(context)).toBe(false);
    expect((await orphanPagesRule.run(context)).details?.recommendation).toContain('Link to this page');
  });
});
