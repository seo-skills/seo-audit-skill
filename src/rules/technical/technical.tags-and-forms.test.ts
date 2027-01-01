import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

/** Google tags and forms that only look like a fault, each beside the closest real one */
const run = async (rule: string, extra: Partial<AuditContext>, html: string) =>
  getRuleById(rule)!.run(createTestContext(html, { url: 'https://example.com/', ...extra }));

describe('technical-consent-mode', () => {
  const consent = (body: string) => run('technical-consent-mode', {}, `<html><head></head><body>${body}</body></html>`);
  const data = (value: unknown) => `<script type="application/json">${JSON.stringify(value)}</script>`;

  it('takes a name, a host in the page data and a code sample for no tag', async () => {
    const sample = '<script>app.start({html:"&quot;https://www.googletagmanager.com/gtag/js?id=\\u003Cspan>"})</script>';
    const bodies = [data({ name: 'Watch G-TIMELESS S' }), data({ hints: ['https://www.googletagmanager.com'] }), sample];
    for (const body of bodies) expect(await consent(body), body).toMatchObject({ status: 'pass', message: 'No Google tag found' });
  });

  it('does not judge an ID or a definition that the page never uses', async () => {
    expect((await consent('<script>pixels={"tags":"[\\"G-ABCDEF1234\\",\\"AW-123456789\\"]"}</script>')).status).toBe('not-measured');
    expect(await consent('<script>function gtag() { return arguments[0]; }</script>')).toMatchObject({ status: 'not-measured', details: { gtagDefined: true } });
    expect((await consent('<script>function gtag(){dataLayer.push(arguments)} gtag("js", new Date())</script>')).status).toBe('warn');
  });

  it('gives advice that fits the code', async () => {
    const universal = [
      `<script>load('//www.google-analytics.com/analytics.js');ga('create','UA-12345-1')</script>`,
      `<script src="https://www.googletagmanager.com/gtag/js?id=UA-12345-1"></script><script>gtag('config','UA-12345-1')</script>`,
    ];
    for (const body of universal) expect(await consent(body)).toMatchObject({ status: 'warn', details: { universalAnalytics: true } });
    const both = `${universal[1]}<script>gtag('config','G-ABCDEFGHIJ')</script>`;
    expect((await consent(both)).message).toBe('Google tag is present and no consent update was found');
    const own = await consent(`<script>send({id:'G-ABCDEF1234',to:"https://www.google-analytics.com/g/collect"})</script>`);
    expect(own.status).toBe('warn');
    expect(own.details?.recommendation).toContain('does not use gtag');
  });
});

describe('technical-duplicate-ga', () => {
  const ids = async (body: string, extra: Partial<AuditContext> = {}) => (await run('technical-duplicate-ga', extra, `<html><body>${body}</body></html>`)).details?.propertyIds;
  const tag = `<script>gtag('config','G-ABCDEF1234')</script>`;

  it('counts IDs, not names', async () => {
    const names = '<script type="application/ld+json">{"name":"G-1234567890"}</script><script>x=["Gulfstream G-III","Audrey G-Héon","G-7","G-TIMELESS"]</script>';
    expect(await ids(tag + names)).toEqual(['G-ABCDEF1234']);
    expect(await ids(`${tag}<script src="https://www.googletagmanager.com/gtag/js?id=G-ABCDEFGHIJ"></script>`)).toEqual(['G-ABCDEF1234', 'G-ABCDEFGHIJ']);
    expect((await run('technical-duplicate-ga', {}, `${tag}<script>gtag('config','UA-12345-1')</script>`)).status).toBe('warn');
  });

  it("counts a Firebase app's ID only with Firebase Analytics", async () => {
    const app = '<script>firebase.initializeApp({"measurementId":"G-ZYXWVU9876"})</script>';
    expect(await ids(`${tag}<script src="/firebase-messaging.js"></script>${app}`)).toEqual(['G-ABCDEF1234']);
    expect(await ids(`${tag}<script src="/firebase-analytics.js"></script>${app}`)).toEqual(['G-ABCDEF1234', 'G-ZYXWVU9876']);
  });
});

describe('technical-form-get-method', () => {
  const EMAIL = '<input type="email" name="email">';
  const BUTTON = '<button>Send</button>';
  const status = async (form: string) => (await run('technical-form-get-method', {}, form)).status;

  it('leaves out a form the browser cannot send, or that names no way to send it', async () => {
    expect(await status(`<form action="#" onsubmit="return false;">${EMAIL}${BUTTON}</form>`)).toBe('pass');
    expect(await status(`<form method="get"><input type="email">${BUTTON}</form>`)).toBe('pass');
    expect(await status(`<form method="get">${EMAIL}<input name="who"><button type="button">Send</button></form>`)).toBe('pass');
    expect(await status(`<form action="">${EMAIL}${BUTTON}</form>`)).toBe('pass');
  });

  it('still warns of one that it can', async () => {
    const result = await run('technical-form-get-method', {}, `<form method="get">${EMAIL}${BUTTON}</form>`);
    expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining('with GET unless a script takes over') });
    for (const form of [
      `<form action="/join">${EMAIL}</form>`,
      `<form id="f" action="/join">${EMAIL}<input name="who"></form><button form="f">Send</button>`,
      `<form action="/join" onsubmit="return check(this)">${EMAIL}${BUTTON}</form>`,
    ]) expect(await status(form), form).toBe('warn');
  });
});
