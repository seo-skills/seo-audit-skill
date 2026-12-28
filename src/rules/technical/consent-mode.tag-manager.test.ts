import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { consentModeRule } from './consent-mode.js';

const run = (head: string, body = '') => consentModeRule.run(createTestContext(`<html><head>${head}</head><body>${body}</body></html>`));

describe('technical-consent-mode and Tag Manager', () => {
  it('does not judge a container it cannot read', async () => {
    const loader = `<script>(function(w,d,s,l,i){var j=d.createElement(s);j.src='https://www.googletagmanager.com/gtm.js?id='+i;d.head.appendChild(j)})(window,document,'script','dataLayer','GTM-ABC1234')</script>`;
    expect(await run(loader)).toMatchObject({ status: 'not-measured', details: { tagManager: true } });
  });

  it('still warns when the page sets a Google tag itself without consent', async () => {
    const tag = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234"></script><script>gtag('config','G-ABCDEF1234')</script>`;
    expect((await run(tag)).status).toBe('warn');
  });

  it('still warns when the page configures its own tag beside the container', async () => {
    const both = `<script>gtag('js', new Date()); gtag('config', 'G-EP331KDLPN');</script><script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>`;
    expect((await run(both)).status).toBe('warn');
  });

  it('passes a container beside a consent default', async () => {
    const consent = `<script>gtag('consent','default',{ad_storage:'denied'})</script><script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>`;
    expect((await run(consent)).status).toBe('pass');
  });

  it('does not read a product name as a tag', async () => {
    expect((await run('', '<h1>Casio G-SHOCK GA2100</h1>')).status).toBe('pass');
  });
});
