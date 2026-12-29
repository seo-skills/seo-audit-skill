/** Redirects written in `<body onload>`, a scheme in capitals, and the rows of one redirect loop */
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { javascriptRedirectRule } from './javascript.js';
import { resourceLoopRedirectRule } from './resource-loop.js';
import { resourceRedirectRule } from './resource.js';

describe('redirect-javascript and <body onload>', () => {
  const run = (onload: string, script = '') =>
    javascriptRedirectRule.run(createTestContext(`<html><head>${script && `<script>${script}</script>`}</head><body onload="${onload}"></body></html>`));

  it.each([
    ['an address changed there', "window.location='/new'", ''],
    ['a function that changes it', 'init()', "function init(){ window.location.href = '/new'; }"],
  ])('finds %s', async (_, onload, script) => {
    expect(await run(onload, script)).toMatchObject({ status: 'warn', details: { bodyOnload: onload } });
  });

  it.each([
    ['a function that does something else', 'init()', "function init(){ show(); } b.onclick = function () { location.href = '/x'; };"],
    ['a function only a click calls', 'show()', "function go(){ location.href = '/x'; } b.onclick = go;"],
  ])('passes %s', async (_, onload, script) => {
    expect((await run(onload, script)).status).toBe('pass');
  });
});

it('redirect-resource lists an address with its scheme in capitals', async () => {
  const context = createTestContext('<script src="HTTP://cdn.test/a.js"></script>', { url: 'https://example.com/' });
  expect((await resourceRedirectRule.run(context)).details).toMatchObject({ totalHttpResources: 1 });
});

describe('redirect-resource-loop', () => {
  const ORIGIN = 'https://example.com/';
  /** What the capture holds of a loop between two files: a row for every step the browser took */
  const loop = (a: string, b: string, steps: number) =>
    Array.from({ length: steps }, (_, n) => ({
      url: `${ORIGIN}${n % 2 ? b : a}`,
      statusCode: 302,
      resourceType: 'script',
      redirectLoop: true,
      redirectChain: Array.from({ length: Math.min(n + 1, 3) }, (_, m) => ({ url: `${ORIGIN}${(n + m) % 2 ? b : a}`, statusCode: 302 })),
    })) as unknown as AuditContext['assets'];
  const run = (assets: AuditContext['assets']) => resourceLoopRedirectRule.run(createTestContext('', { assets }));

  it('counts one loop once, however many steps were recorded', async () => {
    expect(await run(loop('l1.js', 'l2.js', 18))).toMatchObject({
      status: 'fail',
      message: '1 page resource is caught in a redirect loop and never resolves',
      details: { loopCount: 1, resources: [{ url: `${ORIGIN}l1.js`, addresses: [`${ORIGIN}l1.js`, `${ORIGIN}l2.js`] }] },
    });
  });

  it('counts two separate loops as two', async () => {
    expect(await run([...loop('l1.js', 'l2.js', 6)!, ...loop('m1.js', 'm2.js', 6)!])).toMatchObject({ details: { loopCount: 2 } });
  });
});
