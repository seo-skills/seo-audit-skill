/** The rules that hold a page's own CSS against its elements keep that of a shadow root inside it */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { hiddenByClass } from '../rules/a11y/visible-text.js';
import { touchTargetsRule } from '../rules/a11y/touch-targets.js';
import { fontSizeRule } from '../rules/mobile/font-size.js';
import { createTestContext } from '../testing/test-context.js';

const root = (css: string, inside = ''): string => `<my-box><template shadowrootmode="open"><style>${css}</style>${inside}</template></my-box>`;
const own = (css: string): string => `<style>${css}</style>`;

describe('CSS of a shadow root', () => {
  it('FIXED hides nothing outside it by class name', () => {
    const off = '.off{display:none!important}';
    const hidden = (html: string) => {
      const $ = cheerio.load(html);
      return hiddenByClass($, $('p.off').get(0) as Element);
    };
    expect(hidden(`${root(off)}<p class="off">Text</p>`)).toBeNull();
    expect(hidden(`${own(off)}<p class="off">Text</p>`)).toBe('stated');
    expect(hidden(root(off, '<p class="off">Text</p>'))).toBe('stated');
  });

  it('FIXED sizes no button outside it', async () => {
    const small = 'button{width:10px;height:10px}';
    const status = async (body: string) => (await touchTargetsRule.run(createTestContext(`<html><body>${body}</body></html>`))).status;
    expect(await status(`${root(small)}<button>Go</button>`)).toBe('not-measured');
    expect(await status(`${own(small)}<button>Go</button>`)).toBe('warn');
    expect(await status(root(small, '<button>Go</button>'))).toBe('warn');
  });

  it("FIXED sets no size for the page's text", async () => {
    const tiny = 'body{font-size:8px}';
    const status = async (css: string) => (await fontSizeRule.run(createTestContext(`<html><body>${css}<p>${'Text to read. '.repeat(20)}</p></body></html>`))).status;
    expect(await status(root(tiny))).not.toBe('fail');
    expect(await status(own(tiny))).toBe('fail');
  });
});
