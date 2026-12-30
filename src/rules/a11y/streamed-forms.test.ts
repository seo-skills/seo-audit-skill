import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { anchorTextRule } from '../links/anchor-text.js';
import { autocompleteRule } from './autocomplete.js';
import { focusVisibleRule } from './focus-visible.js';
import { formLabelsRule } from './form-labels.js';

/** A page whose main part React streams in last, in a `hidden` box its script empties */
const streamed = (part: string, script = '<script>$RC("B:0","S:0")</script>'): string =>
  `<html><head><style>input:focus{outline:none}</style></head><body><main><!--$?--><template id="B:0"></template><p>Loading</p><!--/$--></main><div hidden id="S:0">${part}</div>${script}</body></html>`;

describe('a form that is streamed in', () => {
  const FORM = '<form><input type="email" name="userName"></form>';

  it('is read as the visitor gets it', async () => {
    const context = createTestContext(streamed(FORM));
    expect((await autocompleteRule.run(context)).status).toBe('warn');
    expect((await formLabelsRule.run(context)).status).toBe('fail');
  });

  it('stays hidden when no script places it', async () => {
    expect((await autocompleteRule.run(createTestContext(streamed(FORM, '')))).status).toBe('pass');
  });

  it('counts for the focus outline', async () => {
    const inPlace = await focusVisibleRule.run(createTestContext(streamed(FORM).replace('<main>', `<main>${FORM}`).replace(/<div hidden.*<\/script>/, '')));
    expect((await focusVisibleRule.run(createTestContext(streamed(FORM)))).status).toBe(inPlace.status);
  });

  it('names an image link without alt text in it', async () => {
    const part = '<a href="/kettles"><img src="/kettle.png"></a>';
    const context = createTestContext(streamed(part), { url: 'https://example.com/' });
    context.links = [{ href: 'https://example.com/kettles', text: '', isInternal: true, isNoFollow: false }];
    // a11y-aria-labels scores it, so this rule only names it
    expect(JSON.stringify((await anchorTextRule.run(context)).details)).toContain('Image link without alt text');
  });
});
