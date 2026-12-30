/** Findings that named the wrong thing, or gave advice that does not fit it, each beside the case it must not hide */
import { describe, expect, it } from 'vitest';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { document } from '../images/test-page.js';
import { domSizeRule } from './dom-size.js';
import { duplicateJsRule } from './duplicate-js.js';
import { videoForAnimationsRule } from './video-for-animations.js';

const PAGE = 'https://shop.test/';
const run = (rule: { run: (context: AuditContext) => unknown }, html: string, extra: Partial<AuditContext> = {}) =>
  rule.run(createTestContext(html, { url: PAGE, ...extra })) as Awaited<ReturnType<typeof domSizeRule.run>>;
const asset = (url: string, resourceType: string, headers: Record<string, string> = {}): AssetInfo =>
  ({ url, resourceType, statusCode: 200, headers, redirectChain: [], redirectLoop: false }) as AssetInfo;

describe('perf-video-for-animations', () => {
  it.each([
    ['a JPEG made of a GIF', '<img src="https://img.test/a.gif?fm=jpg&w=900" alt="">', 'pass'],
    ['a baseline JPEG made of a GIF', '<img src="https://img.test/a.gif?format=baseline-jpeg&s=1" alt="">', 'pass'],
    ['a video made of a GIF', `<div style="background-image:url('https://img.test/a.gif?fm=mp4')"></div>`, 'pass'],
    ['a stand-in of 10 by 10', '<img src="https://img.test/f/1200x750/globe.gif/m/10x10" alt="">', 'pass'],
    ['a spacer', '<img src="/Spacer.gif" width="1" height="6" alt="">', 'pass'],
    ['a GIF', '<img src="https://img.test/f/1200x750/globe.gif" alt="">', 'warn'],
    ['a GIF the service resizes', '<img src="https://img.test/a.gif?w=900&q=80" alt="">', 'warn'],
    ['a GIF in a background', `<div style="background-image:url('/a.gif')"></div>`, 'warn'],
  ])('%s', (_, html, status) => {
    expect(run(videoForAnimationsRule, '', document(html)).status).toBe(status);
  });
});

describe('perf-duplicate-js', () => {
  const scripts = (...names: string[]) => names.map((name) => `<script src="/js/${name}"></script>`).join('');
  it.each([
    ['jQuery and its $.browser plugin', scripts('jquery.min.js', 'jquery_browser.js'), 'pass'],
    ['two jQuery files', scripts('jquery.min.js', 'jquery-1.12.4.js'), 'warn'],
    ['Vue and its browser build', scripts('vue.js', 'vue.esm-browser.js'), 'warn'],
  ])('%s', (_, html, status) => {
    expect(run(duplicateJsRule, html).status).toBe(status);
  });
});

describe('perf-dom-size', () => {
  const list = `<ul class="countries">${'<li>A</li>'.repeat(100)}</ul>`;
  it('names no list the markup hides as the widest element', () => {
    expect(run(domSizeRule, list).message).toContain('Max children: 100 in ul.countries');
    expect(run(domSizeRule, `<div style="display:none">${list}</div>`).status).toBe('pass');
    expect(run(domSizeRule, `<div hidden>${list}</div>`).details).toMatchObject({ maxChildren: 100, totalNodes: 102 });
  });
});
