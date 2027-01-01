import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { legacyJavascriptRule } from './legacy-javascript.js';

describe('perf-legacy-javascript', () => {
  it('flags a polyfill.io script', async () => {
    const ctx = createTestContext('<script src="https://polyfill.io/v3/polyfill.min.js"></script>');
    expect((await legacyJavascriptRule.run(ctx)).status).toBe('warn');
  });

  it('flags core-js', async () => {
    const ctx = createTestContext('<script src="/vendor/core-js.bundle.js"></script>');
    expect((await legacyJavascriptRule.run(ctx)).status).toBe('warn');
  });

  it('flags a transpiler runtime in an inline script', async () => {
    const ctx = createTestContext('<script>regeneratorRuntime.async(function(){});</script>');
    expect((await legacyJavascriptRule.run(ctx)).status).toBe('warn');
  });

  it('reports each library once', async () => {
    const ctx = createTestContext(
      '<script src="/a/core-js.js"></script><script src="/b/core-js.js"></script>'
    );
    const detected = (await legacyJavascriptRule.run(ctx)).details?.detected as unknown[];
    expect(detected).toHaveLength(1);
  });

  it('passes a modern bundle', async () => {
    const ctx = createTestContext('<script type="module" src="/app.mjs"></script>');
    expect((await legacyJavascriptRule.run(ctx)).status).toBe('pass');
  });

  it("leaves Angular's own polyfills file alone, whatever the root element is called", async () => {
    const run = async (html: string) => (await legacyJavascriptRule.run(createTestContext(html))).status;
    const file = '<script src="/polyfills.js?version=2"></script>';
    expect(await run(`<app-root-shop></app-root-shop>${file}`)).toBe('pass');
    // The part for old browsers stands apart
    expect(await run(`<div id="app"></div><script nomodule src="/polyfills-es5.js"></script>${file}`)).toBe('pass');
    expect(await run(`<app-rooted></app-rooted>${file}`)).toBe('warn');
    expect(await run(`<div id="app"></div><script nomodule src="/old.js"></script>${file}`)).toBe('warn');
    expect(await run(`<app-root-shop></app-root-shop><script src="/core-js.js"></script>`)).toBe('warn');
  });
});
