import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AssetInfo, AuditContext, FileAnswer, ImageInfo, PageFile } from '../../types.js';
import { resourceOnceRule as rule } from './resource-once.js';
import { resourceChainRedirectRule } from './resource-chain.js';

const SITE = 'https://example.com';

function answer(url: string, redirectsTo: string | null, more: Partial<FileAnswer> = {}): FileAnswer {
  return {
    url, check: 'ok', status: 200, bytes: 1000, transferBytes: 400, contentType: null, reason: null,
    redirectsTo, redirects: redirectsTo ? 1 : 0, redirectStatus: redirectsTo ? 301 : null, ...more,
  };
}

/** A page whose HTML names these files, and what the run learned about them */
function page(answers: FileAnswer[], more: Partial<AuditContext> = {}): AuditContext {
  const images = answers.filter(({ url }) => /\.(png|jpg|svg)/.test(url)).map(({ url }) => ({ src: url }) as ImageInfo);
  const files = answers
    .filter(({ url }) => !/\.(png|jpg|svg)/.test(url))
    .map(({ url }): PageFile => ({ url, kind: url.includes('.css') ? 'style' : 'script' }));
  return createTestContext('<p>x</p>', { url: `${SITE}/`, images, files, fileCheck: { results: new Map(answers.map((a) => [a.url, a])) }, ...more });
}

const run = async (context: AuditContext) => await rule.run(context);
const one = (url: string, to: string, more: Partial<FileAnswer> = {}) => run(page([answer(url, to, more)]));

