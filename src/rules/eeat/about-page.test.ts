import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';

const status = async (html: string, url = 'https://www.example.com/shoes'): Promise<string> => (await aboutPageRule.run(createTestContext(html, { url }))).status;
const link = (text: string, href = '/p/12'): string => `<footer><a href="${href}">${text}</a></footer>`;

describe('eeat-about-page', () => {
  it('knows the link by its name in other languages', async () => {
    for (const text of ['Biz Kimiz', 'BİZ KİMİZ?', 'Hikayemiz', 'Bizim Hikayemiz', 'Belediye Hakkında', 'Künye', 'من نحن', 'Haqqımızda']) {
      expect(await status(link(text)), text).toBe('pass');
    }
    expect(await status(link('', '/tr/biz-kimiz/'))).toBe('pass');
  });

  it('knows "About" with the name of the site, in either order', async () => {
    expect(await status(link('Example Hakkında'))).toBe('pass');
    expect(await status(link('Çınarlı Hakkında'), 'https://cinarli.edu.tr/')).toBe('pass');
    expect(await status(link('About Jane'), 'https://www.janedoe.com/')).toBe('pass');
  });

  it('takes no link about a subject for one, in the navigation either', async () => {
    for (const text of ['Kampanya Hakkında', 'About cookies', 'About cgroup v2', "it's About Lamps", 'About this documentation']) {
      expect(await status(`<nav><ul><li><a href="/p/12">${text}</a></li></ul></nav>`), text).toBe('warn');
    }
    expect(await status('<nav><a href="/things-you-did-not-know/about-lamps">Lamps</a></nav>')).toBe('warn');
    expect(await status(link('Biz Kimiz', 'https://other.test/biz-kimiz'))).toBe('warn');
  });

  it('knows a page of the about section, and the heading of its menu', async () => {
    expect(await status('<nav><a href="/en/about/leadership">Leadership</a></nav>')).toBe('pass');
    expect(await status('<nav><ul><li><a tabindex="0">About Example</a><ul><li><a href="/history">History</a></li></ul></li></ul></nav>')).toBe('pass');
    expect(await status('<nav><ul><li><a href="javascript:void(0)">About us</a></li></ul></nav>')).toBe('pass');
  });
});
