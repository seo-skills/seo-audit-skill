/**
 * Markup the accessibility rules misread on live pages, shortened. Beside each
 * stands the nearest real problem, which must still be found.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaLabelsRule } from './aria-labels.js';
import { autocompleteRule } from './autocomplete.js';
import { buttonNameRule } from './button-name.js';
import { colorContrastRule } from './color-contrast.js';
import { emptyHeadingRule } from './empty-heading.js';
import { focusVisibleRule } from './focus-visible.js';
import { headingOrderRule } from './heading-order.js';
import { identicalLinksPurposeRule } from './identical-links-purpose.js';
import { labelNameMismatchRule } from './label-name-mismatch.js';
import { landmarkRegionsRule } from './landmark-regions.js';
import { linkTextRule } from './link-text.js';
import { redundantAltRule } from './redundant-alt.js';
import { skipLinkRule } from './skip-link.js';
import { svgImgAltRule } from './svg-img-alt.js';
import { tableCaptionRule } from './table-caption.js';
import { videoCaptionsRule } from './video-captions.js';
import { anchorTextRule } from '../links/anchor-text.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp, url?: string];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message, url) => {
    const result = await rule.run(createTestContext(html, url ? { url } : {}));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message).toMatch(message);
  });

const detailsOf = async (rule: AuditRule, html: string) => (await rule.run(createTestContext(html))).details as Record<string, unknown>;

/** A lazy image and the copy of it that stands in <noscript> */
const lazy = (alt: string, file: string) => `<img alt="${alt}" src="data:,"><noscript><img alt="${alt}" src="/${file}"></noscript>`;

describe('names without what <noscript> holds', () => {
  check([
    ['two badges with one name', identicalLinksPurposeRule, `<a href="https://a.test/r">4.8 / 5 ${lazy('badge', 'a.svg')}</a><a href="https://b.test/r">4.8 / 5 ${lazy('badge', 'b.svg')}</a>`, 'warn', /\(2 targets\)/],
    ['two badges named by their images', identicalLinksPurposeRule, `<a href="https://a.test/r">${lazy('Site A', 'a.svg')}</a><a href="https://b.test/r">${lazy('Site B', 'b.svg')}</a>`, 'pass'],
    ['a linked image without alt', ariaLabelsRule, `<a href="/story">${lazy('', 'story.jpg')}</a>`, 'warn', /^Found 1 /],
    ['a linked image with alt', ariaLabelsRule, `<a href="/story">${lazy('Our story', 'story.jpg')}</a>`, 'pass'],
    ['a button around an image without alt', buttonNameRule, `<button>${lazy('', 'x.svg')}</button>`, 'warn'],
  ]);

  it('reads the alt of a lazy image as its anchor text', async () => {
    const link = { href: 'https://example.com/story', text: '', isInternal: true, isNoFollow: false };
    const result = await anchorTextRule.run(createTestContext(`<a href="/story">${lazy('Our story', 's.jpg')}</a>`, { links: [link] }));
    expect(result.message).toBe('The 1 link has descriptive anchor text');
  });
});

describe('generic words that fit their link', () => {
  const pager = (word: string) => `<nav><a href="/themes?size=l&page=2">2</a><a href="/themes?page=2&size=l">${word}</a></nav>`;
  check([
    ['the page of a component called Link', linkTextRule, '<a href="/prop-types/link">Link</a>', 'pass'],
    ['a link called Link to another page', linkTextRule, '<a href="/prop-types/list">Link</a>', 'warn'],
    ['"Details" of two things', linkTextRule, '<a href="/a/details">Details</a><a href="/b/details">Details</a>', 'warn', /^Found 2 /],
    ['"More" on a page called more', linkTextRule, '<a href="/more">More</a>', 'warn'],
    ['"Read more" on a page called read-more', linkTextRule, '<a href="/read-more">Read more</a>', 'warn'],
    ['the next page of a list', linkTextRule, pager('Weiter'), 'pass', undefined, 'https://example.com/themes?size=l'],
    ['the first page, from the second', linkTextRule, '<a href="/blog/">Continue</a>', 'pass', undefined, 'https://example.com/blog/page/2/'],
    ['the second page of another list', linkTextRule, pager('Weiter'), 'warn', undefined, 'https://example.com/apps?size=l'],
    ['a post whose address is a number', linkTextRule, '<a href="/?p=12">Read more</a>', 'warn'],
    ['a generic text, as it is written', linkTextRule, '<a href="/contact">Daha Fazla Bilgi</a>', 'warn'],
  ]);

  it('quotes a text as the page writes it', async () => {
    expect((await detailsOf(linkTextRule, '<a href="/contact">Daha Fazla Bilgi</a>')).issues).toEqual(['"Daha Fazla Bilgi" - Generic link text - not descriptive']);
  });

  it('agrees with links-anchor-text', async () => {
    const link = (path: string) => ({ href: `https://example.com${path}`, text: 'Link', isInternal: true, isNoFollow: false });
    const run = async (path: string) => anchorTextRule.run(createTestContext(`<a href="${path}">Link</a>`, { links: [link(path)] }));
    expect((await run('/prop-types/link')).status).toBe('pass');
    expect((await run('/prop-types/list')).status).toBe('not-measured');
  });
});

