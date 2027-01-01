/**
 * Wrong findings of the image rules on real pages, stored 2026-12-26 (ikas.com
 * and its subdomains, userguiding.com, livechatai.com), trimmed. Beside each
 * is the case it must not hide.
 */
import { describe, expect, it } from 'vitest';
import { sourceFile } from '../../crawler/image-proxy.js';
import { normalizeMessage } from '../../reporters/findings.js';
import { KB, SITE, document, judge, page } from './test-page.js';

const status = async (rule: string, body: string, head = '') => (await judge(rule, page(body, {}, head))).status;
const STYLESHEET = '<link rel="stylesheet" href="/_astro/app.css">';

describe('images-dimensions: an image CSS holds in place', () => {
  // ikas.com/, on 669 pages the only images without attributes
  const FLAG = '<a href="/de" class="sc-hCgVqe diODtH"><img src="https://cms.ikas.com/wp-content/uploads/2024/12/de.svg" alt="deCountryFlag" class="sc-foDcoF bTVlNT"/>German</a>';
  const FLAG_CSS = '.diODtH{display:flex;}/*!sc*/ .bTVlNT{object-fit:contain;height:25px;width:25px;margin-right:10px;}/*!sc*/ data-styled.g38[id="sc-foDcoF"]{content:"bTVlNT,"}';
  // ikas.com/tr/blog/cif-teslim-sekli
  const EBOOK = '<div class="kakNeS"><div class="ebook-main-container"><div class=\'ebook\' data-index="2"><img src="https://cms.ikas.com/wp-content/uploads/2025/03/ekitap-3.webp" alt="E-kitap" /></div></div></div>';
  const EBOOK_CSS = '.kakNeS .ebook-main-container .ebook{cursor:pointer;width:154px;height:198px;}.kakNeS .ebook-main-container .ebook:hover{opacity:0.8;}.kakNeS .ebook-main-container .ebook img{width:100%;height:100%;}';

  it.each([
    ['its class has both sizes in the page', FLAG, `<style>${FLAG_CSS}</style>`, 'pass'],
    ['the same image without that style', FLAG, '', 'warn'],
    ['a class with one size', FLAG, '<style>.bTVlNT{height:25px}</style>', 'warn'],
    ['one size and an aspect-ratio', FLAG, '<style>.bTVlNT{width:100%;aspect-ratio:16/9}</style>', 'pass'],
    ['an aspect-ratio and no size', FLAG, '<style>.bTVlNT{aspect-ratio:16/9}</style>', 'warn'],
    ['a rule for another image', FLAG, '<style>.footer .bTVlNT{height:25px;width:25px}</style>', 'warn'],
    ['sizes on wide screens only', FLAG, '<style>@media (min-width:640px){.bTVlNT{height:25px;width:25px}}</style>', 'warn'],
    ['another fixed size on phones', FLAG, `<style>${FLAG_CSS} @media (max-width:640px){.bTVlNT{height:20px}}</style>`, 'pass'],
    ['a size taken back on phones', FLAG, `<style>${FLAG_CSS} @media (max-width:640px){.bTVlNT{height:auto}}</style>`, 'warn'],
    ['a print style', FLAG, `<style media="print">${FLAG_CSS}</style>`, 'warn'],
    ['a reset the class overrides', FLAG, `<style>${FLAG_CSS} img{max-width:100%;height:auto}</style>`, 'pass'],
    ['a reset marked !important', FLAG, `<style>${FLAG_CSS} img{height:auto!important}</style>`, 'warn'],
    ['sizes for a state', FLAG, '<style>.bTVlNT:hover{height:25px;width:25px}</style>', 'warn'],
    ['fills a box the page sizes', EBOOK, `<style>${EBOOK_CSS}</style>`, 'pass'],
    ['fills a box nothing sizes', EBOOK, '<style>.kakNeS .ebook img{width:100%;height:100%}</style>', 'warn'],
    ['half in the style, half in the class', '<img class="a" style="width:50%" src="/a.jpg" alt="A">', '<style>.a{height:12rem}</style>', 'pass'],
    ['a style that replaces the class', '<img class="a" style="height:auto" src="/a.jpg" alt="A">', '<style>.a{height:12rem;width:9rem}</style>', 'warn'],
    ['a width attribute and a height in the class', '<img class="a" width="60" src="/a.jpg" alt="A">', '<style>.a{height:12rem}</style>', 'pass'],
    ['Tailwind 4, escaped and nested', '<img class="h-[24px] w-1/2" src="/a.jpg" alt="A">', '<style>@layer utilities{.h-\\[24px\\]{height:24px}.w-1\\/2{width:50%;@media (width >= 40rem){width:25%}}}</style>', 'pass'],
    ['a class that takes it out of the flow', '<img class="a" src="/a.jpg" alt="A">', '<style>.a{position:absolute}</style>', 'pass'],
    ['position: relative', '<img style="position:relative" src="/a.jpg" alt="A">', '', 'warn'],
    ['position: absolute', '<img style="position:absolute" src="/a.jpg" alt="A">', '', 'pass'],
    // Written as attributes, and no numbers: the width of the box, and no height until it loads
    ['width="100%" height="auto"', '<img width="100%" height="auto" src="/a.jpg" alt="A">', '', 'warn'],
    ['numbers in both', '<img width="1200" height="630" src="/a.jpg" alt="A">', '', 'pass'],
    // Hidden on a phone and hidden on a laptop: no screen draws it
    ['never displayed', '<div class="m"><div class="d"><img src="/a.jpg" alt="A"></div></div>', '<style>.d{display:none}@media (min-width:1000px){.d{display:block}.m{display:none}}</style>', 'pass'],
    ['displayed on a laptop', '<div class="d"><img src="/a.jpg" alt="A"></div>', '<style>.d{display:none}@media (min-width:1000px){.d{display:block}}</style>', 'warn'],
    ['in a closed tab, which a click opens', '<div style="display:none"><img src="/a.jpg" alt="A"></div>', '', 'warn'],
  ])('%s', async (_, body, head, expected) => {
    expect(await status('images-dimensions', body, head)).toBe(expected);
  });

  // apps.ikas.com, themes.ikas.com, changelog.ikas.com: Tailwind in an external stylesheet
  it.each([
    ['absolute inset-0 w-full h-full', '<img src="/a.webp" alt="A" class="absolute inset-0 w-full h-full bg-white object-cover"/>', 'pass'],
    ['size-16', '<img src="/a.webp" alt="" loading="lazy" class="size-16 rounded-2xl object-cover"/>', 'pass'],
    ['h-3.5 w-3.5', '<img src="/a.svg" alt="" class="h-3.5 w-3.5 object-contain"/>', 'pass'],
    ['fills an aspect-video box', '<div class="aspect-video w-full overflow-hidden"><img src="/a.png" alt="A" class="w-full h-full object-cover object-left-top"/></div>', 'pass'],
    ['fills a box in a box of a fixed height', '<div class="h-40"><div class="h-full"><img src="/a.png" alt="A" class="size-full"/></div></div>', 'pass'],
    ['fills a box with no height of its own', '<div class="rounded-xl"><img src="/a.png" alt="A" class="size-full object-cover"/></div>', 'warn'],
    ['h-full w-auto', '<img src="/a.webp" alt="A" class="h-full w-auto object-cover"/>', 'warn'],
    ['h-10 alone', '<img src="/a.webp" alt="A" class="h-10 object-cover"/>', 'warn'],
    ['a size a prefix takes back', '<img src="/a.webp" alt="A" class="h-10 w-10 md:h-auto"/>', 'warn'],
    ['a position a prefix takes back', '<img src="/a.webp" alt="A" class="absolute inset-0 md:static"/>', 'warn'],
    ['a class named only absolute', '<img src="/a.webp" alt="A" class="absolute"/>', 'warn'],
    ['a class of the site\'s own', '<img src="/a.webp" alt="A" class="card-photo"/>', 'warn'],
    // builders.ikas.com: the style takes back the height the class gives
    ['h-64 with height:auto in its style', '<img src="/a.webp" alt="A" class="w-full h-64" style="height:auto"/>', 'warn'],
    ['the same without that style', '<img src="/a.webp" alt="A" class="w-full h-64"/>', 'pass'],
    ['an aspect-ratio wide screens take back', '<img src="/a.webp" alt="A" class="w-full aspect-video lg:aspect-auto"/>', 'warn'],
    ['the same on its box', '<div class="aspect-video lg:aspect-auto"><img src="/a.webp" alt="A" class="w-full h-full"/></div>', 'warn'],
    // apps.ikas.com: on 140 pages no screen draws it, on 109 its box has a fixed size
    ['hidden below xl, in a box hidden from lg', '<div class="hidden xl:grid"><div class="lg:hidden"><img src="/a.webp" alt="A" class="w-full"/></div></div>', 'pass'],
    ['the same box, shown from lg', '<div class="hidden xl:grid"><div class="lg:block"><img src="/a.webp" alt="A" class="w-full"/></div></div>', 'warn'],
    ['fills a flex box of 80px', '<div class="flex size-[80px] shrink-0"><img src="/a.webp" alt="A" class="h-full w-full object-cover"/></div>', 'pass'],
  ])('class names, whose stylesheet is not read: %s', async (_, body, expected) => {
    expect(await status('images-dimensions', body, STYLESHEET)).toBe(expected);
    // With no stylesheet they mean nothing
    expect(await status('images-dimensions', body)).toBe('warn');
  });

  it('reads Bootstrap: w-100 h-100 is all of a box, not 100 units', async () => {
    const css = '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css">';
    const filled = '<img src="/a.jpg" alt="A" class="w-100 h-100">';
    expect(await status('images-dimensions', `<div class="col-md-6">${filled}</div>`, css)).toBe('warn');
    expect(await status('images-dimensions', `<div style="height:300px">${filled}</div>`, css)).toBe('pass');
  });

  it('takes no class name at its word on a page of no framework it knows', async () => {
    const own = '<img src="/a.jpg" alt="A" class="photo h-40" style="width:100%">';
    expect(await status('images-dimensions', own, '<link rel="stylesheet" href="/theme.css">')).toBe('warn');
    expect(await status('images-dimensions', `<div class="md:flex">${own}</div>`, '<link rel="stylesheet" href="/theme.css">')).toBe('pass');
  });

  it('says which dimension is missing', async () => {
    // support.ikas.com's logo, on every article
    const logo = '<img src="/hs-fs/hubfs/ikas-logo-black.png" height="32" style="height:32px" alt="ikas">';
    expect(await judge('images-dimensions', page(logo))).toMatchObject({ status: 'warn', message: expect.stringMatching(/^Found 1 image missing a width \(/), details: { images: [{ missing: 'width' }] } });
    expect(await status('images-dimensions', logo.replace('height="32"', 'height="32" width="90"'))).toBe('pass');
    expect((await judge('images-dimensions', page('<img src="/a.jpg" width="90" alt="A">'))).message).toContain('missing a height');
    expect((await judge('images-dimensions', page('<img src="/a.jpg" alt="A">'))).message).toContain('missing a width, a height or both');
  });

  it('says how many are held by class names alone', async () => {
    const held = '<img src="/a.webp" alt="A" class="size-16"/>';
    expect(await judge('images-dimensions', page(held, {}, STYLESHEET))).toMatchObject({ message: expect.stringContaining('1 by class name alone'), details: { heldByClassNames: 1 } });
    expect(await judge('images-dimensions', page(`${held}<img src="/b.webp" alt="B">`, {}, STYLESHEET))).toMatchObject({
      status: 'warn',
      details: { heldByClassNames: 1, images: [{ src: 'https://example.com/b.webp' }] },
    });
  });

  it('warns for an address held in one place and not in the other', async () => {
    const held = '<img src="/a.jpg" alt="A" style="width:20px;height:20px">';
    expect(await status('images-dimensions', held + held)).toBe('pass');
    expect(await status('images-dimensions', `${held}<img src="/a.jpg" alt="A">`)).toBe('warn');
    expect(await status('images-dimensions', `<img src="/a.jpg" alt="A">${held}`)).toBe('warn');
  });
});

describe('images-lazy-loading', () => {
  const three = '<img src="/1.svg" alt=""><img src="/2.svg" alt=""><img src="/3.svg" alt="">';
  // userguiding.com/
  const POSTER =
    '<img class="qdG9kq_poster" src="/lighthouse-01-desktop-poster.webp" width="1920" height="1200" alt="" loading="eager" fetchPriority="high" decoding="async"/>';
  const rest = '<img src="/footer.webp" alt="Footer">';

  it.each([
    ['fetchPriority="high" and loading="eager"', POSTER],
    ['fetchpriority="HIGH"', '<img src="/a.webp" alt="" fetchpriority="HIGH">'],
    ['loading="Eager"', '<img src="/a.webp" alt="" loading="Eager">'],
    ['a second place that asks for it early', '<img src="/a.webp" alt=""><img src="/a.webp" alt="" loading="eager">'],
  ])('does not name an image its author wants early: %s', async (_, image) => {
    expect(await status('images-lazy-loading', three + image)).toBe('pass');
    expect(await judge('images-lazy-loading', page(three + image + rest))).toMatchObject({ status: 'warn', details: { images: [{ src: 'https://example.com/footer.webp' }] } });
  });

  it('does not name the likely LCP image', async () => {
    const hero = '<img src="/hero.webp" alt="Dashboard" width="1200" height="700">';
    expect(await status('images-lazy-loading', `${three}<h1>Title</h1>${hero}`)).toBe('pass');
    expect(await status('images-lazy-loading', `${three}<h1>Title</h1><p>${'Text. '.repeat(80)}</p>${hero}`)).toBe('warn');
    const preload = (extra: string) => `<link rel="preload" as="image" href="/hero.webp"${extra}>`;
    expect(await status('images-lazy-loading', three + hero, preload(' fetchPriority="high"'))).toBe('pass');
    // React preloads every image that is not lazy
    expect(await status('images-lazy-loading', three + hero, preload(''))).toBe('warn');
    const measured = page(three + hero);
    measured.cwv = { lcp: 1800, lcpResourceUrl: 'https://example.com/hero.webp' };
    expect((await judge('images-lazy-loading', measured)).status).toBe('pass');
  });

  it('takes the first three images as the first screen', async () => {
    expect(await status('images-lazy-loading', three)).toBe('pass');
    expect(await judge('images-lazy-loading', page(three + rest))).toMatchObject({ status: 'warn', details: { notLazyLoadedCount: 1, belowFoldCount: 1 } });
  });

  it('names a file once, with how often the page shows it', async () => {
    const flags = '<img src="/de.svg" alt="German"><img src="/en.svg" alt="English">';
    const { details } = await judge('images-lazy-loading', page(three + flags + flags));
    expect(details).toMatchObject({ notLazyLoadedCount: 4, images: [{ src: 'https://example.com/de.svg', count: 2 }, { src: 'https://example.com/en.svg', count: 2 }] });
  });
});

describe('images-lazy-loading: what is likely on the first screen', () => {
  const icon = (n: number) => `<img src="/icon-${n}.svg" alt="" width="20" height="20">`;
  const seven = Array.from({ length: 7 }, (_, n) => icon(n)).join('');
  const shot = (n: number) => `<img src="/screenshot-${n}.webp" alt="A" width="1280" height="800">`;
  const names = async (body: string) => {
    const { details } = await judge('images-lazy-loading', page(body));
    return ((details!['images'] ?? []) as Array<{ src: string }>).map(({ src }) => src.replace(`${SITE}/`, ''));
  };

  // apps.ikas.com: icons and a logo come before the app's screenshots, in the source and not on the screen
  it('does not name the main image for the icons before it', async () => {
    expect(await names(`<main><h1>App</h1>${seven}${shot(1)}${shot(2)}<p>${'Text. '.repeat(400)}</p>${shot(9)}</main>`)).toEqual(['screenshot-9.webp']);
    // Past the first three images, four icons and the second screenshot are left out and counted; the first is likely the LCP image
    const { details } = await judge('images-lazy-loading', page(`<main><h1>App</h1>${seven}${shot(1)}${shot(2)}</main>`));
    expect(details).toMatchObject({ belowFoldCount: 0, likelyOnFirstScreenCount: 5 });
  });

  it('names those a long text pushes down', async () => {
    expect(await names(`<main><h1>App</h1>${seven}${shot(1)}${shot(2)}${shot(3)}${shot(4)}</main>`)).toContain('screenshot-4.webp');
    expect(await names(`<main><h1>App</h1><p>${'Text. '.repeat(600)}</p>${seven}${shot(1)}</main>`)).toContain('screenshot-1.webp');
  });

  // ikas.com's footer flags
  it('keeps small ones, after the large ones, and counts them in the message', async () => {
    const flags = '<footer><img src="/de.svg" alt="German" width="25" height="25"><img src="/en.svg" alt="English" width="25" height="25"></footer>';
    const body = `<main><h1>Title</h1>${shot(1)}${shot(2)}${shot(3)}<p>${'Text. '.repeat(400)}</p>${flags}<img src="/photo.webp" alt="A" width="600" height="400"></main>`;
    const result = await judge('images-lazy-loading', page(body));
    expect(result.message).toBe('Found 3 below-fold images not using lazy loading (100.0%); 2 of them at most 64 px large, with little to gain');
    expect(result.details).toMatchObject({ littleToGainCount: 2, positions: 'estimated', images: [{ src: `${SITE}/photo.webp`, drawn: '600×400' }, { src: `${SITE}/de.svg` }, { src: `${SITE}/en.svg` }] });
  });

  it('goes by the positions a render measured', async () => {
    const context = page(shot(1) + shot(2) + shot(3) + shot(4) + shot(5));
    const box = (n: number, top: number) => ({ src: `${SITE}/screenshot-${n}.webp`, width: 640, height: 400, naturalWidth: 1280, naturalHeight: 800, top });
    context.probes = { imageSizing: { screenHeight: 900, images: [box(4, 300), box(5, 2400)] } } as never;
    expect((await judge('images-lazy-loading', context)).details).toMatchObject({ positions: 'measured', images: [{ src: `${SITE}/screenshot-5.webp`, drawn: '640×400' }] });
  });
});

describe('images-filename-quality', () => {
  const next = (file: string) => `/_next/image?url=${encodeURIComponent(file)}&amp;w=640&amp;q=75`;
  it.each([
    // apps.ikas.com and themes.ikas.com, every page
    ['https://cdn.myikas.com/images/348e0314-90ea-46c8-9319-440cba3009fe/image_540.webp', 'image_540.webp'],
    // ikas.com/acrylic-elements and livechatai.com/desi-customer-story, through next/image
    [next('https://cms.ikas.com/wp-content/uploads/2022/08/2.jpg'), '2.jpg'],
    [next('/assets/images/Screenshot-2025-05-29-at-16.19.46.png'), 'Screenshot-2025-05-29-at-16.19.46.png'],
    [next('https://cms.ikas.com/wp-content/uploads/2025/02/Frame-427319542.png'), 'Frame-427319542.png'],
    // changelog.ikas.com, ikas.com (no type), livechatai.com, a UUID
    ['https://cdn.sanity.io/images/jxkj8j95/production/a532f25acb40174e86ae7e43f712d274dcb4384c-3200x2000.png', 'a532f25acb40174e86ae7e43f712d274dcb4384c-3200x2000.png'],
    [next('https://cdn.ikas.com/2ba3c3f4ded6fdc0c26e8345a5b33c786415b4667083693dbf9749aa872e8c4d'), '2ba3c3f4ded6fdc0c26e8345a5b33c786415b4667083693dbf9749aa872e8c4d'],
    ['/assets/cms/0615f6f136459252.jpg', '0615f6f136459252.jpg'],
    ['/a/007ac462-76a2-4b61-b887-6c96374c5187.webp', '007ac462-76a2-4b61-b887-6c96374c5187.webp'],
    // support.ikas.com
    ['/hubfs/G%C3%B6r%C3%BCnt%C3%BC%2019.03.2025%2018.54.jpeg', 'Görüntü 19.03.2025 18.54.jpeg'],
    ['/hubfs/Bildschirm%C2%ADfoto%202025-08-01%20um%2015-10-26-png.png', 'Bildschirm\u00adfoto 2025-08-01 um 15-10-26-png.png'],
    ['/hubfs/Ads%C4%B1z%20tasar%C4%B1m%20(3).png', 'Adsız tasarım (3).png'],
    ['/userfiles/1455/031d8626-e632-4b5f-9d3b-d0bc9d8680ca_image.png', '031d8626-e632-4b5f-9d3b-d0bc9d8680ca_image.png'],
    ['https://ikas.notion.site/image/https%3A%2F%2Fprod-files-secure.s3.amazonaws.com%2Fbff9%2FUntitled.png?table=block', 'Untitled.png'],
    // tech.ikas.com
    ['https://miro.medium.com/v2/resize:fit:1320/format:webp/1*Ki4zTPyTqv2h6FnkzokfZw.png', '1*Ki4zTPyTqv2h6FnkzokfZw.png'],
  ])('reports %s', async (src, filename) => {
    // On a page of the domain that serves the file: its owner can name it
    const at = new URL(sourceFile(new URL(src.replace(/&amp;/g, '&'), SITE).href)).origin;
    const result = await judge('images-filename-quality', page(`<img src="${src}" alt="A">`, {}, '', `${at}/`));
    expect(result).toMatchObject({ status: 'warn', details: { images: [{ filename }] } });
    // Alone, it is named in the message
    expect(result.message).toBe(`Found 1 image file with non-descriptive filenames (100.0%): “${filename}”`);
  });

  // ikas.com's blog authors, tech.ikas.com, changelog.ikas.com
  const OTHERS = [
    'https://secure.gravatar.com/avatar/3b3be63a4c2a439b013787725dfce802?s=96',
    'https://miro.medium.com/v2/resize:fit:1320/format:webp/1*Ki4zTPyTqv2h6FnkzokfZw.png',
    'https://cdn.sanity.io/images/jxkj8j95/production/a532f25acb40174e86ae7e43f712d274dcb4384c-3200x2000.png',
  ].map((src) => `<img src="${src}" alt="A">`).join('');

  const UNKNOWN = 'this audit cannot tell whether the site chose their names';

  it('leaves out the files on another domain, and says how many and where', async () => {
    const at = 'https://ikas.com/tr/blog/a';
    const left = `3 images hosted on another domain were not judged (“cdn.sanity.io: 1, miro.medium.com: 1, secure.gravatar.com: 1”): ${UNKNOWN}`;
    // Nothing was judged, so nothing passed
    expect(await judge('images-filename-quality', page(OTHERS, {}, '', at))).toMatchObject({
      status: 'not-measured',
      reason: 'not-applicable',
      message: left,
      details: { otherDomainFiles: 3, otherDomainHosts: [{ host: 'cdn.sanity.io', files: 1 }, { host: 'miro.medium.com', files: 1 }, { host: 'secure.gravatar.com', files: 1 }], totalFiles: 0 },
    });
    // The site's own file, on another of its hosts, still warns beside them
    const own = await judge('images-filename-quality', page(`${OTHERS}<img src="https://cms.ikas.com/wp-content/uploads/2022/08/2.jpg" alt="A">`, {}, '', at));
    expect(own).toMatchObject({ status: 'warn', details: { poorFilenameCount: 1, totalFiles: 1, otherDomainFiles: 3, images: [{ filename: '2.jpg' }] } });
    expect(own.message).toBe(`Found 1 image file with non-descriptive filenames (100.0%): “2.jpg”; ${left}`);
    // One good name of its own is enough to pass, and the others are still counted
    expect(await judge('images-filename-quality', page(`${OTHERS}<img src="/red-shoe.jpg" alt="A">`, {}, '', at))).toMatchObject({
      status: 'pass',
      message: `The 1 image file has a descriptive filename; ${left}`,
    });
    // No images at all is still a pass
    expect((await judge('images-filename-quality', page('<p>Text</p>', {}, '', at))).status).toBe('pass');
  });

  it('names three hosts at most, the ones with most files first, and groups pages with other hosts as one finding', async () => {
    const files = ['a.test/1.png', 'b.test/1.png', 'b.test/2.png', 'c.test/1.png', 'd.test/1.png', 'e.test/1.png', 'b.test/2.png'];
    const { message } = await judge('images-filename-quality', page(files.map((file) => `<img src="https://${file}" alt="A">`).join('')));
    expect(message).toBe(`6 images hosted on another domain were not judged (“b.test: 2, a.test: 1, c.test: 1, and 2 more hosts”): ${UNKNOWN}`);
    expect(normalizeMessage(message)).toBe(normalizeMessage((await judge('images-filename-quality', page(OTHERS))).message));
  });

  it('tells a name the CMS wrote to be set there, and says what it is for', async () => {
    const advice = async (src: string) => (await judge('images-filename-quality', page(`<img src="${src}" alt="A">`))).details!['suggestion'];
    expect(await advice('/images/348e0314-90ea-46c8-9319-440cba3009fe/image_540.webp')).toMatch(/image search.*set the name in the CMS, or upload the file again/s);
    expect(await advice('/IMG_001.jpg')).toMatch(/image search/);
    expect(await advice('/IMG_001.jpg')).not.toContain('CMS');
  });

  it('counts a source file once, at every width a service gives it and beside the file itself', async () => {
    const at = (width: number) => next('/uploads/IMG_1.jpg').replace('w=640', `w=${width}`);
    const tags = [at(640), at(750), at(640), '/uploads/IMG_1.jpg', next('/uploads/IMG_2.jpg'), '/shoe.jpg', next('https://other.test/uploads/IMG_1.jpg')].map((src) => `<img src="${src}" alt="A">`).join('');
    const result = await judge('images-filename-quality', page(tags));
    expect(result).toMatchObject({ status: 'warn', message: 'Found 2 image files with non-descriptive filenames (66.7%); 1 image hosted on another domain was not judged (“other.test: 1”): this audit cannot tell whether the site chose its name', details: { poorFilenameCount: 2, totalImages: 7, totalFiles: 3, otherDomainFiles: 1 } });
    expect((result.details!['images'] as Array<{ filename: string; count?: number }>).map(({ filename, count }) => [filename, count])).toEqual([['IMG_1.jpg', 4], ['IMG_2.jpg', undefined]]);
  });

  it.each([
    next('https://cms.ikas.com/wp-content/uploads/2024/12/arrow-corner-black.svg'),
    '/images/659415b46df8ea43c38777c4_Linkedin.svg',
    'https://cms.ikas.com/wp-content/uploads/2025/03/ekitap-3.webp',
    '/redesign-img-assets-menu-blog.5e43dbaa.webp',
    '/gorsel-optimizasyonu-1024x538.webp',
    '/photo-frame.jpg',
    '/frame.png',
    '/product-image_540.webp',
    '/g2.svg',
    '/facade.jpg',
    '/avatar/12',
  ])('leaves %s', async (src) => {
    // On a page of the domain that serves the file, or it would not be judged
    const at = new URL(sourceFile(new URL(src.replace(/&amp;/g, '&'), SITE).href)).origin;
    expect((await judge('images-filename-quality', page(`<img src="${src}" alt="A">`, {}, '', `${at}/`))).status).toBe('pass');
  });
});

describe('images-alt-quality', () => {
  const alt = async (text: string) => {
    const { status: found, details } = await judge('images-alt-quality', page(`<img src="/a.webp" alt="${text}">`));
    return { status: found, ...((details?.['issues'] as Array<{ issue: string; fix?: string }> | undefined)?.[0] ?? {}) };
  };
  // apps.ikas.com in three languages, ikas.com, support.ikas.com, builders.ikas.com
  it.each(['Görsel 1', 'Media 1', 'Medien 1', 'Önizleme 3', 'Vorschaubild 3', 'Thumbnail 3', 'İkon', 'image (116)', 'image-1', 'Screenshot 2025-08-01 at 16.12.09.png', 'Ekran Resmi 2025-02-06 09.48.08', 'Adsız tasarım (3)-1', 'red-shoe.jpg'])(
    'reports "%s"',
    async (text) => {
      expect(await alt(text)).toMatchObject({ status: 'warn' });
    }
  );

  it.each(['arrow rigth', 'arrow right', 'chevron-right', 'arrow icon', 'Sağ ok', 'Pfeil rechts', 'icon'])('tells "%s" to be empty, not described', async (text) => {
    expect(await alt(text)).toMatchObject({ status: 'warn', fix: expect.stringContaining('alt=""') });
  });

  it.each([
    'Görsel arama sonuçları', 'Resim galerisi', 'Arrow Electronics office', 'Right', 'next', 'Facebook icon', 'Visa logo', 'ikas-logo', '24/7', 'Next.js', 'kariyer.net',
    'A screenshot of the flow builder', 'Media library', '3D Secure logo', 'E-kitap: Görsel 5 ipucu',
  ])('leaves "%s"', async (text) => {
    expect(await alt(text)).toEqual({ status: 'pass' });
  });

  it('does not tell a logo to be empty', async () => {
    expect((await alt('logo')).fix).toBeUndefined();
  });
});

describe('images-modern-format: the format browsers get', () => {
  it.each([
    ['tech.ikas.com: a PNG its CDN converts', '<img src="https://miro.medium.com/v2/resize:fill:160:106/g:fp:0.5:0/format:webp/1*Ki4zTPyTqv2h6FnkzokfZw.png" alt="A">', 'pass'],
    ['the same without the conversion', '<img src="https://miro.medium.com/v2/resize:fill:160:106/1*Ki4zTPyTqv2h6FnkzokfZw.png" alt="A">', 'warn'],
    ['next/image', '<img src="/_next/image?url=%2Fa.png&amp;w=640&amp;q=75" alt="A">', 'pass'],
    ['a <picture> with AVIF, WebP and a JPEG for old browsers', '<picture><source type="image/avif" srcset="/a.avif"><source type="image/webp" srcset="/a.webp"><img src="/a.jpg" alt="A"></picture>', 'pass'],
    ['a WebP source without a type', '<picture><source srcset="/a.webp"><img src="/a.jpg" alt="A"></picture>', 'pass'],
    ['a type and an address that does not tell', '<picture><source type="image/webp" srcset="/img?id=1"><img src="/a.jpg" alt="A"></picture>', 'pass'],
    ['a WebP source for phones only', '<picture><source media="(max-width:600px)" type="image/webp" srcset="/a.webp"><img src="/a.jpg" alt="A"></picture>', 'warn'],
    ['a <picture> of JPEGs', '<picture><source srcset="/b.jpg"><img src="/a.jpg" alt="A"></picture>', 'warn'],
    ['a WebP src whose srcset is JPEG', '<img src="/a.webp" srcset="/a-1.jpg 1x, /a-2.jpg 2x" alt="A">', 'warn'],
  ])('%s', async (_, body, expected) => {
    expect(await status('images-modern-format', body)).toBe(expected);
  });

  it('is partial when another image is old, and names that one', async () => {
    const both = '<picture><source type="image/webp" srcset="/a.webp"><img src="/a.jpg" alt="A"></picture><img src="/b.png" alt="B">';
    expect(await judge('images-modern-format', page(both))).toMatchObject({
      status: 'warn',
      message: 'Partial modern format adoption (50.0% WebP/AVIF)',
      details: { legacyImages: [{ src: 'https://example.com/b.png', format: 'png' }], pictureSourcesWithModernFormats: 1 },
    });
    // A modern source on a picture without an image is still some use of the format
    const unused = '<picture><source type="image/webp" srcset="/a.webp"></picture><img src="/b.png" alt="B">';
    expect((await judge('images-modern-format', page(unused))).message).toMatch(/^Partial/);
  });

  describe('a HubSpot address, which keeps the name of the upload', () => {
    // support.ikas.com, every article
    const LOGO = '<img src="https://support.ikas.com/hs-fs/hubfs/ikas-logo-black.png?height=32&amp;name=ikas-logo-black.png" height="32" alt="ikas">';
    const SHOT = '<img src="https://support.ikas.com/hs-fs/hubfs/a.jpeg?width=670&amp;height=377&amp;name=a.jpeg" width="670" height="377" alt="A">';

    it('says nothing of the format sent: not measured, and counted', async () => {
      const result = await judge('images-modern-format', page(LOGO + SHOT));
      expect(result).toMatchObject({ reason: 'could-not-verify', details: { unknownFormatCount: 2 } });
      expect(result.message).toMatch(/^The format of 2 of 2 images is not known from the address/);
    });

    it('hides no old image beside it, nor one HubSpot serves as it is', async () => {
      const result = await judge('images-modern-format', page(`${LOGO}<img src="/b.png" alt="B">`));
      expect(result).toMatchObject({ status: 'warn', message: 'No modern image formats detected (0% WebP/AVIF usage); 1 more of a format not known from the address', details: { legacyImageCount: 1, unknownFormatCount: 1 } });
      expect(await status('images-modern-format', '<img src="https://support.ikas.com/hubfs/a.png" alt="A">')).toBe('warn');
    });
  });

  describe('a Shopify address, which keeps the name of the upload', () => {
    const shot = '<img src="https://shop.test/cdn/shop/files/shoe.jpg?v=1&amp;width=533" alt="A"><img src="https://cdn.shopify.com/s/files/1/0001/2/bag.png" alt="B">';
    const answered = async (contentType?: string) => {
      const context = page(shot);
      for (const answer of context.imageCheck!.results.values()) if (contentType) answer.contentType = contentType;
      return judge('images-modern-format', context);
    };

    it('is not measured without the answer of its server', async () => {
      const result = await answered();
      expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { unknownFormatCount: 2 } });
      expect(result.message).toContain('their image service may convert them for the browser');
    });

    it('goes by the answer: an old format sent is an old format', async () => {
      expect((await answered('image/avif')).status).toBe('pass');
      expect(await answered('image/jpeg')).toMatchObject({ status: 'warn', details: { legacyImageCount: 2 } });
    });
  });

  it('reads the file behind a placeholder named "load"', async () => {
    const { details } = await judge('images-modern-format', page('<img src="/images/load.svg" data-src="/photo.jpg" alt="A">'));
    expect(details).toMatchObject({ legacyImageCount: 1, modernImageCount: 0 });
  });

  it('believes the answer the image check got for a WebP under an old name', async () => {
    const sent = async (contentType: string) => {
      const context = page('<img src="/a.png" alt="A">');
      for (const answer of context.imageCheck!.results.values()) answer.contentType = contentType;
      return (await judge('images-modern-format', context)).status;
    };
    expect(await sent('image/webp')).toBe('pass');
    expect(await sent('image/png')).toBe('warn');
  });
});

