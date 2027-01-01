import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { shareButtonsRule } from './share-buttons.js';
import { socialProfilesRule } from './social-profiles.js';
import { twitterCardRule } from './twitter-card.js';

const ARTICLE = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"A"}</script>';
const share = (body: string, { head = ARTICLE, attrs = '', url = 'https://example.com/post' } = {}) =>
  shareButtonsRule.run(createTestContext(`<html><head>${head}</head><body ${attrs}>${body}</body></html>`, { url }));
const profiles = (html: string) => socialProfilesRule.run(createTestContext(html));
const footer = (...links: string[]) => `<html><body><footer>${links.map((href) => `<a href="${href}">x</a>`).join('')}</footer></body></html>`;

describe('social-share-buttons finds buttons, not the word "share"', () => {
  it('does not take the share part of a closed photo lightbox for one (WooCommerce)', async () => {
    const lightbox =
      '<div class="pswp" role="dialog" aria-hidden="true"><button class="pswp__button pswp__button--share" aria-label="Share"></button>' +
      '<div class="pswp__share-modal pswp__share-modal--hidden"><div class="pswp__share-tooltip"></div></div></div>';
    expect((await share(lightbox, { head: '' })).status).toBe('not-measured');
    expect((await share(lightbox)).status).toBe('warn');
  });

  it('does not take an icon of the sprite or a word that contains "share" for one', async () => {
    const result = await share('<svg><symbol id="icon-slideshare"></symbol><symbol id="share"></symbol></svg><a class="shareholder-news" href="/ir">News</a>');
    expect(result.status).toBe('warn');
    // who.int/westernpacific: a news link
    const news = await share('<a href="/news/item/1" aria-label="Different journeys, shared purpose: Countries learn together">Read</a>');
    expect(news.status).toBe('warn');
  });

  it('does not take a heading about sharing, with its anchor link, for one', async () => {
    const result = await share('<h3 id="sharing-between-elements">Sharing between elements<a class="aal_anchor" id="sharing-between-elements" href="#sharing-between-elements">#</a></h3>');
    expect(result.status).toBe('warn');
    expect((await share('<div id="share-bar"><button>f</button></div>')).status).toBe('pass');
  });

  it('is not measured when the only share button waits for a script', async () => {
    const result = await share('<button class="tarot-share" type="button" hidden=""><span>Share this version</span></button>');
    expect(result.status).toBe('not-measured');
    expect((await share('<div class="social-share"></div>')).reason).toBe('could-not-verify');
  });

  it('still finds a visible share button, and a widget a script fills', async () => {
    for (const body of [
      '<button class="tarot-share" type="button">Share</button>',
      '<div class="share-items"><a class="share-btn" href="#">f</a></div>',
      '<button aria-label="Share this article"></button>',
      '<button class="btnShare">x</button>',
      '<button aria-label="Paylaş"></button>',
      '<div class="addtoany_share"></div>',
    ]) {
      expect((await share(body)).status, body).toBe('pass');
    }
  });

  it('counts every form of the LinkedIn share address', async () => {
    const facebook = '<a href="https://www.facebook.com/sharer/sharer.php?u=x">f</a>';
    for (const path of ['cws/share?url=x', 'shareArticle?url=x', 'sharing/share-offsite/?url=x']) {
      const result = await share(`${facebook}<a href="https://www.linkedin.com/${path}">in</a>`);
      expect(result.details?.platforms, path).toEqual(['Facebook', 'LinkedIn']);
    }
  });

  it('a WhatsApp link with a phone number is a chat, not a share', async () => {
    expect((await share('<a href="https://wa.me/905551112233?text=Merhaba">WhatsApp</a>')).message).toContain('recognises no share buttons');
    expect((await share('<a href="https://api.whatsapp.com/send?phone=905551112233&text=Merhaba">WhatsApp</a>')).message).toContain('recognises no share buttons');
    expect((await share('<a href="https://web.whatsapp.com/send?text=https%3A%2F%2Fexample.com">WhatsApp</a>')).details?.platforms).toEqual(['WhatsApp']);
  });

  it('asks none of a homepage, though a template marks it up as an article', async () => {
    expect(await share('<h1>Help center</h1>', { url: 'https://help.example.com/' })).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await share('<h1>Set up</h1>', { url: 'https://blog.example.com/set-up' })).status).toBe('warn');
  });

  it('does not take the field of an API reference for a widget', async () => {
    const field = (id: string) => `<div id="${id}"><button>Copy link</button></div>`;
    for (const id of ['body-is-image-sharing-enabled', 'isSharingEnabled', 'allow_share']) expect((await share(field(id))).status, id).toBe('warn');
    for (const id of ['social-share-buttons', 'post-sharing', 'shareBar']) expect((await share(field(id))).status, id).toBe('pass');
  });

  it('asks none of a WordPress landing page an SEO plugin marks up as an article, but asks a post', async () => {
    const page = 'class="wp-singular page-template page-template-page-newsletters page page-id-249427 page-parent"';
    expect((await share('<h1>Newsletters</h1>', { attrs: page })).reason).toBe('not-applicable');
    expect((await share('<h1>A post</h1>', { attrs: 'class="wp-singular single single-post postid-395816"' })).status).toBe('warn');
  });
});

