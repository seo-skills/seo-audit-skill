/** A second copy that is not on the page, or on another screen size */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contentUniqueRule } from './heading-unique.js';
const run = (body: string) => contentUniqueRule.run(createTestContext(`<html><body><main><h1>Guide</h1>${body}</main></body></html>`));

describe('content-heading-unique', () => {
  it('does not count a heading in a template', async () => {
    expect((await run('<h2>Command bars</h2><template class="tooltip"><h2>Command bars</h2></template>')).status).toBe('pass');
    expect((await run('<h2>Command bars</h2><div class="tooltip"><h2>Command bars</h2></div>')).status).toBe('warn');
  });

  it('knows the two copies a page builder shows on a phone and on a desktop', async () => {
    const twins = (other: string) => `<div class="elementor-hidden-mobile"><h2>Our work</h2></div><div class="${other}"><h2>Our work</h2></div>`;
    expect((await run(twins('elementor-hidden-desktop elementor-hidden-laptop'))).status).toBe('pass');
    expect((await run(twins('elementor-widget'))).status).toBe('warn');
    const views = (other: string) => `<div class="layout__desktop-view"><h2>Our work</h2></div><div class="${other}"><h2>Our work</h2></div>`;
    expect((await run(views('layout__mobile-view'))).status).toBe('pass');
    expect((await run(views('layout__desktop-view'))).status).toBe('warn');
  });
});