describe('images-background-seo', () => {
  const count = async (body: string) => {
    const { status: found, details } = await judge('images-background-seo', document(body));
    return [found, details?.['totalCount'] ?? details?.['count']];
  };
  // support.ikas.com/why-should-i-connect-my-ikas-store-with-google-services
  const ANCHOR = (id: string) =>
    `<a style="background-image: url('https://static.hsappstatic.net/tinymce-themes/static-1.51425/images/hsanchor.svg');" id="${id}" data-hs-anchor="true"></a>`;
  const photo = (n: number) => `<div style="background-image:url(/photo-${n}.jpg)"></div>`;
  const photos = (n: number) => Array.from({ length: n }, (_, i) => photo(i)).join('');

  it('does not count the anchor marks of an editor', async () => {
    expect(await count(ANCHOR('search') + ANCHOR('manager'))).toEqual(['pass', 0]);
    expect(await count(ANCHOR('search') + photos(2))).toEqual(['warn', 2]);
    // A linked photo is one
    expect(await count('<a href="/shoes" id="a" style="background-image:url(/a.jpg)"></a><a href="/bags" id="b" style="background-image:url(/b.jpg)"></a>')).toEqual(['warn', 2]);
  });

  it('reads the shorthand, and a file under a gradient', async () => {
    expect(await count(`<div style="background:url(/h1.jpg)"></div><section style="background:#fff url('/h3.jpg') center"></section>`)).toEqual(['warn', 2]);
    expect(await count('<div style="background-image:linear-gradient(red,blue),url(&quot;/a.jpg&quot;)"></div><div style="BACKGROUND: URL(/b.jpg)"></div>')).toEqual(['warn', 2]);
    expect(await count('<div style="background:#fff"></div><div style="background:url(data:image/png;base64,AAAA)"></div><div style="background-color:red;--x:url(/a.jpg)"></div>')).toEqual(['pass', 0]);
  });

  it('leaves out what search does not lose', async () => {
    const two = (one: string) => one + one;
    expect(await count(two('<div aria-hidden="true"><span style="background-image:url(/art.svg)"></span></div>'))).toEqual(['pass', 0]);
    expect(await count(two(`<video style="background: transparent url('/poster.jpg') 50% 50% / cover no-repeat"></video>`))).toEqual(['pass', 0]);
    expect(await count(two('<span style="background-image:url(/brands/a.svg)"></span>') + '<img src="/_next/image?url=%2Fbrands%2Fa.svg&amp;w=64&amp;q=75" alt="A">')).toEqual(['pass', 0]);
    const { message, details } = await judge('images-background-seo', document(two('<i aria-hidden="true" style="background:url(/a.png)"></i>')));
    expect([message.includes('2 left out'), details?.['leftOutCount']]).toEqual([true, 2]);
    // Another file than the <img>'s is content, and so is one in a box marked as not hidden
    expect(await count(`${photos(2)}<img src="/other.jpg" alt="A"><div aria-hidden="false">${photo(9)}</div>`)).toEqual(['warn', 3]);
  });

  it('warns from 2 to 5 and fails above', async () => {
    expect(await count(photos(1))).toEqual(['pass', 1]);
    expect(await count(photos(2))).toEqual(['warn', 2]);
    expect(await count(photos(5))).toEqual(['warn', 5]);
    expect(await count(photos(6))).toEqual(['fail', 6]);
  });
});

