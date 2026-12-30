import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { documentWriteRule } from './document-write.js';

describe('js-document-write', () => {
  it('warns on a document.write call', async () => {
    const ctx = createTestContext('<script>document.write("<b>hi</b>");</script>');
    const result = await documentWriteRule.run(ctx);
    expect(result.status).toBe('warn');
    expect(result.details?.total).toBe(1);
  });

  it('catches document.writeln and whitespace around the dot', async () => {
    const ctx = createTestContext('<script>document . writeln ("x");</script>');
    expect((await documentWriteRule.run(ctx)).status).toBe('warn');
  });

  it('counts every call across scripts', async () => {
    const ctx = createTestContext(
      '<script>document.write("a");document.write("b");</script><script>document.write("c");</script>'
    );
    expect((await documentWriteRule.run(ctx)).details?.total).toBe(3);
  });

  it('ignores external scripts, whose source it cannot see', async () => {
    const ctx = createTestContext('<script src="/app.js"></script>');
    expect((await documentWriteRule.run(ctx)).status).toBe('pass');
  });

  it('passes a page with no inline scripts', async () => {
    expect((await documentWriteRule.run(createTestContext('<p>hi</p>'))).status).toBe('pass');
  });

  describe('the fallback copy of a library', () => {
    const CDN = '<script src="https://cdn.test/jquery/3.7.1/jquery.min.js"></script>';
    const WRITE = `document.write('<script src="/js/jquery-3.7.1.min.js"><\\/script>')`;
    const run = (html: string, overrides = {}) => documentWriteRule.run(createTestContext(html, overrides));

    it.each([
      `window.jQuery || ${WRITE}`,
      `if (!window.jQuery) { ${WRITE} }`,
      `typeof jQuery == 'undefined' && ${WRITE}`,
      `if (typeof jQuery === "undefined") document.write(unescape("%3Cscript src='/js/jquery.js'%3E%3C/script%3E"))`,
    ])('does not run after the script it stands in for: %s', async (code) => {
      const result = await run(`${CDN}<script>${code}</script>`);
      expect(result).toMatchObject({ status: 'pass', details: { total: 0, fallbacks: [expect.stringContaining('/js/jquery')] } });
      expect(result.message).toContain('only when the first does not arrive');
    });

    it.each([
      ['no script before it', `<script>window.jQuery || ${WRITE}</script>`],
      ['a script the parser does not wait for', `${CDN.replace(' src', ' async src')}<script>window.jQuery || ${WRITE}</script>`],
      ['another library before it', `<script src="/js/app.js"></script><script>window.jQuery || ${WRITE}</script>`],
      ['no condition', `${CDN}<script>${WRITE}</script>`],
      ['a condition that is no missing global', `${CDN}<script>if (window.jQuery) { ${WRITE} }</script>`],
      ['other markup', `${CDN}<script>window.jQuery || document.write('<p>No jQuery</p>')</script>`],
    ])('still warns with %s', async (_what, html) => {
      expect(await run(html)).toMatchObject({ status: 'warn', details: { total: 1 } });
    });

    it('still warns when the render saw the first copy fail', async () => {
      const failedRequests = [{ url: 'https://cdn.test/jquery/3.7.1/jquery.min.js', resourceType: 'script', method: 'GET', failure: 'net::ERR_FAILED' }];
      expect((await run(`${CDN}<script>window.jQuery || ${WRITE}</script>`, { renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests } })).status).toBe('warn');
    });

    it('counts only the calls that run', async () => {
      const result = await run(`${CDN}<script>window.jQuery || ${WRITE}; document.write("x")</script>`);
      expect(result).toMatchObject({ status: 'warn', details: { total: 1 } });
      expect(result.message).toContain('Not counted: 1 document.write() call');
    });
  });
});

describe('js-document-write and calls that no load runs', () => {
  const run = async (html: string) => (await documentWriteRule.run(createTestContext(html))).status;
  const SECOND = `document.write('<script type="text/javascript" src="/ScriptResource.axd?d=abc"><\\/script>')`;
  const GUARDED = `<script>(window.Sys && Sys._Application && Sys.Observer)||${SECOND};</script>`;

  it("takes ASP.NET's second copy of its scripts for a fallback", async () => {
    expect(await run(`<script src="https://cdn.test/ajax/4.6/1/MicrosoftAjax.js"></script>${GUARDED}`)).toBe('pass');
    expect(await run(GUARDED)).toBe('warn');
    expect(await run(`<script src="https://cdn.test/ajax/4.6/1/MicrosoftAjax.js"></script><script>${SECOND};</script>`)).toBe('warn');
  });

  it('does not count a call that writes a new document from a function', async () => {
    expect(await run('<script>function pay(html) { document.open(); document.write(html); document.close(); }</script>')).toBe('pass');
    expect(await run('<script>document.open(); document.write("a");</script>')).toBe('warn');
    expect(await run('<script>function show() { document.write("a"); }</script>')).toBe('warn');
  });
});