describe('redirect-resource-once', () => {
  it('is advisory: it never moves a score', () => {
    expect(rule.advisory).toBe(true);
  });

  it('names each file that has moved for good, whatever its kind or host', async () => {
    const result = await run(
      page([
        answer(`${SITE}/old.css`, `${SITE}/new.css`),
        answer(`${SITE}/old.js`, `${SITE}/js/new.js`, { redirectStatus: 308 }),
        answer('https://cdn.shop.test/logo.png', 'https://media.shop.test/logo.png'),
        answer(`${SITE}/fine.js`, null),
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ filesChecked: 4, redirectedCount: 3 });
    expect(result.details!['resources']).toHaveLength(3);
    expect(result.message).toContain('3 files in the HTML have permanently moved');
  });

  it.each([
    ['a temporary redirect (session, signed link)', `${SITE}/a.js`, `${SITE}/b.js`, { redirectStatus: 302 }],
    ['a redirect of unknown kind', `${SITE}/a.js`, `${SITE}/b.js`, { redirectStatus: null }],
    ['the newest version on a package CDN', 'https://cdn.shop.test/lib@latest/x.js', 'https://cdn.shop.test/lib@4.2.1/x.js', {}],
    ['an unversioned name for the newest version', 'https://cdn.shop.test/lib/x.js', 'https://cdn.shop.test/lib@4.2.1/x.js', {}],
    ['a target named after its content', `${SITE}/widget.js`, `${SITE}/widget.0f3a9c1d.js`, {}],
    ['a hash of a newer build tool', `${SITE}/app.css`, `${SITE}/assets/index-BkQ3x9zA.css`, {}],
    ['a picture a build has hashed', `${SITE}/logo.png`, `${SITE}/logo.0f3a9c1d.png`, {}],
    ['part of a version, for the whole of it', 'https://cdn.shop.test/lib@3.1/x.js', 'https://cdn.shop.test/lib@3.1.9/x.js', {}],
    ['a signed target', 'https://cdn.shop.test/a.png', 'https://files.shop.test/a.png?X-Amz-Signature=abc', {}],
    ['a web page in place of the image', 'https://blog.shop.test/a.png', 'https://shop.test/blog', { contentType: 'text/html; charset=utf-8' }],
    ['a target that is no file, when its type is not known', 'https://i.shop.test/abc.png', 'https://shop.test/abc', {}],
    ["another company's service, which names no file", 'https://icons.shop.test/s2/favicons?domain=a.test&f=.png', 'https://t0.icons.test/v2?domain=a.test', { contentType: 'image/png' }],
    ['another format of the same image', `${SITE}/a.png`, `${SITE}/a.webp`, {}],
    ['http on an https page, which security-mixed-content names', 'http://example.com/a.png', 'https://example.com/a.png', {}],
    ['a file that does not load', `${SITE}/a.js`, `${SITE}/b.js`, { check: 'broken', status: 404 }],
  ] as Array<[string, string, string, Partial<FileAnswer>]>)('leaves out %s', async (_, url, to, more) => {
    expect((await run(page([answer(url, to, more), answer(`${SITE}/fine.js`, null)]))).status).toBe('pass');
  });

  it.each([
    ['a hashed file that moved, hash and all', `${SITE}/app.0f3a9c1d.js`, 'https://cdn.shop.test/app.0f3a9c1d.js'],
    ['a date in the name', `${SITE}/menu.js`, `${SITE}/menu-20230915.js`],
    ['a word that could be hex', `${SITE}/menu.js`, `${SITE}/js/feedface.js`],
    ['a picture of a size', `${SITE}/a.png`, `${SITE}/a-1024x683.png`],
    ['an upload that has a hash for a name', `${SITE}/team.png`, 'https://media.shop.test/0f3a9c1d2b4e.png'],
    ['a version of its own', 'https://cdn.shop.test/lib-3.1.9.js', 'https://media.shop.test/lib-3.1.9.js'],
  ])('still names %s', async (_, url, to) => {
    expect((await one(url, to)).status).toBe('warn');
  });

  it('leaves a longer chain to redirect-resource-chain, whichever of the two saw it', async () => {
    const url = `${SITE}/a.js`;
    expect(await one(url, `${SITE}/c.js`, { redirects: 2 })).toMatchObject({ status: 'pass', details: { redirectedMoreThanOnce: 1 } });
    const asset: AssetInfo = {
      url: `${SITE}/c.js`, resourceType: 'script', statusCode: 200, headers: {}, redirectLoop: false,
      redirectChain: [{ url, statusCode: 301 }, { url: `${SITE}/b.js`, statusCode: 301 }],
    };
    const context = page([answer(url, `${SITE}/c.js`)], { assets: [asset], renderedHtml: '' });
    expect((await run(context)).status).toBe('pass');
    expect((await resourceChainRedirectRule.run(context)).status).toBe('warn');
  });

  it('leaves out a file only a browser saw the page ask for', async () => {
    const files: PageFile[] = [{ url: `${SITE}/a.js`, kind: 'script', rendered: true }];
    expect((await run(page([answer(`${SITE}/a.js`, `${SITE}/b.js`)], { files }))).status).toBe('pass');
  });

  it('takes no reading without answers, and says how many files it does not know', async () => {
    expect((await run(createTestContext('<p>x</p>'))).status).toBe('not-measured');
    const unasked = answer(`${SITE}/a.js`, null, { check: 'not-checked', status: null, redirects: null });
    expect(await run(page([unasked]))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    const partly = await run(page([unasked, answer(`${SITE}/fine.js`, null)]));
    expect(partly).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { filesChecked: 1, filesNotKnown: 1 } });
    expect(partly.message).toContain('Not checked: 1 file of this page');
    expect(partly.message).toContain('Of the 1 file that did, none has permanently moved');
    // One that redirects, nobody knows how often
    expect((await run(page([answer(`${SITE}/a.js`, `${SITE}/b.js`, { redirects: null }), answer(`${SITE}/fine.js`, null)]))).status).toBe('not-measured');
    // Nothing answered but that it is not there
    const gone = answer(`${SITE}/a.js`, null, { check: 'broken', status: 404 });
    expect((await run(page([gone]))).status).toBe('not-measured');
    expect((await run(page([gone, answer(`${SITE}/fine.js`, null)]))).status).toBe('pass');
    // What was found stands, whatever is not known
    const found = await run(page([unasked, answer(`${SITE}/old.js`, `${SITE}/js/new.js`)]));
    expect(found).toMatchObject({ status: 'warn', details: { filesNotKnown: 1 } });
  });
});