describe('images-size and images-broken: the file screens load', () => {
  const picture = (src: string, srcset: string, sizes: string) => `<img src="${src}" srcset="${srcset}" sizes="${sizes}" alt="A" width="800" height="600">`;
  const light = picture('/s.jpg', '/m.jpg 800w, /l.jpg 3840w', '100vw');

  it('reports a heavy file in the srcset of a light src', async () => {
    expect(await judge('images-size', page(light, { '/l.jpg': 900 * KB }))).toMatchObject({
      status: 'warn',
      details: { oversizedCount: 1, images: [{ src: 'https://example.com/l.jpg', sizeKB: 900, loadedFor: 'https://example.com/s.jpg' }] },
    });
    expect((await judge('images-size', page(light, { '/l.jpg': 90 * KB }))).status).toBe('pass');
  });

  it('reports a narrower file that is heavier than the widest', async () => {
    const body = picture('/big.jpg', '/a-400.jpg 400w, /a-800.jpg 800w, /a-1300.jpg 1300w, /big.jpg 3840w', '(max-width: 600px) 100vw, 400px');
    expect(await judge('images-size', page(body, { '/big.jpg': 900 * KB, '/a-800.jpg': 700 * KB, '/a-1300.jpg': 90 * KB }))).toMatchObject({
      status: 'warn',
      details: { oversizedCount: 1, images: [{ src: 'https://example.com/a-800.jpg' }] },
    });
  });

  it('does not pass while the server states no size for that file', async () => {
    const heavy = picture('/big.jpg', '/m.jpg 800w, /big.jpg 3840w', '200px');
    const other = '<img src="/ok.jpg" alt="B">';
    expect(await judge('images-size', page(heavy + other, { '/big.jpg': 900 * KB, '/m.jpg': null }))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { sizeNotStatedCount: 1 } });
    expect((await judge('images-size', page(light + other, { '/l.jpg': null }))).status).toBe('not-measured');
    // A plain image is left out of the count, and the result says so
    expect(await judge('images-size', page(`<img src="/plain.jpg" alt="A">${other}`, { '/plain.jpg': null }))).toMatchObject({ status: 'pass', message: expect.stringContaining('1 states no size') });
  });

  it('says the file screens load is gone, not that no size was stated, when src states one', async () => {
    const gone = { '/m.jpg': { status: 404 }, '/l.jpg': { status: 404 } };
    const said = '1 of 1 image gives screens a file in place of src that does not load, so there is no size to judge';
    expect(await judge('images-size', page(light, gone))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: said, details: { loadedGoneCount: 1 } });
    // Nor on a page that passes by its other image
    const passes = await judge('images-size', page(`${light}<img src="/ok.jpg" alt="B">`, gone));
    expect(passes).toMatchObject({ status: 'pass', message: `The 1 image file with a stated size is at most 200 KB; ${said.replace('1 of 1 image', '1 of 2 images')}` });
    // True where no server states one
    const plain = await judge('images-size', page('<img src="/plain.jpg" alt="A">', { '/plain.jpg': null }));
    expect(plain).toMatchObject({ status: 'not-measured', message: 'No image server stated a file size' });
    expect(plain.details).not.toHaveProperty('loadedGoneCount');
    expect((await judge('images-size', page(light, { ...gone, '/s.jpg': null }))).message).toBe('No image server stated a file size');
  });

  it('allows exactly 200 KB', async () => {
    const one = '<img src="/a.jpg" alt="A">';
    expect((await judge('images-size', page(one, { '/a.jpg': 200 * KB }))).status).toBe('pass');
    expect((await judge('images-size', page(one, { '/a.jpg': 200 * KB + 1 }))).status).toBe('warn');
  });

  it('reports a file every screen loads that is gone, while src is there', async () => {
    const body = picture('/dead-3840.png', '/dead-800.png 800w, /dead-3840.png 3840w', '200px');
    expect(await judge('images-broken', page(body, { '/dead-800.png': { status: 404 } }))).toMatchObject({
      status: 'fail',
      details: { brokenCount: 1, checkedCount: 1, brokenImages: [{ src: 'https://example.com/dead-800.png', status: 404, loadedFor: 'https://example.com/dead-3840.png' }] },
    });
    // One image is broken once, by its src
    const both = await judge('images-broken', page(body, { '/dead-800.png': { status: 404 }, '/dead-3840.png': { status: 404 } }));
    expect(both).toMatchObject({ details: { brokenCount: 1, brokenImages: [{ src: 'https://example.com/dead-3840.png' }] } });
    expect((await judge('images-broken', page(body))).status).toBe('pass');
  });
});

