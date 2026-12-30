import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { autocompleteRule } from './autocomplete.js';

const verdict = async (input: string): Promise<string> => (await autocompleteRule.run(createTestContext(`<form>${input}</form>`))).status;

describe('a11y-autocomplete, a tel box that takes no telephone number', () => {
  it.each([
    '<input type="tel" name="digits[]" maxlength="1" autocomplete="one-time-code">',
    '<input type="tel" name="digits[]" maxlength="1">',
    '<input type="tel" name="otp_code">',
    '<input type="tel" name="cc_number" maxlength="19" autocomplete="off">',
    '<input type="tel" name="cc_cvv2" maxlength="4">',
    '<input type="tel" id="cardNumber">',
    '<input type="tel" name="card" autocomplete="cc-number">',
    '<input type="tel" name="phone" autocomplete="tel-national">',
  ])('leaves out %s', async (input) => {
    expect(await verdict(input)).toBe('pass');
  });

  it.each([
    '<input type="tel" name="telephone" autocomplete="nope">',
    '<input type="tel" name="phone" maxlength="10" autocomplete="off">',
    '<input type="tel" name="giftcard_phone">',
    '<input type="tel" name="account_phone" autocomplete="name">',
    '<input type="email" name="otp_email">',
  ])('still reports %s', async (input) => {
    expect(await verdict(input)).toBe('warn');
  });
});