describe('two addresses of one destination', () => {
  check([
    ['an address that names where the click came from', identicalLinksPurposeRule, '<a href="/apps/7?ref=RECOMMENDED">Cargo</a><a href="/apps/7">Cargo</a>', 'pass'],
    ['that parameter beside another difference', identicalLinksPurposeRule, '<a href="/apps/7?ref=RECOMMENDED">Cargo</a><a href="/apps/8">Cargo</a>', 'warn', /"Cargo" \(2 targets\)/],
    ['one number written two ways', identicalLinksPurposeRule, '<a href="tel:08501112233">Call us</a><a href="tel:0850 111 22-33">Call us</a>', 'pass'],
    ['two numbers', identicalLinksPurposeRule, '<a href="tel:08501112233">Call us</a><a href="tel:08501112234">Call us</a>', 'warn'],
    ['http and https', identicalLinksPurposeRule, '<a href="http://shop.test/a">Shop</a><a href="https://shop.test/a/">Shop</a>', 'pass'],
    ['a query written with %20 beside one a parameter was taken from', identicalLinksPurposeRule, '<a href="/s?q=a%20b">Red shoes</a><a href="/s?q=a%20b&utm_source=x">Red shoes</a>', 'pass'],
    ['a name with a Turkish capital', identicalLinksPurposeRule, '<a href="/a">E-İhracat</a><a href="/b">E-İhracat</a>', 'warn', /"E-İhracat" \(2 targets\)/],
    ['one name in two cases', identicalLinksPurposeRule, '<a href="/a">Read more</a><a href="/b">READ MORE…</a>', 'warn', /"Read more" \(2 targets\)/],
  ]);

  it('lists the addresses as the page writes them', async () => {
    const { ambiguous } = await detailsOf(identicalLinksPurposeRule, '<a href="http://shop.test/a?ref=x">Shop</a><a href="/b">Shop</a>');
    expect(ambiguous).toEqual([{ text: 'Shop', destinations: ['http://shop.test/a?ref=x', 'https://example.com/b'], count: 2 }]);
  });
});

describe('a sidebar inside <main>', () => {
  const links = (count: number) => Array.from({ length: count }, (_, i) => `<a href="/k/${i}">Page ${i}</a>`).join('');
  check([
    ['many links before the heading', skipLinkRule, `<main><aside>${links(40)}</aside><h1>Components</h1></main>`, 'warn'],
    ['few links before the heading', skipLinkRule, `<main><aside>${links(15)}</aside><h1>Components</h1></main>`, 'pass'],
    ['a sidebar after the heading', skipLinkRule, `<main><h1>Components</h1><aside>${links(40)}</aside></main>`, 'pass'],
    ['content links before a late heading', skipLinkRule, `<main><aside>${links(3)}</aside><div>${links(40)}</div><h1>About</h1></main>`, 'pass'],
  ]);

  it('does not send the skip link to the start of that <main>', async () => {
    const { recommendation } = await detailsOf(skipLinkRule, `<main><aside>${links(40)}</aside><h1>Components</h1></main>`);
    expect(recommendation).toContain('past the navigation inside your <main>');
  });
});