describe('what every finding lists', () => {
  const many = (attributes: string) => Array.from({ length: 12 }, (_, i) => `<img src="/IMG_${i}.png" ${attributes}>`).join('');
  it.each([
    ['images-alt-present', 'missingAltImages', many('')],
    ['images-alt-quality', 'issues', many('alt="image"')],
    ['images-alt-length', 'issues', many(`alt="${'Long words '.repeat(15)}"`)],
    ['images-dimensions', 'images', many('alt="A"')],
    ['images-lazy-loading', 'images', `<img src="/x.png" alt=""><img src="/y.png" alt=""><img src="/z.png" alt="">${many('alt="A"')}`],
    ['images-modern-format', 'legacyImages', many('alt="A"')],
    ['images-responsive', 'images', many('alt="A" width="800" height="600"')],
    ['images-filename-quality', 'images', many('alt="A"')],
    ['images-figure-captions', 'images', many('alt=""').replace(/<img[^>]*>/g, '<figure>$&</figure>')],
  ])('%s: ten images, a repeated one taking one place', async (rule, field, body) => {
    const again = body.slice(body.lastIndexOf('<figure>') >= 0 ? body.indexOf('<figure>') : body.indexOf('<img src="/IMG_0'), body.indexOf(rule === 'images-figure-captions' ? '</figure>' : '>', body.indexOf('IMG_0')) + (rule === 'images-figure-captions' ? 9 : 1));
    const { details } = await judge(rule, page(body + again));
    const entries = details![field] as Array<{ src: string; count?: number }>;
    expect(entries).toHaveLength(10);
    expect(entries.find(({ src }) => src.endsWith('/IMG_0.png'))?.count).toBe(2);
    expect(new Set(entries.map(({ src }) => src)).size).toBe(10);
  });

  it('a <picture> without an <img>, by its first source', async () => {
    expect(await judge('images-picture-element', page('<picture><source srcset="/a.webp 1x"></picture>'))).toMatchObject({ details: { images: [{ src: '/a.webp' }] } });
  });

  it('no attribute HTML has dropped', async () => {
    const { details } = await judge('images-alt-length', page(`<img src="/a.jpg" alt="${'Long words '.repeat(30)}">`));
    expect(details!['recommendation']).not.toMatch(/longdesc/);
  });
});

