/** What gives a control, a link or a heading its name, and what only looks like one */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaLabelsRule } from './aria-labels.js';
import { autocompleteRule } from './autocomplete.js';
import { buttonNameRule } from './button-name.js';
import { emptyHeadingRule } from './empty-heading.js';
import { formLabelsRule } from './form-labels.js';
import { formMultipleLabelsRule } from './form-multiple-labels.js';
import { identicalLinksPurposeRule } from './identical-links-purpose.js';
import { labelNameMismatchRule } from './label-name-mismatch.js';
import { linkTextRule } from './link-text.js';
import { redundantAltRule } from './redundant-alt.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message + JSON.stringify(result.details)).toMatch(message);
  });

describe('the visible label and the name', () => {
  const button = (attributes: string, inside: string) => `<button ${attributes}>${inside}</button>`;
  /** Classes that show which framework the page is built with */
  const framework = '<link rel="stylesheet" href="/a.css"><div class="flex items-center justify-between px-4 md:px-8 lg:gap-6 text-sm">Menu</div>';
  check([
    ['a list box shows its value', labelNameMismatchRule, button('role="combobox" aria-label="Language"', 'English'), 'pass'],
    ['a button does not', labelNameMismatchRule, button('aria-label="Language"', 'English'), 'warn'],
    ['one kept from a screen reader', labelNameMismatchRule, `<div aria-hidden="true">${button('aria-label="Language"', 'English')}</div>`, 'pass'],
    ['aria-labelledby wins over aria-label', labelNameMismatchRule, `<h3 id="t">Annual report</h3>${button('aria-label="Open" aria-labelledby="t"', 'Annual report')}`, 'pass'],
    ['a name that leaves the text out', labelNameMismatchRule, `<h3 id="t">Details</h3>${button('aria-label="Annual report" aria-labelledby="t"', 'Annual report')}`, 'warn'],
    ['a text for each screen', labelNameMismatchRule, framework + button('aria-label="See all stories"', '<span class="md:hidden">See all</span><span class="hidden md:inline">See all stories</span>'), 'pass'],
    ['a text for a phone the name lacks', labelNameMismatchRule, framework + button('aria-label="See all stories"', '<span class="md:hidden">More</span><span class="hidden md:inline">See all stories</span>'), 'warn'],
    ['a caption written twice', labelNameMismatchRule, button('aria-label="Our team"', '<span>Our team</span> <span>Our team</span>'), 'pass'],
    ['a rating and a count alike', labelNameMismatchRule, button('aria-label="5 out of 5 stars"', '<b>5</b> <i>(5)</i>'), 'warn'],
    ['a page number in Japanese', labelNameMismatchRule, button('aria-label="2ページ"', '2'), 'pass'],
    ['another page number', labelNameMismatchRule, button('aria-label="11ページ"', '1'), 'warn'],
  ]);
});

describe('a text a framework writes', () => {
  check([
    ['on a button', buttonNameRule, '<button v-text="label"></button>', 'not-measured', /script writes/],
    ['beside a button without a name', buttonNameRule, '<button v-text="label"></button><button></button>', 'warn', /1 of|1 button/],
    ['on a link', ariaLabelsRule, '<a href="/a"><span x-text="name"></span></a>', 'not-measured', /script writes/],
    ['beside a link without a name', ariaLabelsRule, '<a href="/a"><span x-text="name"></span></a><a href="/b"></a>', 'warn'],
    ['in a heading', emptyHeadingRule, '<h1>A</h1><h2 v-html="title"></h2>', 'not-measured', /script writes/],
    ['in a label', formLabelsRule, '<label for="a" x-text="name"></label><input id="a">', 'not-measured', /script writes/],
    ['an empty label', formLabelsRule, '<label for="a"></label><input id="a">', 'fail'],
  ]);

  it('is read where the script has run', async () => {
    const html = '<h1>A</h1><h2 v-html="title"></h2>';
    const at = (text: string) => ({ ...createTestContext(html), rendered$: createTestContext(`<h1>A</h1><h2 v-html="title">${text}</h2>`).$ });
    expect((await emptyHeadingRule.run(at('News'))).status).toBe('pass');
    expect((await emptyHeadingRule.run(at(''))).status).toBe('fail');
  });
});

