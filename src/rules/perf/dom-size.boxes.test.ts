import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { calculateDomStats, domSizeRule } from './dom-size.js';

const TEXT = '<p>A page with words enough to be a page of its own.</p>'.repeat(12);
const judge = (inside: string) => domSizeRule.run(createTestContext(`<html><body><div class="wrap">${TEXT}${inside}</div></body></html>`));

describe('children that get no box', () => {
  it.each(['<script src="/a.js"></script>', '<style>a{}</style>', '<template><p>x</p></template>', '<link rel="stylesheet" href="/a.css">', '<noscript>x</noscript>'])('80 times %s makes no wide element', async (one) => {
    const result = await judge(one.repeat(80));
    expect(result.status).toBe('pass');
    // The numbers kept as page metrics still have them
    expect(result.details).toMatchObject({ maxChildren: 92, widestLaidOut: { children: 12, selector: 'div.wrap' } });
  });

  it('leaves the others counted', async () => {
    expect(await judge('<script></script>'.repeat(30) + '<p>x</p>'.repeat(61))).toMatchObject({ status: 'warn', message: expect.stringContaining('Max children: 73 in div.wrap') });
    expect((await judge('<svg></svg>'.repeat(61))).status).toBe('warn');
  });

  it('finds the widest by its boxes', () => {
    const { $ } = createTestContext(`<body><div class="a">${'<script></script>'.repeat(9)}<i></i></div><div class="b"><i></i><i></i></div></body>`);
    expect(calculateDomStats($)).toMatchObject({ maxChildren: 10, widestSelector: 'div.a', widestLaidOut: { children: 2 } });
  });
});
