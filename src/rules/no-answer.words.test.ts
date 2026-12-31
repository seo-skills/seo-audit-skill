import { describe, expect, it } from 'vitest';
import { withoutNames } from '../reporters/varying-names.js';
import { noAnswer } from './no-answer.js';

const URL_ASKED = 'https://shop.test/llms.txt';
const said = (why: unknown, url = URL_ASKED) => noAnswer('geo-llms-txt', url, why).message;

describe('what a check without a usable answer says', () => {
  it('names a status as the answer it is', () => {
    expect(said('HTTP 403, and the start page is refused now too')).toBe(
      `Not checked: ${URL_ASKED} answered HTTP 403, and the start page is refused now too`
    );
    expect(said('HTTP 429, too many requests')).not.toContain('did not answer');
  });

  it('still says there was no answer when none came', () => {
    expect(said('timeout')).toBe(`Not checked: ${URL_ASKED} did not answer (timeout)`);
    expect(said('no HTTP status')).toContain('did not answer (no HTTP status)');
    expect(said(new Error(`${URL_ASKED} did not answer (timeout)`))).toBe(`Not checked: ${URL_ASKED} did not answer (timeout)`);
  });

  it('is one finding for every address', () => {
    const why = 'HTTP 403, and the start page is refused now too';
    expect(withoutNames('geo-llms-txt', said(why))).toBe(withoutNames('geo-llms-txt', said(why, 'https://shop.test/b')));
  });
});