describe('social-profiles counts the profiles a page links', () => {
  const found = async (...links: string[]) => ((await profiles(footer(...links))).details?.profiles as Array<{ platform: string }> | undefined)?.map((p) => p.platform);

  it('reads the short YouTube address, as angular.dev writes it', async () => {
    const result = await profiles(footer('https://x.com/angular', 'https://bsky.app/profile/angular.dev', 'https://www.youtube.com/angular'));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('3 social profiles');
  });

  it('reads Telegram, subscribe links, regional hosts and links with a query', async () => {
    expect(await found('https://t.me/webtekno', 'https://www.youtube.com/subscription_center?add_user=webteknotv')).toEqual(['Telegram', 'YouTube']);
    expect(await found('https://uk.pinterest.com/ikeauk/', 'https://www.tiktok.com/@ikea-uk?lang=en', 'https://tr.linkedin.com/company/x?trk=y')).toEqual(['Pinterest', 'TikTok', 'LinkedIn']);
    expect(await found('https://medium.com/@someone')).toEqual(['Medium']);
  });

  it('reads the follow button of X beside channel links with a query, as who.int writes them', async () => {
    const result = await profiles(
      footer(
        'https://twitter.com/intent/follow?original_referer=https%3A%2F%2Fwww.who.int%2F&ref_src=twsrc%5Etfw&screen_name=who&tw_p=followbutton',
        'https://www.youtube.com/user/who?sub_confirmation=1',
        'https://www.tiktok.com/@who?lang=en'
      )
    );
    expect(result.message).toBe('Found links to 3 social profiles: Twitter/X, YouTube, TikTok');
    const shares = ['https://twitter.com/intent/tweet?text=a&screen_name=who', 'https://x.com/intent/post?url=a', 'https://x.com/intent/follow'];
    expect((await profiles(footer(...shares))).status).toBe('warn');
  });

  it('a video, a playlist, a group invitation and a share link are no profile', async () => {
    const result = await profiles(
      footer('https://www.youtube.com/watch?v=h5OJUSS_8IA', 'https://youtube.com/playlist?list=PL1', 'https://www.youtube.com/premium', 'https://t.me/share/url?url=x', 'https://t.me/+AbC')
    );
    expect(result.message).toContain('No social media profile links');
  });

  it('reads sameAs of the organisation in an @graph, not of a post author', async () => {
    const graph = (type: string) =>
      `<html><head><script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': type, sameAs: ['https://x.com/a', 'https://www.instagram.com/a', 'https://www.facebook.com/a'] }] })}</script></head><body></body></html>`;
    expect((await profiles(graph('Organization'))).status).toBe('pass');
    expect((await profiles(graph('Person'))).status).toBe('warn');
  });
});

describe('social-profiles tells the site from a person', () => {
  const run = (body: string) => socialProfilesRule.run(createTestContext(`<html><body>${body}</body></html>`, { url: 'https://www.smashingmagazine.com/author/eleanor-hecks' }));
  const BIO =
    '<main><div class="author__related"><ul class="author__related__list"><li><a href="https://twitter.com/EleanorHecks">Twitter</a></li>' +
    '<li><a href="https://www.linkedin.com/in/eleanor-hecks/">LinkedIn</a></li></ul></div></main>';
  const MASTODON = '<a rel="me" href="https://mastodon.social/@smashingmag"></a>';

  it('leaves out the author of the page and finds the link outside its content', async () => {
    const result = await run(BIO + MASTODON);
    expect(result.details?.profiles).toEqual([{ platform: 'Mastodon', url: 'https://mastodon.social/@smashingmag' }]);
    expect((await run(BIO)).details?.hasProfiles).toBe(false);
  });

  it('finds the channel that carries the name of the site, not one the text mentions', async () => {
    const text = '<main><p><a href="https://www.youtube.com/@SmashingMagazineVideos">Our channel</a> <a href="https://www.instagram.com/someone">someone</a></p></main>';
    const result = await run(text + MASTODON);
    expect(result.message).toContain('(YouTube, Mastodon)');
  });

  it('keeps the links in the footer of a site named after its author', async () => {
    const result = await run('<footer class="site-author"><a href="https://github.com/jane">GitHub</a><a href="https://bsky.app/profile/jane.dev">Bluesky</a></footer>');
    expect(result.details?.profileCount).toBe(2);
  });
});

describe('social-twitter-card reads the card X reads', () => {
  const card = (meta: string) => twitterCardRule.run(createTestContext(`<html><head>${meta}</head><body></body></html>`));

  it('accepts property=, which X falls back to', async () => {
    expect((await card('<meta property="twitter:card" content="summary_large_image">')).status).toBe('pass');
  });

  it('still fails with no card, an empty one or an unknown type', async () => {
    expect((await card('<meta property="twitter:title" content="A">')).status).toBe('fail');
    expect((await card('<meta property="twitter:card" content="">')).status).toBe('fail');
    expect((await card('<meta property="twitter:card" content="large">')).status).toBe('warn');
  });
});

describe('social-profiles follows the publisher of the site', () => {
  const sameAs = ['https://www.instagram.com/example', 'https://x.com/example', 'https://www.youtube.com/@example'];
  const org = { '@type': 'Organization', '@id': 'https://example.com/#org' };
  const page = (...nodes: object[]) => profiles(`<html><body><script type="application/ld+json">${JSON.stringify({ '@graph': nodes })}</script></body></html>`);

  it('FIXED finds the accounts on a node nested in another', async () => {
    const site = { '@type': 'WebSite', publisher: { '@id': org['@id'] } };
    expect((await page(site, { '@type': 'WebPage', isPartOf: { '@type': 'WebSite', publisher: { ...org, sameAs } } })).status).toBe('pass');
    expect((await page({ '@type': 'WebPage', isPartOf: site, about: { ...org, sameAs } })).status).toBe('pass');
  });

  it('does not take the accounts of a brand, a seller or a writer', async () => {
    const other = { '@type': 'Organization', '@id': 'https://example.com/#brand', sameAs };
    const site = { '@type': 'WebSite', publisher: org };
    for (const key of ['brand', 'seller', 'author']) {
      expect((await page(site, { '@type': 'Product', [key]: other })).details, key).toMatchObject({ hasProfiles: false });
    }
  });
});
