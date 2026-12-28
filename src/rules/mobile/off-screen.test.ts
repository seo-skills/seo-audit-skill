import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { interstitialsRule } from './interstitials.js';

const drawer = (className: string, style = '') =>
  `<div id="personalFeedDrawer" class="${className}" style="${style}" role="dialog" aria-modal="true"><h2>Akışını kişiselleştir</h2><button>Kaydet</button></div>`;

describe('mobile-interstitials: a drawer that waits beside the screen', () => {
  it.each([
    ['moved by its width, as on a news site', drawer('fixed right-0 top-0 z-[1001] h-full w-full max-w-[380px] translate-x-full transition-transform'), 'pass'],
    ['moved to the left', drawer('fixed left-0 top-0 h-full -translate-x-full md:translate-x-0'), 'pass'],
    ['moved by its style', drawer('', 'position:fixed;top:0;bottom:0;transform:translate3d(100%, 0, 0)'), 'pass'],
    ['the same drawer open', drawer('fixed right-0 top-0 z-[1001] h-full w-full max-w-[380px] transition-transform'), 'fail'],
    ['moved on wide screens only', drawer('fixed inset-0 md:translate-x-full'), 'fail'],
    ['centred by half its size', drawer('fixed inset-0', 'transform:translate(-50%, -50%)'), 'fail'],
  ])('%s', async (_what, html, status) => {
    expect((await interstitialsRule.run(createTestContext(html))).status).toBe(status);
  });
});
