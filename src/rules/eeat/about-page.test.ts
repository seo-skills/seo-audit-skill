import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';

const status = async (html: string, url = 'https://www.example.com/shoes'): Promise<string> => (await aboutPageRule.run(createTestContext(html, { url }))).status;
const link = (text: string, href = '/p/12'): string => `<footer><a href="${href}">${text}</a></footer>`;

describe('eeat-about-page', () => {
  it('knows the link by its name in other languages', async () => {
    for (const text of ['Biz Kimiz', 'BİZ KİMİZ?', 'Hikayemiz', 'Bizim Hikayemiz', 'Belediye Hakkında', 'Künye', 'من نحن', 'Haqqımızda']) {
      expect(await status(link(text)), text).toBe('pass');
    }
    expect(await status(link('', '/tr/biz-kimiz/'))).toBe('pass');
  });

  it('knows "About" with the name of the site, in either order', async () => {
    expect(await status(link('Example Hakkında'))).toBe('pass');
    expect(await status(link('Çınarlı Hakkında'), 'https://cinarli.edu.tr/')).toBe('pass');
    expect(await status(link('About Jane Doe'), 'https://www.janedoe.com/')).toBe('pass');
  });

  it('takes a part of the name for a subject', async () => {
    const named = (text: string, name: string) => `<meta property="og:site_name" content="${name}">${link(text)}`;
    expect(await status(named('Over Garden Lamps', 'Garden Lamps'), 'https://www.shop.test/')).toBe('pass');
    for (const [text, name, url] of [
      ['Over garden', 'Garden Lamps', 'https://www.gardenlamps.test/'],
      ['About life', 'Life Weekly', 'https://www.lifeweekly.test/'],
      ['Wer ist Exam?', 'Example', 'https://example.com/'],
    ] as const) {
      expect(await status(named(text, name), url), text).toBe('warn');
    }
  });

  it('takes the first word of the name where the address says the same', async () => {
    const jane = 'https://www.janedoe.test/';
    expect(await status(link('About Jane', '/about-jane'), jane)).toBe('pass');
    expect(await status(`<meta property="og:site_name" content="Jane Doe">${link('About Jane', 'https://www.janedoe.test/about-jane/')}`, jane)).toBe('pass');
    expect(await status(link('About Jane', '/blog/about-jane'), jane)).toBe('warn');
    expect(await status(link('About Jane', '/p/12'), jane)).toBe('warn');
    expect(await status(link('About Doe', '/about-doe'), jane)).toBe('warn');
    expect(await status(link('About lamps', '/about-lamps'), jane)).toBe('warn');
  });

  it('knows the site by what it is, and by a name without its kind', async () => {
    expect(await status(link('About the University'))).toBe('pass');
    expect(await status(link('About the museum'))).toBe('pass');
    expect(await status(link('About the museum heist'))).toBe('warn');
    expect(await status(`<meta property="og:site_name" content="Acme Software">${link('About Acme')}`, 'https://www.shop.test/')).toBe('pass');
  });

  it('knows it in the other languages, with an article or a short name', async () => {
    for (const text of ['Over Example', 'Om Example', 'Über Example', 'Über die Example', 'Wer ist Example?', 'À propos de Example', 'À propos d’Example', 'Sobre Example', 'Sobre a Example', 'Acerca de Example', '¿Quién es Example?', 'Informazioni su Example', "Chi è Example", 'Tentang Example', 'Az Example-ről', 'Derbarê Example de', 'Example haqqında', 'Om oss']) {
      expect(await status(link(text)), text).toBe('pass');
    }
    expect(await status(link('Om KTX'), 'https://www.ktx.test/')).toBe('pass');
    expect(await status(link('حول Example'))).toBe('pass');
  });

  it('takes no other subject for the site, in those languages either', async () => {
    for (const text of ['Over RTMPS', 'Over privacy', 'Om exa', 'Sobre investimentos', 'Über Lampen', 'À propos des cookies', 'Examrol']) {
      expect(await status(link(text)), text).toBe('warn');
    }
    expect(await status(link('Over Example', '#'))).toBe('warn');
    const section = '<meta property="og:site_name" content="Investimentos | Example Bank">';
    expect(await status(section + link('Sobre investimentos'))).toBe('warn');
    expect(await status(section + link('Sobre o Example Bank'))).toBe('pass');
    expect(await status(link('Control'), 'https://www.controls.test/')).toBe('warn');
  });

  it('takes no link about a subject for one, in the navigation either', async () => {
    for (const text of ['Kampanya Hakkında', 'About cookies', 'About cgroup v2', "it's About Lamps", 'About this documentation']) {
      expect(await status(`<nav><ul><li><a href="/p/12">${text}</a></li></ul></nav>`), text).toBe('warn');
    }
    expect(await status('<nav><a href="/things-you-did-not-know/about-lamps">Lamps</a></nav>')).toBe('warn');
    expect(await status(link('Biz Kimiz', 'https://other.test/biz-kimiz'))).toBe('warn');
  });

  it('knows a page of the about section, and the heading of its menu', async () => {
    expect(await status('<nav><a href="/en/about/leadership">Leadership</a></nav>')).toBe('pass');
    expect(await status('<nav><a href="/nl/over-example/vacatures">Vacatures</a></nav>')).toBe('pass');
    expect(await status('<nav><a href="/de/ueber-example">Unternehmen</a></nav>')).toBe('pass');
    expect(await status('<nav><a href="/nl/over-wonen/vacatures">Vacatures</a></nav>')).toBe('warn');
    expect(await status('<footer><a href="/nl/over-example/vacatures">Vacatures</a></footer>')).toBe('warn');
    expect(await status('<nav><ul><li><a tabindex="0">About Example</a><ul><li><a href="/history">History</a></li></ul></li></ul></nav>')).toBe('pass');
    expect(await status('<nav><ul><li><a href="javascript:void(0)">About us</a></li></ul></nav>')).toBe('pass');
  });
});