describe('the name of a button', () => {
  check([
    ['the title of its picture', buttonNameRule, '<button><img src="/x.svg" title="Search"></button>', 'pass'],
    ['a picture that says it is decoration', buttonNameRule, '<button><img src="/x.svg" alt="" title="Search"></button>', 'warn'],
  ]);
});

describe('form fields', () => {
  check([
    ['one the page does not draw', formLabelsRule, '<style>.trap{display:none}</style><input class="trap" name="website">', 'pass'],
    ['one that is only see-through', formLabelsRule, '<style>.box{opacity:0}</style><input class="box" type="checkbox">', 'fail'],
    ['two labels for one field', formMultipleLabelsRule, '<label for="a">Name</label><label for="a">First name</label><input id="a">', 'warn'],
    ['two fields that share an id, a label each', formMultipleLabelsRule, '<label for="a">Name</label><input id="a"><label for="a">City</label><input id="a">', 'pass'],
    ['an account on a sign-in form', autocompleteRule, '<input type="email" name="email" autocomplete="username">', 'pass'],
    ['a trap for bots', autocompleteRule, '<div style="display:none"><input type="email" name="email"></div>', 'pass'],
    ['a field without a token', autocompleteRule, '<input type="email" name="email">', 'warn'],
    ['username on a telephone field', autocompleteRule, '<input type="tel" name="tel" autocomplete="username">', 'warn'],
  ]);
});

describe('links', () => {
  check([
    ['a label that says no more than the text', linkTextRule, '<a href="/guide" aria-label="Read more">Read more</a>', 'warn', /Read more/i],
    ['a label that does', linkTextRule, '<a href="/guide" aria-label="Read more about pricing">Read more</a>', 'pass'],
    ['one kept from a screen reader', linkTextRule, '<div aria-hidden="true"><a href="/guide">Read more</a></div>', 'pass'],
    ['one in a window that opens', linkTextRule, '<div class="modal" role="dialog" aria-hidden="true"><a href="/guide">Read more</a></div>', 'warn'],
    ['one in an answer that opens', linkTextRule, '<button aria-controls="a1">When?</button><div id="a1" hidden><a href="/guide">Read more</a></div>', 'warn'],
    ['one in the fallback of a player', linkTextRule, '<video src="/a.mp4"><a href="/a.mp4">here</a></video>', 'pass'],
    ['the name of the section it leads to', linkTextRule, '<a href="/languages#go">Go</a>', 'pass'],
    ['a download that is one', linkTextRule, '<a href="/dl">Download</a>', 'pass'],
    ['the page of all downloads', linkTextRule, '<a href="/downloads/">Download</a>', 'pass'],
    ['a file to download', linkTextRule, '<a href="/files/a.zip">Download</a>', 'warn'],
    ['two pages of downloads', linkTextRule, '<a href="/downloads">Download</a><a href="/beta/downloads">Download</a>', 'warn'],
    ['the same text twice, to one site with and without www', identicalLinksPurposeRule, '<a href="https://shop.test/a">Our shop</a><a href="https://www.shop.test/a">Our shop</a>', 'pass'],
    ['the same text to two places', identicalLinksPurposeRule, '<a href="https://shop.test/a">Our shop</a><a href="https://shop.test/b">Our shop</a>', 'warn'],
    ['one of them where nothing opens it', identicalLinksPurposeRule, '<a href="/a">Our shop</a><div style="display:none"><a href="/b">Our shop</a></div>', 'pass'],
    ['one of them in a menu a button opens', identicalLinksPurposeRule, '<a href="/a">Our shop</a><button aria-controls="m1">Menu</button><div id="m1" hidden><a href="/b">Our shop</a></div>', 'warn'],
    ["a script's button of that name", identicalLinksPurposeRule, '<a href="/a">Our shop</a><a href="javascript:void(0)">Our shop</a>', 'pass'],
    ['a picture nobody hears', redundantAltRule, '<a href="/a"><span aria-hidden="true"><img src="/a.png" alt="Our shop"></span>Our shop</a>', 'pass'],
    ['a picture that repeats the text', redundantAltRule, '<a href="/a"><img src="/a.png" alt="Our shop">Our shop</a>', 'warn'],
  ]);
});
