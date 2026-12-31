import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { duplicateGtmRule } from './duplicate-gtm.js';

const LOADER = "<script>(function(w,d,s,l,i){})(window,document,'script','dataLayer','GTM-MAIN123');</script>";
const OPTIMIZE = `<script>(function(a,s,y,n,c,h,i,d,e){})(window,document.documentElement,'async-hide','dataLayer',4000,{'GTM-TEST456':true});</script>
  <script>ga('create', 'UA-1234567-1', 'auto'); ga('require', 'GTM-TEST456'); ga('send', 'pageview');</script>`;
const run = async (head: string) => duplicateGtmRule.run(createTestContext(`<html><head>${head}</head><body></body></html>`));

describe('technical-duplicate-gtm and Google Optimize', () => {
  it('takes the ID of an experiment for no container', async () => {
    expect(await run(LOADER + OPTIMIZE)).toMatchObject({ status: 'pass', details: { containerIds: ['GTM-MAIN123'] } });
    expect((await run(LOADER + OPTIMIZE.replace("ga('require'", "ga('shop.require'"))).status).toBe('pass');
  });

  it.each([
    ['its address', '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-TEST456"></script>'],
    ['its frame', '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-TEST456"></iframe></noscript>'],
    ["Google's snippet", LOADER.replace('GTM-MAIN123', 'GTM-TEST456')],
  ])('counts the same ID when the page loads it by %s', async (_, loaded) => {
    expect(await run(LOADER + OPTIMIZE + loaded)).toMatchObject({ status: 'warn', details: { containerIds: ['GTM-MAIN123', 'GTM-TEST456'] } });
  });

  it('counts two containers', async () => {
    expect((await run(LOADER + LOADER.replace('MAIN123', 'SECOND1'))).status).toBe('warn');
  });
});
