import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { contactPageRule } from './contact-page.js';
import { privacyPolicyRule } from './privacy-policy.js';

const page = (footer: string, given = {}) =>
  createTestContext(`<html><body><main><p>Text.</p></main><footer>${footer}</footer></body></html>`, { url: 'https://example.com/a', ...given });

describe('eeat-privacy-policy: what the policy is called', () => {
  it.each([
    ['Data Privacy', '/user-rights.html'],
    ['Protection of Personal Data', '/p/1'],
    ['Policy on the Protection and Processing of Personal Data', '/files/1.pdf'],
    ['Gizlilik Merkezi', '/sayfa/merkez/'],
    ['Kişisel Verilerin İşlenmesi', '/sayfa/2/'],
    ['Click here', '/en/pages/protection-of-personal-data/571'],
  ])('knows "%s"', async (text, href) => {
    expect((await privacyPolicyRule.run(page(`<a href="${href}">${text}</a>`))).status).toBe('pass');
  });

  it('does not take the list of posts about privacy for the policy', async () => {
    expect((await privacyPolicyRule.run(page('<a href="/podcast/tag/privacy">Privacy</a>'))).status).toBe('warn');
  });

  it('still warns where nothing names a policy', async () => {
    expect((await privacyPolicyRule.run(page('<a href="/cookies">Cookie settings</a>'))).status).toBe('warn');
  });

  it.each([privacyPolicyRule, aboutPageRule, contactPageRule])('$id measures nothing on a bot protection page', async (rule) => {
    const result = await rule.run(createTestContext('<html><body><script>window._cf_chl_opt = {}</script><a href="https://help.example/">Help</a></body></html>', { url: 'https://example.com/a', statusCode: 403 }));
    expect(result.reason).toBe('could-not-verify');
  });
});
