import { describe, expect, it } from 'vitest';
import { diffPages } from './page-diff.js';
import { samePage } from './same-page.js';

const page = (body: string, head = '') => `<!doctype html><html><head><title>Lamps</title>${head}</head><body><h1>Lamps</h1>\n${body}\n<p>Made by hand.</p></body></html>`;
const TOKEN = (value: string) => page(`<form><input type="hidden" name="csrf_token" value="${value}"></form>`);
const styled = (name: string, colour: string) => page(`<p class="${name}">Hand made</p>`, `<style data-styled="true">.${name}{color:${colour}}</style>`);

const CASES: Array<[name: string, before: string, after: string, same: boolean]> = [
  ['the same bytes', page('<p>One</p>'), page('<p>One</p>'), true],
  ['a token of the request', TOKEN('a81fe09bc2d34e5f6071'), TOKEN('0c9d8e7f6a5b4c3d2e1f'), true],
  ['a word', page('<p>One lamp</p>'), page('<p>Two lamps</p>'), false],
  ['a paragraph more', page('<p>One</p>'), page('<p>One</p><p>Two</p>'), false],
  ['an attribute', page('<img src="/a.png" alt="A lamp">'), page('<img src="/a.png" alt="">'), false],
  ['class names a build generated', styled('sc-aXbYcZ', 'red'), styled('sc-qWeRtY', 'red'), true],
  ['a colour in a generated sheet', styled('sc-aXbYcZ', 'red'), styled('sc-aXbYcZ', 'blue'), false],
];

describe('whether two versions are one page', () => {
  it.each(CASES)('%s', (_, before, after, same) => {
    expect(samePage(before, after)).toBe(same);
    // The diff is what a reader checks it with
    expect(!diffPages(before, after, { view: 'html' }).changed).toBe(same);
  });

  it('does not call it the same when a time moved, which the diff hides and a word count reads', () => {
    const [before, after] = [page('<time datetime="2026-01-01T10:00:00Z">3 minutes ago</time>'), page('<time datetime="2026-01-01T10:00:00Z">2 hours ago</time>')];
    expect(diffPages(before, after, { view: 'html' }).changed).toBe(false);
    expect(samePage(before, after)).toBe(false);
  });
});
