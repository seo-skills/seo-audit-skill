import { describe, expect, it } from 'vitest';
import { diffPages } from './page-diff.js';
import { samePage } from './same-page.js';

const page = (body: string, head = '') => `<!doctype html><html><head><title>Lamps</title>${head}</head><body><h1>Lamps</h1>\n${body}\n<p>Made by hand.</p></body></html>`;
const script = (code: string) => page(`<script>${code}</script>`);
const TOKEN = (value: string) => page(`<form><input type="hidden" name="csrf_token" value="${value}"></form>`);
const styled = (name: string, colour: string) => page(`<p class="${name}">Hand made</p>`, `<style data-styled="true">.${name}{color:${colour}}</style>`);

/** An address as a proxy hides it from bots, with this key */
const hidden = (address: string, key: number) => Buffer.from([key, ...[...Buffer.from(address)].map((byte) => byte ^ key)]).toString('hex');
const mail = (address: string, key: number) => page(`<a href="/cdn-cgi/l/email-protection#${hidden(address, key)}"><span class="__cf_email__" data-cfemail="${hidden(address, key)}">[email]</span></a>`);
const [UUID, OTHER] = ['3f2a9c8b-7d6e-4f40-8234-aabbccddeeff', '11112222-3333-4444-9555-666677778888'];

const SAME: Array<[name: string, before: string, after: string]> = [
  ['the same bytes', page('<p>One</p>'), page('<p>One</p>')],
  ['a form token', TOKEN('a81fe09bc2d34e5f6071'), TOKEN('0c9d8e7f6a5b4c3d2e1f')],
  ['a token in a meta tag', page('', '<meta name="csrf-token" content="abc">'), page('', '<meta name="csrf-token" content="xyz">')],
  ['a nonce', page('<script nonce="abc123">var a;</script>'), page('<script nonce="xyz789">var a;</script>')],
  ['an address hidden with another key', mail('shop@lamps.test', 0x46), mail('shop@lamps.test', 0x77)],
];

/** Edits that `seomator diff --html` may leave out as noise, and a check may answer to */
const CHANGED: Array<[name: string, before: string, after: string]> = [
  ['a word', page('<p>One lamp</p>'), page('<p>Two lamps</p>')],
  ['a paragraph more', page('<p>One</p>'), page('<p>One</p><p>Two</p>')],
  ['an attribute', page('<img src="/a.png" alt="A lamp">'), page('<img src="/a.png" alt="">')],
  ['a key put in a script', script('var c={"access_token":""}'), script('var c={"access_token":"Ab1Cd2Ef3Gh4Ij5Kl6Mn7"}')],
  ['a key swapped for another in a script', script('var k="Ab1Cd2Ef3Gh4Ij5Kl6Mn7"'), script('var k="Zb1Cd2Ef3Gh4Ij5Kl6Mn7"')],
  ['a nonce named in a script', script('var nonce="abc123"'), script('var nonce="xyz789"')],
  ['a nonce attribute written in a script', script('var t=\'<i nonce="abc123">\''), script('var t=\'<i nonce="xyz789">\'')],
  ['an id in the title', page('').replace('Lamps', UUID), page('').replace('Lamps', OTHER)],
  ['a long hex number in the text', page('<p>3f2a9c8b7d6e5f401234</p>'), page('<p>99aa88bb77cc66dd5511</p>')],
  ['an integrity that is repaired', page('<script src="/a.js" integrity="sha256-broken"></script>'), page('<script src="/a.js" integrity="sha256-worked"></script>')],
  ['a longer nonce, since rules read sizes', page('<script nonce="abc">var a;</script>'), page('<script nonce="abcdef">var a;</script>')],
  ['spaces', page('<p>One</p>'), page('<p>One</p>   ')],
  ['a visible field with a token\'s name', page('<input name="csrf" value="a">'), page('<input name="csrf" value="b">')],
  ['a hidden field with another name', page('<input type="hidden" name="plan" value="a">'), page('<input type="hidden" name="plan" value="b">')],
  ['another hidden address', mail('shop@lamps.test', 0x46), mail('help@lamps.test', 0x77)],
  ['the version of a picture', page('<img src="/a.png?v=1" alt="A">'), page('<img src="/a.png?v=2" alt="A">')],
  ['class names a build generated', styled('sc-aXbYcZ', 'red'), styled('sc-qWeRtY', 'red')],
  ['a time that moved', page('<p>3 minutes ago</p>'), page('<p>4 minutes ago</p>')],
];

describe('whether two versions are one page', () => {
  it.each(SAME)('is so with %s', (_, before, after) => {
    expect(samePage(before, after)).toBe(true);
    // Whatever is the same here, the diff leaves out too
    expect(diffPages(before, after, { view: 'html' }).changed).toBe(false);
  });

  it.each(CHANGED)('is not so with %s', (_, before, after) => {
    expect(before).not.toBe(after);
    expect(samePage(before, after)).toBe(false);
    expect(samePage(after, before)).toBe(false);
  });
});
