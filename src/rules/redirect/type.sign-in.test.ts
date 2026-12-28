import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { redirectTypeRule } from './type.js';

const judge = (from: string, to: string, statusCode = 302) =>
  redirectTypeRule.run(createTestContext('', { url: from, finalUrl: to, redirectChain: [{ url: from, statusCode }, { url: to, statusCode: 200 }] }));

describe('redirect-type, on a page that asks the visitor to sign in', () => {
  it('takes a temporary redirect to the sign-in page for the right kind', async () => {
    expect(await judge('https://css-tricks.test/account', 'https://css-tricks.test/account/login/')).toMatchObject({ status: 'pass', details: { type: 'sign-in' } });
  });

  it('still warns on a temporary redirect to any other page, and on a sign-in page that moved', async () => {
    expect((await judge('https://css-tricks.test/old', 'https://css-tricks.test/new')).status).toBe('warn');
    expect((await judge('https://css-tricks.test/login', 'https://css-tricks.test/sign-in')).status).toBe('warn');
  });
});