describe('thresholds', () => {
  it('images-alt-present: an empty alt is an answer, a missing one is not', async () => {
    expect(await status('images-alt-present', '<img src="/a.jpg" alt="">')).toBe('pass');
    expect(await status('images-alt-present', '<img src="/a.jpg">')).toBe('fail');
  });

  it('images-alt-length: 125 characters pass, 126 warn, 250 warn, 251 fail', async () => {
    const verdicts = await Promise.all([125, 126, 250, 251].map((length) => status('images-alt-length', `<img src="/a.jpg" alt="${'x'.repeat(length)}">`)));
    expect(verdicts).toEqual(['pass', 'warn', 'warn', 'fail']);
  });

  it('images-alt-quality: one word a third of the alt', async () => {
    // "popup" 4 of 12 words, then 4 of 13
    const alt = (others: string) => `<img src="/a.jpg" alt="popup popup popup popup ${others}">`;
    const eight = 'one two three four five six seven eight';
    expect(await status('images-alt-quality', alt(eight))).toBe('warn');
    expect(await status('images-alt-quality', alt(`${eight} nine`))).toBe('pass');
  });

  it('images-inline-svg-size: 5 KB', async () => {
    const svg = (bytes: number) => {
      const around = '<svg><path d=""></path></svg>'.length;
      return `<svg><path d="${'M'.repeat(bytes - around)}"></path></svg>`;
    };
    expect(await status('images-inline-svg-size', svg(5 * KB))).toBe('pass');
    expect(await status('images-inline-svg-size', svg(5 * KB + 1))).toBe('warn');
  });

  it('images-responsive: 300 px written, 100 KB when nothing is', async () => {
    expect(await status('images-responsive', '<img src="/a.jpg" alt="A" width="299" height="299">')).toBe('pass');
    expect(await status('images-responsive', '<img src="/a.jpg" alt="A" width="300" height="20">')).toBe('warn');
    const unsized = async (bytes: number) => (await judge('images-responsive', page('<img src="/a.jpg" alt="A">', { '/a.jpg': bytes }))).status;
    expect(await unsized(100 * KB - 1)).toBe('pass');
    expect(await unsized(100 * KB)).toBe('warn');
  });

  it('images-responsive counts a <picture> that only the <noscript> copy has', async () => {
    const body = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><noscript><picture><source srcset="/a.webp"><img src="/a.jpg" alt="A"></picture></noscript>';
    expect(await judge('images-responsive', page(body))).toMatchObject({ status: 'pass', details: { pictureElements: 1 } });
  });
});
