import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { duplicateGtmRule } from './duplicate-gtm.js';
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

  it('does not ask for a consent call for dead Universal Analytics code beside a container', async () => {
    const gtm = '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>';
    const ua = "<script>ga('create', 'UA-1234567-1', 'auto'); ga('send', 'pageview');</script>";
    const both = await run(gtm + ua);
    expect(both).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { tagManager: true, universalAnalytics: true } });
    expect(both.message).toMatch(/UA-1234567-1.*can be removed/);
    const script = '<script src="https://www.google-analytics.com/analytics.js"></script>';
    expect(await run(script + ua)).toMatchObject({ status: 'warn', message: expect.stringContaining('only Universal Analytics') });
    expect((await run(`${gtm}${ua}<script>gtag('config', 'G-EP331KDLPN')</script>`)).status).toBe('warn');
    expect((await run(`${gtm}<script>gtag('config', 'UA-1234567-1')</script>`)).status).toBe('warn');
    // Its own script sends the hits, whatever the ID
    expect(await run(`${gtm}${ua}<script>fetch('https://www.google-analytics.com/collect?tid=UA-1234567-1')</script>`)).toMatchObject({ status: 'warn', message: expect.stringContaining('own script sends') });
  });

  it('does not take the ID of a Google Optimize experiment for a container', async () => {
    const optimize = "<script>ga('create', 'UA-1234567-1', 'auto'); ga('require', 'GTM-OPT4567');</script>";
    for (const script of ['', '<script src="https://www.google-analytics.com/analytics.js"></script>']) {
      expect(await run(script + optimize)).toMatchObject({ status: 'warn', message: expect.stringContaining('only Universal Analytics') });
    }
    const loaded = '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-OPT4567"></script>';
    expect(await run(optimize + loaded)).toMatchObject({ status: 'not-measured', details: { tagManager: true } });
  });

  it('passes a container beside a consent default', async () => {
    const consent = `<script>gtag('consent','default',{ad_storage:'denied'})</script><script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC1234"></script>`;
    expect((await run(consent)).status).toBe('pass');
  });

  it('does not read a product name as a tag', async () => {
    expect((await run('', '<h1>Casio G-SHOCK GA2100</h1>')).status).toBe('pass');
  });

  it('reads no tag into a connection hint, a link or the text (kitapyurdu.com)', async () => {
    const hints = '<link rel="dns-prefetch" href="https://www.googletagmanager.com"><link rel="preconnect" href="https://www.google-analytics.com">';
    const text = '<p>We use googletagmanager.com</p><a href="https://www.google-analytics.com/">Analytics</a>';
    expect(await run(hints, text)).toMatchObject({ status: 'pass', message: 'No Google tag found' });
    const tag = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234"></script>';
    expect((await run(hints + tag, text)).status).toBe('warn');
    expect((await run(hints, `<button onclick="gtag('event','x')">Buy</button>`)).status).toBe('warn');
  });

  it('takes no code sample of an article, repeated in the page data, for a tag', async () => {
    const sample = "gtag('event', 'form_shown', { type: 'login' });";
    const article = `<pre><code>${sample}</code></pre>`;
    const next = (text: string) => `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`;
    for (const data of [next(sample), `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ sample })}</script>`]) {
      expect(await run('', article + data)).toMatchObject({ status: 'pass', message: 'No Google tag found' });
      expect((await run(`<script>${sample}</script>`, article + data)).status).toBe('warn');
    }
    // A tag the framework adds from that data is still seen by its address or ID
    expect((await run('', next('https://www.googletagmanager.com/gtag/js?id=G-ABCDEF1234'))).status).toBe('warn');
  });

  it('sees a container named in a data attribute (mozilla.org)', async () => {
    const page = (attributes: string) => createTestContext(`<html ${attributes}><head><script src="/media/js/gtm-snippet.js"></script></head><body></body></html>`);
    const one = page('data-gtm-container-id="GTM-MW3R8V"');
    expect(await consentModeRule.run(one)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect((await duplicateGtmRule.run(one)).message).toContain('GTM-MW3R8V');
    expect((await duplicateGtmRule.run(page('data-gtm-container-id="GTM-MW3R8V" data-gtm-old="GTM-ABC1234"'))).status).toBe('warn');
    expect((await consentModeRule.run(page('data-sku="G-SHOCK"'))).status).toBe('pass');
  });

  it('does not say that Universal Analytics is the only thing that measures visits', async () => {
    const result = await run('<script src="https://www.google-analytics.com/analytics.js"></script><script defer src="https://stats.example/js/count.js"></script>');
    expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining("Of Google's tags the page loads only Universal Analytics") });
    expect(result.details?.recommendation).toContain('If it was the only source of your visitor numbers');
  });

  it('sees the frame Tag Manager puts in noscript', async () => {
    const frame = '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABC1234"></iframe></noscript>';
    expect((await run('', frame)).status).toBe('not-measured');
  });
});
