/** What a page keeps closed or has not drawn yet is not its text; what a tab or a script is about to show is */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { formLabelsRule } from '../a11y/form-labels.js';
import { hierarchyRule } from './heading-hierarchy.js';
import { contentUniqueRule } from './heading-unique.js';
import { hiddenTextRule } from './hidden-text.js';
import { mojibakeRule } from './mojibake.js';
import { placeholderTextRule } from './placeholder-text.js';
import { extractMainContent } from './utils/text-extractor.js';

const OWN = 'The kettle boils a litre of water in three minutes and keeps it warm for an hour after that.';
const page = (box: string) => `<html><body><main><h1>Kettles</h1><p>${OWN}</p></main>${box}</body></html>`;
const text = (html: string) => extractMainContent(load(html)).replace(/\s+/g, ' ').trim();

describe("the page's own text", () => {
  it.each([
    ['a popover', '<div popover="manual"><p>Allow notifications from us</p></div>'],
    ['a closed dialog', '<dialog><p>Choose your country first</p></dialog>'],
    ['a hidden role=dialog', '<div role="dialog" hidden><p>Remind me later</p></div>'],
    ['a hidden form', '<div class="feedback"><form hidden><h2>Help us improve</h2><p>What went wrong?</p></form></div>'],
    ['a hidden banner', '<div class="promo-banner" hidden><p>Follow us for more news</p></div>'],
    ['a template a script has not drawn', '<div id="filter" v-cloak>Filter {{ CAT.NAME }} ({{ CAT.COUNT }})</div>'],
    ['a cookie law notice', '<div class="cookie-law-wrapper"><p>We use cookies to run this shop</p></div>'],
  ])('leaves out %s', (_, box) => {
    expect(text(page(box))).toBe(text(page('')));
  });

  it.each([
    ['a closed tab panel', '<div role="tabpanel" hidden><p>Made of steel</p></div>'],
    ['a dialog in a closed accordion', '<div class="accordion-item"><div role="dialog" hidden>Made of steel</div></div>'],
    ['a closed example that only says hidden', '<div class="border-t p-5" hidden>Made of steel</div>'],
    ['streamed text its script is about to place', '<div hidden id="S:1">Made of steel</div>'],
    ['text only the browser search opens', '<div hidden="until-found">Made of steel</div>'],
    ['ready text under a cloak', '<div x-cloak>Made of steel</div>'],
    ['an open dialog', '<dialog open>Made of steel</dialog>'],
    ['what an inline style hides until a script shows it', '<div style="display:none">Made of steel</div>'],
  ])('keeps %s', (_, box) => {
    expect(text(page(box))).toContain('Made of steel');
  });

  it('keeps a page that is cloaked as a whole', () => {
    const cards = Array.from({ length: 10 }, (_, i) => `<div>Steel kettle number ${i}</div>`).join('');
    expect(text(`<body><div id="app" v-cloak>${cards}<b>{{ total }}</b></div></body>`)).toContain('kettle number 9');
  });

  const menu = `<div class="col">${Array.from({ length: 16 }, (_, i) => `<a href="/p${i}">Topic ${i}</a> `).join('')}</div>`;
  it('leaves out the menu before the title where the page has no <main>', () => {
    const $page = (body: string) => text(`<body><div class="row">${body}</div></body>`);
    expect($page(`${menu}<div><h1>About</h1><p>${OWN}</p></div>`)).not.toContain('Topic 3');
    // The list the page is about follows its title
    expect($page(`<div><h1>About</h1><p>${OWN}</p></div>${menu}`)).toContain('Topic 3');
  });

  it('has no heading of a hidden form twice', async () => {
    const html = page('<form hidden><h2>Help us improve</h2></form><form hidden><h2>Help us improve</h2></form>');
    expect((await contentUniqueRule.run(createTestContext(html))).status).toBe('pass');
    expect((await contentUniqueRule.run(createTestContext(html.replaceAll(' hidden', '')))).status).toBe('warn');
  });
});

describe('content-heading-hierarchy', () => {
  it('skips a heading nobody meets, and reports the same skip in view', async () => {
    const html = (attribute: string) => createTestContext(`<body><h1>News</h1><h2>Today</h2><div ${attribute}><h5>Allow</h5></div></body>`);
    expect((await hierarchyRule.run(html('popover'))).status).toBe('pass');
    expect((await hierarchyRule.run(html('hidden'))).status).toBe('pass');
    expect((await hierarchyRule.run(html(''))).status).toBe('warn');
  });
});

describe('content-hidden-text', () => {
  it('takes a popover for text shown on request', async () => {
    const box = (attribute: string) => createTestContext(`<body><div ${attribute} style="display:none"><p>${OWN}</p></div></body>`);
    expect((await hiddenTextRule.run(box('popover="manual"'))).status).toBe('pass');
    expect((await hiddenTextRule.run(box(''))).status).toBe('warn');
  });
});

