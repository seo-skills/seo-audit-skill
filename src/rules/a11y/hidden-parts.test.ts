/**
 * Markup of sites the rules were not written on, shortened: parts a script
 * opens and closes, icon fonts, and headings and fields that are none or look
 * like none. Beside each stands the nearest real problem.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaHiddenFocusableRule } from './aria-hidden-focusable.js';
import { ariaLabelsRule } from './aria-labels.js';
import { buttonNameRule } from './button-name.js';
import { colorContrastRule } from './color-contrast.js';
import { emptyHeadingRule } from './empty-heading.js';
import { focusVisibleRule } from './focus-visible.js';
import { headingOrderRule } from './heading-order.js';
import { formMultipleLabelsRule } from './form-multiple-labels.js';
import { identicalLinksPurposeRule } from './identical-links-purpose.js';
import { labelNameMismatchRule } from './label-name-mismatch.js';
import { listStructureRule } from './list-structure.js';
import { linkTextRule } from './link-text.js';
import { redundantAltRule } from './redundant-alt.js';
import { skipLinkRule } from './skip-link.js';
import { tableHeadersRule } from './table-headers.js';

const run = async (rule: AuditRule, html: string) => rule.run(createTestContext(html));

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const CASES: Case[] = [
  ['a closed lightbox', ariaHiddenFocusableRule, '<div id="photoswipe-fullscreen-dialog" class="pswp" tabindex="-1" role="dialog" aria-modal="true" aria-hidden="true"><button class="pswp__button" aria-label="Close (Esc)"></button></div>', 'not-measured'],
  ['a closed tooltip', ariaHiddenFocusableRule, '<div role="tooltip" aria-hidden="true" class="pub__shoppable-image__tooltip"><a href="/p/lamp">Lamp</a></div>', 'not-measured'],
  ['a closed accordion panel', ariaHiddenFocusableRule, '<div class="pub__collapsible--closed" aria-hidden="true" role="region" aria-labelledby="t"><div><a href="/terms">Terms</a></div></div>', 'not-measured'],
  ['a heading anchor that is itself hidden', ariaHiddenFocusableRule, '<h2>Syntax<a href="#syntax" aria-hidden="true" class="aal_anchor">#</a></h2>', 'not-measured'],
  ['a slide hidden with its link', ariaHiddenFocusableRule, '<div class="slide" aria-hidden="true"><a href="/sale">Sale</a></div>', 'fail'],
  ['a slide hidden beside a closed dialog', ariaHiddenFocusableRule, '<div role="dialog" aria-hidden="true"><button>Close</button></div><div aria-hidden="true"><a href="/sale">Sale</a></div>', 'fail', /^1 aria-hidden problem/],
  ['a hidden wrapper the browser does not show', ariaHiddenFocusableRule, '<div aria-hidden="true" style="display:none"><a href="/sale">Sale</a></div>', 'pass'],

  ['a level of a sidebar menu its button says is closed', ariaHiddenFocusableRule, '<button aria-expanded="false" aria-controls="acc">Data</button><ul id="acc" class="is-collapsed" aria-hidden="true"><li><a href="/data">Data</a></li></ul>', 'not-measured'],
  ['the same level under a button that says it is open', ariaHiddenFocusableRule, '<button aria-expanded="true" aria-controls="acc">Data</button><ul id="acc" aria-hidden="true"><li><a href="/data">Data</a></li></ul>', 'fail'],

  ['a hook of a donation widget the browser does not show', ariaLabelsRule, '<a href="#XWVXNQGG" style="display: none"></a>', 'pass'],
  ['an empty link the browser shows', ariaLabelsRule, '<li><a href="#"></a><a href="/data">Data</a></li>', 'warn'],
  ['a link whose only word draws an icon', ariaLabelsRule, '<a href="/tutorials/2"><button><docs-icon aria-hidden="true">chevron_right</docs-icon></button></a>', 'warn'],
  ['a link with an icon and a word', ariaLabelsRule, '<a href="/tutorials/2">Next <docs-icon aria-hidden="true">chevron_right</docs-icon></a>', 'pass'],
  ['a code editor without a name', ariaLabelsRule, '<div class="cm-content" role="textbox" contenteditable="true" aria-multiline="true"><div class="cm-line">import</div></div>', 'warn'],
  ['a code editor with a name', ariaLabelsRule, '<div class="cm-content" role="textbox" contenteditable="true" aria-label="Code editor"><div class="cm-line">import</div></div>', 'pass'],
  ['a native search field, which a11y-form-labels judges', ariaLabelsRule, '<input role="searchbox" type="search">', 'pass'],

  ['a button whose only word draws an icon', buttonNameRule, '<button><i class="material-icons" aria-hidden="true">close</i></button>', 'warn'],
  ['a button with an icon and a word', buttonNameRule, '<button><i class="material-icons" aria-hidden="true">close</i> Kapat</button>', 'pass'],
  ['more unnamed buttons than are listed', buttonNameRule, '<button><svg></svg></button>'.repeat(12), 'warn', /^12 buttons have/],

  ['an h3 that only borrows the look', headingOrderRule, '<h1>Ideas</h1><h3 role="presentation">Browse</h3><h2>Rooms</h2>', 'pass'],
  ['an h4 in a closed panel', headingOrderRule, '<h1>Duvet</h1><div aria-hidden="true"><h4>Care</h4></div><h2>Reviews</h2>', 'pass'],
  ['an h4 after the h1', headingOrderRule, '<h1>Duvet</h1><h4>Care</h4>', 'warn', /1 heading hierarchy issue/],
  ['a level a role gives', headingOrderRule, '<h1>Duvet</h1><div role="heading" aria-level="2">Details</div><h3>Care</h3>', 'pass'],

  ['an empty h1 in a shop archive', emptyHeadingRule, '<h1 class="woocommerce-products-header__title page-title"></h1><h2>Bulbasaur</h2>', 'not-measured', /core-h1-present/],
  ['an empty h2', emptyHeadingRule, '<h1>Shop</h1><h2></h2>', 'fail'],

  ['a focus rule for a header nobody reaches', focusVisibleRule, '<style>.card-header:focus{outline:none}</style><header class="card-header">DatePipe</header>', 'pass'],
  ['the same rule on a header Tab reaches', focusVisibleRule, '<style>.card-header:focus{outline:none}</style><header class="card-header" tabindex="0">DatePipe</header>', 'warn'],
  ['the same rule on a page without the header', focusVisibleRule, '<style>.card-header:focus{outline:none}</style><p>Text</p>', 'not-measured'],

  ['a tab that draws its focus on a part of itself', focusVisibleRule, '<style>.mdc-tab{outline:none}.mdc-tab .mdc-tab__ripple:not(.up):focus::before,.mdc-tab .mdc-tab__ripple.up--background-focused::before{transition-duration:75ms;opacity:.12}</style><button class="mdc-tab">News<span class="mdc-tab__ripple"></span></button>', 'pass'],
  ['a tab without such a part', focusVisibleRule, '<style>.mdc-tab{outline:none}.mdc-tab .mdc-tab__ripple::before{opacity:.12}</style><button class="mdc-tab">News</button>', 'warn'],
  ['a tab whose focus only shows a tooltip', focusVisibleRule, '<style>.mdc-tab{outline:none}.mdc-tab .tip.focused{opacity:1}</style><button class="mdc-tab">News<span class="tip">New</span></button>', 'warn'],

  ['inline colours that show no problem', colorContrastRule, '<p style="color:#222">Text</p>', 'not-measured'],
  ['light grey text', colorContrastRule, '<p style="color:#bbb">Text</p>', 'warn'],

  ['two different alts in Arabic', redundantAltRule, '<a href="/a"><img src="/a.jpg" alt="صورة طبيب">أخبار الصحة</a>', 'pass'],
  ['the same words in Arabic', redundantAltRule, '<a href="/a"><img src="/a.jpg" alt="أخبار الصحة">أخبار الصحة</a>', 'warn'],
  ['Turkish words that differ in one letter', redundantAltRule, '<a href="/a"><img src="/a.jpg" alt="Kır evi">Kar evi</a>', 'pass'],

  ['a skip link to another address', skipLinkRule, '<a class="skip-link" href="page/1/index.html#content">Skip to content</a><nav><a href="/">Home</a></nav><main id="content">Text</main>', 'warn', /"Skip to content" \(page\/1\/index\.html#content\) does not lead/],

  ['the tag named pdf', linkTextRule, '<div class="tags"><a href="https://example.com/tag/pdf/">pdf</a></div>', 'pass'],
  ['a file linked as pdf', linkTextRule, '<a href="/files/report-2026.pdf">PDF</a>', 'warn'],
];

describe('markup of sites the rules were not written on', () => {
  it.each(CASES)('%s', async (_what, rule, html, status, message) => {
    const result = await run(rule, html);
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message).toMatch(message);
  });
});

const EMBED = '<script async src="https://iframely.net/embed.js"></script>';
const HIDDEN_CSS = '<style>.hidden{display:none!important}</style>';
const search = (label: string, word: string, close: string) =>
  `<button aria-label="${label}" aria-expanded="false"><span class="search-label">${word}</span><span class="close-btn"><span class="visually-hidden">${close}</span></span></button>`;
const LABELS = '<label for="more">Show more</label><label for="more">Show less</label>';
const bank = (rows: number) => `<table border="1"><tbody>${'<tr><td>IBAN TR34</td></tr>'.repeat(rows)}</tbody></table>`;
const links = (count: number) => Array.from({ length: count }, (_, i) => `<div class="menu-item"><a href="/k/${i}">Kategori ${i}</a></div>`).join('');

const SECOND_ROUND: Case[] = [
  ['a closed Bootstrap modal', ariaHiddenFocusableRule, '<div class="modal fade" id="modal3" tabindex="-1" aria-hidden="true"><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>', 'not-measured'],
  ['a slide a script gave a tabindex', ariaHiddenFocusableRule, '<div class="slick-slide" tabindex="-1" aria-hidden="true"><a href="/sale">Sale</a></div>', 'fail'],
  ["an advert box the page's own CSS hides", ariaHiddenFocusableRule, `${HIDDEN_CSS}<div aria-hidden="true" class="partners hidden"><a href="/ad">Ad</a></div>`, 'pass'],
  ['the same box without that CSS', ariaHiddenFocusableRule, '<div aria-hidden="true" class="partners hidden"><a href="/ad">Ad</a></div>', 'not-measured'],
  ['a box hidden on phones alone', ariaHiddenFocusableRule, '<div aria-hidden="true" class="hidden md:block"><a href="/ad">Ad</a></div>', 'fail'],

  ['a hidden link that proves an account', ariaLabelsRule, '<a rel="me" href="https://mastodon.social/@smashingmag" class="hidden"></a>', 'pass'],
  ['an empty link wide screens show', ariaLabelsRule, '<a href="/account" class="hidden md:flex"></a>', 'warn'],
  ['a link an embed script replaces', ariaLabelsRule, `<a href="https://bsky.app/post/3n" data-iframely-url="https://iframely.net/api/iframe?url=x"></a>${EMBED}`, 'pass'],
  ['the same link without the script', ariaLabelsRule, '<a href="https://bsky.app/post/3n" data-iframely-url="https://iframely.net/api/iframe?url=x"></a>', 'warn'],
  ['an empty share link beside that script', ariaLabelsRule, `<a href="https://x.com/share" class="share" data-url="https://example.com/post"></a>${EMBED}`, 'warn'],

  ['a heading around a labelled logo link', emptyHeadingRule, '<h1>Ads</h1><h2><a href="/ads/" aria-label="Mozilla Ads"><svg></svg></a></h2>', 'pass'],
  ['a heading around an unlabelled icon', emptyHeadingRule, '<h1>Ads</h1><h2><a href="/ads/"><svg></svg></a></h2>', 'fail'],

  ['two labels of a hidden checkbox', formMultipleLabelsRule, `<input id="more" type="checkbox" hidden>${LABELS}`, 'pass'],
  ['two labels of a checkbox people meet', formMultipleLabelsRule, `<input id="more" type="checkbox">${LABELS}`, 'warn'],

  ['a word for screen readers beside the visible one', labelNameMismatchRule, search('Toggle search form', 'Search', 'Close'), 'pass'],
  ['a visible word the name leaves out', labelNameMismatchRule, search('Toggle form', 'Search', 'Close'), 'warn'],
  ['Chinese words inside the name', labelNameMismatchRule, `${search('切换搜索框', '搜索', '关闭')}<button aria-label="打开Cookies设置对话框"> Cookies设置 </button>`, 'pass'],
  ['a Chinese word the name leaves out', labelNameMismatchRule, search('切换菜单', '搜索', '关闭'), 'warn'],
  ['part of a word in a script with spaces', labelNameMismatchRule, '<button aria-label="Research">Search</button>', 'warn'],

  ['an entry of a list with another role', listStructureRule, '<ul class="main-nav__primary"><li><a href="/a">Articles</a></li><li role="none" class="nav-item"><button>More</button></li></ul>', 'fail'],
  ['the same entry in a menu', listStructureRule, '<ul role="menubar"><li role="none"><a role="menuitem" href="/a">Articles</a></li></ul>', 'pass'],
  ['a list that says its roles', listStructureRule, '<ul role="list"><li role="listitem">A</li></ul>', 'pass'],

  ['two addresses that differ for analytics', identicalLinksPurposeRule, '<a href="https://f.org/?utm_source=m&amp;utm_campaign=nav">Foundation</a><a href="https://f.org/?utm_source=m&amp;utm_campaign=footer">Foundation</a>', 'pass'],
  ['two addresses that differ in more', identicalLinksPurposeRule, '<a href="https://f.org/?utm_source=m&amp;form=footer">Donate</a><a href="https://f.org/?utm_source=m&amp;form=home">Donate</a>', 'warn'],

  ['boxes of bank details in a layout table', tableHeadersRule, `<table border="0"><tbody><tr><td>${bank(4)}</td><td>${bank(3)}</td></tr></tbody></table>`, 'pass'],
  ['a price table inside a layout table', tableHeadersRule, '<table border="0"><tr><td><table><tr><td>Boy</td><td>Fiyat</td></tr><tr><td>S</td><td>10</td></tr></table></td></tr></table>', 'fail', /^1 table missing/],

  ['a menu built of plain boxes', skipLinkRule, links(40), 'warn'],
  ['a page with few links', skipLinkRule, `<h1>Kitap</h1>${links(4)}`, 'pass'],
  ['an index whose links are its content', skipLinkRule, `<h1>Kategoriler</h1>${links(40)}`, 'pass'],

  ['a link around an image without alt', linkTextRule, '<a href="/app"><img src="/app.png"></a><a href="/kitap">Kitaplar</a>', 'pass', /1 link has no text at all/],
];

describe('markup of four more sites the rules had not met', () => {
  it.each(SECOND_ROUND)('%s', async (_what, rule, html, status, message) => {
    const result = await run(rule, html);
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message).toMatch(message);
  });

  it('two addresses of one page, once the crawl met the redirect', async () => {
    const context = createTestContext('<a href="/category/ux/">UX</a><a href="/categories/ux">UX</a>');
    expect((await identicalLinksPurposeRule.run(context)).status).toBe('warn');
    const at = (path: string) => new URL(path, context.url).href;
    const formStatus = new Map([
      [at('/categories/ux'), { status: 301, location: at('/category/ux/') }],
      [at('/category/ux/'), { status: 200 }],
    ]);
    context.site = { formStatus, normalize: (url: string) => url } as unknown as typeof context.site;
    expect((await identicalLinksPurposeRule.run(context)).status).toBe('pass');
  });
});