describe('sound and video', () => {
  check([
    ['a recording a visitor plays', videoCaptionsRule, '<figure><audio controls src="/a.mp3"></audio></figure>', 'warn', /^1 audio player without a transcript, needed unless it repeats the page's text$/],
    ['a recording with a transcript', videoCaptionsRule, '<p><audio controls src="/a.mp3"></audio><a href="/a-transcript">Transcript</a></p>', 'pass'],
    ['a sound of the interface', videoCaptionsRule, '<audio><source src="/bell.mp3"></audio>', 'pass', /^No video or audio player found/],
    ['a muted loop that can be paused', videoCaptionsRule, '<video src="/a.mp4" controls autoplay muted loop></video>', 'pass'],
    ['a muted video a visitor starts', videoCaptionsRule, '<video src="/a.mp4" controls muted></video>', 'fail', /^1 video element missing captions$/],
    ['a video and a recording', videoCaptionsRule, '<video src="/a.mp4" controls></video><audio controls src="/a.mp3"></audio>', 'fail', /^1 video element missing captions; 1 audio player without/],
    ['an embed from the domain without cookies', videoCaptionsRule, '<iframe src="https://www.youtube-nocookie.com/embed/x"></iframe>', 'not-measured', /^1 embedded player/],
  ]);
});

describe('what a button shows beside its label', () => {
  check([
    ['a shortcut in <kbd>', labelNameMismatchRule, '<button aria-label="Find a part"><span>Find a part</span><kbd>⌘K</kbd></button>', 'pass'],
    ['a shortcut in plain text', labelNameMismatchRule, '<button aria-label="Search..."><span>Search...</span><span>⌘<!-- -->K</span></button>', 'pass'],
    ['a shortcut in words', labelNameMismatchRule, '<button aria-label="Search">Search <span>Ctrl K</span></button>', 'pass'],
    ['a button that shows a key alone', labelNameMismatchRule, '<button aria-label="Close"><kbd>esc</kbd></button>', 'warn'],
    ['that button in a closed dialog', labelNameMismatchRule, '<dialog><button aria-label="Close"><kbd>esc</kbd></button></dialog>', 'pass'],
    ['another label beside a shortcut', labelNameMismatchRule, '<button aria-label="Find">Search <kbd>⌘K</kbd></button>', 'warn'],
    ['a label that only looks like a shortcut', labelNameMismatchRule, '<button aria-label="Choose">Option 1</button>', 'warn'],
    ['a word in two elements', labelNameMismatchRule, '<button aria-label="Save"><b>S</b>ave</button>', 'pass'],
  ]);

  it('writes a space between two elements', async () => {
    const { mismatched } = await detailsOf(labelNameMismatchRule, '<a href="/r" aria-label="Reviews"><span>4.5</span><span>141 reviews</span></a>');
    expect(mismatched).toEqual([{ tag: 'a', visible: '4.5 141 reviews', accessible: 'Reviews' }]);
  });
});

describe('advice that fits the page', () => {
  const page = (nav: string) => `<header></header>${nav}<main></main><footer></footer>`;

  it('asks for labels where only the labels of the navs are missing', async () => {
    const { recommendation } = await detailsOf(landmarkRegionsRule, page('<nav></nav><nav></nav>'));
    expect(recommendation).toBe('Give each <nav> its own aria-label, so a screen reader can tell them apart');
  });

  it('asks for the regions where one is missing', async () => {
    const { recommendation } = await detailsOf(landmarkRegionsRule, page(''));
    expect(recommendation).toBe('Add landmark regions for better screen reader navigation');
  });

  it('says whose data an autocomplete token is for', async () => {
    const result = await autocompleteRule.run(createTestContext('<input type="tel" name="sms">'));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/needed where it asks for the visitor's own data$/);
  });
});

describe('one field whose outline two rules remove', () => {
  const css = '<style>.field{outline:none}.field:focus{outline:none}</style>';
  check([
    ['the field alone', focusVisibleRule, `${css}<input class="field">`, 'warn', /^Found 1 /],
    ['another control beside it', focusVisibleRule, `${css}<style>.btn{outline:0}</style><input class="field"><button class="btn">Go</button>`, 'warn', /^Found 2 /],
  ]);

  it('counts the other controls alone', async () => {
    const { issues } = await detailsOf(focusVisibleRule, `${css}<style>.btn{outline:0}</style><input class="field"><button class="btn">Go</button>`);
    expect((issues as string[])[1]).toMatch(/^\.btn takes the focus outline from 1 control,/);
  });
});

describe('headings nothing reads out', () => {
  check([
    ['text for the eye alone', emptyHeadingRule, '<h1>Help</h1><h2><span aria-hidden="true">Welcome</span></h2>', 'fail'],
    ['a joiner and nothing else', emptyHeadingRule, '<h1>Help</h1><h2>\u200d</h2>', 'fail'],
    ['that text beside a labelled image', emptyHeadingRule, '<h1>Help</h1><h2><span aria-hidden="true">W</span><img src="/w.png" alt="Welcome"></h2>', 'pass'],
    ['that text under a label', emptyHeadingRule, '<h1>Help</h1><h2 aria-label="Welcome"><span aria-hidden="true">W</span></h2>', 'pass'],
    ['an H1 without a word, which core-h1-present judges', emptyHeadingRule, '<h1></h1>', 'not-measured'],
    ['an H1 whose words core-h1-present does count', emptyHeadingRule, '<h1><span aria-hidden="true">Welcome</span></h1>', 'fail'],
  ]);
});

describe('light grey text and what is behind it', () => {
  const on = (block: string, p = '') => `<div style="${block}"><p ${p} style="color:#c9c9d1">Eight credits</p></div>`;
  check([
    ['a dark block', colorContrastRule, on('background-color:#111113'), 'not-measured'],
    ['a white block', colorContrastRule, on('background:#fff'), 'warn', /^Found 1 /],
    ['a dark block, and a class that may set another colour', colorContrastRule, on('background:#111', 'class="note"'), 'warn'],
    ['a dark page behind a white block', colorContrastRule, `<div style="background:#111">${on('background:#fff')}</div>`, 'warn'],
    ['a dark block behind a see-through one', colorContrastRule, `<div style="background:#111">${on('background:transparent')}</div>`, 'not-measured'],
    ['a block nothing says the colour of', colorContrastRule, on('padding:4px'), 'warn'],
    ['text on a gradient', colorContrastRule, '<div style="background-image:linear-gradient(90deg, #159E91 0%, rgba(21, 158, 145, 0.92) 35%)">Sale</div>', 'not-measured'],
    ['text on an image', colorContrastRule, '<div style="background-image:url(/a.jpg)">Sale</div>', 'warn'],
    ['text on a gradient over an image', colorContrastRule, '<div style="background-image:linear-gradient(red, blue), url(/a.jpg)">Sale</div>', 'warn'],
  ]);
});

describe('tables with a name', () => {
  const table = (attributes: string) => `<h2 id="t">Invoices</h2><table ${attributes}><tr><th>No</th><th>Sum</th></tr><tr><td>1</td><td>10</td></tr></table>`;
  check([
    ['aria-label', tableCaptionRule, table('aria-label="Invoices"'), 'pass'],
    ['aria-labelledby', tableCaptionRule, table('aria-labelledby="t"'), 'pass'],
    ['aria-labelledby to nothing', tableCaptionRule, table('aria-labelledby="gone"'), 'warn'],
    ['an empty aria-label', tableCaptionRule, table('aria-label=" "'), 'warn'],
  ]);
});

describe('parts a screen reader does not meet', () => {
  check([
    ['a drawing that is not shown', svgImgAltRule, '<svg role="img" style="display:none;width:130px"><path d="M0 0"/></svg>', 'pass'],
    ['a label read once', redundantAltRule, '<a href="/t"><img src="/t.webp" alt="Mono"><span aria-hidden="true">Mono</span></a>', 'pass'],
    ['a label read twice', redundantAltRule, '<a href="/t"><img src="/t.webp" alt="Mono"><span>Mono</span></a>', 'warn'],
    ['a heading in a closed dialog', headingOrderRule, '<h1>Jobs</h1><h2>Open roles</h2><div class="modal hidden" role="dialog"><h4>Engineer</h4></div>', 'pass'],
    ['a heading some screens show', headingOrderRule, '<h1>Jobs</h1><div class="hidden md:block"><h4>Engineer</h4></div>', 'warn'],
  ]);
});