describe('text under a cloak', () => {
  const cloaked = page('<div v-cloak>Filter {{ CAT.NAME }}</div>');

  it('shows no template to a visitor', async () => {
    expect((await placeholderTextRule.run(createTestContext(cloaked))).status).toBe('pass');
    expect((await placeholderTextRule.run(createTestContext(cloaked.replace(' v-cloak', '')))).status).toBe('fail');
  });

  it('is read again in the rendered page, where the cloak is gone', async () => {
    const left = load(page('<div>Filter {{ CAT.NAME }}</div>'));
    expect((await placeholderTextRule.run(createTestContext(cloaked, { rendered$: left }))).status).toBe('fail');
    expect((await placeholderTextRule.run(createTestContext(cloaked, { rendered$: load(page('<div>Filter Pans</div>')) }))).status).toBe('pass');
  });

  it('is still read for everything but the template', async () => {
    expect((await mojibakeRule.run(createTestContext(page('<div x-cloak>CafÃ© menu</div>')))).status).toBe('fail');
  });
});

describe('a11y-form-labels', () => {
  const form = (box: string) => createTestContext(`<body><h1>Contact</h1><p>${OWN}</p><label>Name <input name="n"></label><label>City <input name="c"></label>${box}</body>`);

  it.each(['<div style="display: none"><input name="trap"></div>', '<div v-cloak><input name="q">{{ hits }}</div>'])('asks no label of %s', async (box) => {
    const result = await formLabelsRule.run(form(box));
    expect(result.status).toBe('pass');
    expect(result.details?.totalInputs).toBe(3);
  });

  it('asks one of a field in a closed dialog, and in view', async () => {
    expect((await formLabelsRule.run(form('<dialog><input name="q"></dialog>'))).status).toBe('fail');
    expect((await formLabelsRule.run(form('<div><input name="q"></div>'))).status).toBe('fail');
  });
});

describe('a panel closed with aria-hidden', () => {
  it.each([
    ['an accordion', '<div class="Faq_accordion"><div class="Faq_panel" role="region" aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a tab set', '<div role="tabpanel" aria-hidden="true"><p>Made of steel</p></div>'],
    ['a collapse', '<div class="collapse" aria-hidden="true"><p>Made of steel</p></div>'],
    ['an accordion with an item on cookies', '<div class="accordion"><div id="cookies-accordionitem"><div aria-hidden="true"><p>Made of steel</p></div></div></div>'],
    ['an accordion of a banner in the text', '<div class="link-banner"><div class="accordion"><div aria-hidden="true"><p>Made of steel</p></div></div></div>'],
    ['a panel with a small form below its text', '<div role="tabpanel" aria-hidden="true"><p>Made of steel, and it lasts for many years</p><form><label>Email</label><input></form></div>'],
  ])('is read in %s', (_, box) => {
    expect(text(page(box))).toContain('Made of steel');
  });

  it.each([
    ['an icon', '<div class="accordion"><span aria-hidden="true">Made of steel</span><div class="accordion-icon" aria-hidden="true">Made of steel</div></div>'],
    ['a hidden box elsewhere', '<div class="teaser" aria-hidden="true"><p>Made of steel</p></div>'],
    ['a menu of links', '<div class="collapse" aria-hidden="true"><a href="/a">Made of</a> <a href="/b">steel</a></div>'],
    ['the menu in the navigation', '<nav><div class="collapse" aria-hidden="true"><p>Made of steel</p></div></nav>'],
    ['the copy of a slide', '<div class="accordion"><div class="slick-cloned" aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a window', '<div class="accordion"><div class="modal" aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a drawing in an open tab', '<div role="tabpanel"><div class="demo" aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a table with collapsed borders', '<div class="border-collapse"><div aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a page with a collapsed sidebar', '<div class="sidebar-collapse"><div aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['the choices of a cookie window', '<div class="cookie-settings modal"><div class="accordion"><div aria-hidden="true"><p>Made of steel</p></div></div></div>'],
    ['the copy of a slide with another name', '<div class="accordion"><div class="swiper-slide-duplicate" aria-hidden="true"><p>Made of steel</p></div></div>'],
    ['a form for one of several subjects', '<div role="tabpanel" aria-hidden="true"><form><label>Made of steel</label><input></form></div>'],
    ['a box where only the body is named for a collapse', '<section class="promo"><div aria-hidden="true"><p>Made of steel</p></div></section>'],
  ])('leaves out %s', (_, box) => {
    expect(text(page(box).replace('<body>', '<body class="sidebar-collapse">'))).not.toContain('Made of steel');
  });

  it('reads the copy of a title once', () => {
    const item = (copy: string) => page(`<div class="accordion-header"><div>Made of steel</div>${copy}</div>`);
    expect(text(item('<div aria-hidden="true">Made of steel</div>'))).toBe(text(item('')));
  });

  it('does not count the labels that several forms share as repeated headings', async () => {
    const forms = '<div role="tabpanel" aria-hidden="true"><form><h3>Your details</h3><label>First name</label><input></form></div>'.repeat(2);
    expect((await contentUniqueRule.run(createTestContext(page(forms)))).status).toBe('pass');
  });
});
