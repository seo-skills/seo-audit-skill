import { describe, expect, it } from 'vitest';
import { aboutPageRule } from '../rules/eeat/about-page.js';
import { contactPageRule } from '../rules/eeat/contact-page.js';
import { createTestContext } from '../testing/test-context.js';
import { isBareShell } from './script-shell.js';

const shell = (links: string) =>
  createTestContext(`<html><body><noscript>Please enable JavaScript to continue.</noscript><shop-root></shop-root>${links}<script src="/app.js"></script></body></html>`, { url: 'https://www.example.com/' });
const BROWSERS = ['one', 'two', 'three', 'four'].map((name) => `<a href="https://${name}.test/download">${name}</a>`).join('');

describe('a shell whose links all lead to other sites', () => {
  it('holds none of the page yet', async () => {
    expect(isBareShell(shell(BROWSERS))).toBe(true);
    for (const rule of [contactPageRule, aboutPageRule]) expect(await rule.run(shell(BROWSERS)), rule.id).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('is no shell when nothing says that a script writes it: a list of profiles with a visit counter', async () => {
    const context = createTestContext(`<html><body>${BROWSERS}<script src="https://www.googletagmanager.com/gtag/js?id=G-X"></script></body></html>`, { url: 'https://www.example.com/' });
    expect(isBareShell(context)).toBe(false);
    for (const rule of [contactPageRule, aboutPageRule]) expect((await rule.run(context)).status, rule.id).toBe('warn');
  });

  it('is judged with one link of the site, by any address', async () => {
    for (const href of ['/shoes', 'https://example.com/shoes', 'https://forum.example.com/', '#content', 'mailto:shop@example.com', 'tel:+905000000000']) {
      const context = shell(`${BROWSERS}<a href="${href}">Go</a>`);
      expect(isBareShell(context), href).toBe(false);
      expect((await contactPageRule.run(context)).status, href).toBe('warn');
    }
    // The help center of the site is where its visitors ask
    expect((await contactPageRule.run(shell(`${BROWSERS}<a href="https://help.example.com/">Help</a>`))).status).toBe('pass');
  });
});
