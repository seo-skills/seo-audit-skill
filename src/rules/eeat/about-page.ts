import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { ABOUT_LINK_TEXT, ABOUT_NAME_TEXT, everyLanguage, readsAs } from '../local-phrases.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { NOT_THE_SITE, leadsToAnotherSite, leadsToOwnSite, linksNeedRender } from './page-elements.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isVisitorUrl } from '../visitor-url.js';
import { siteName } from '../../shared/site-name.js';
import { foldAccents, foldHref } from './fold-accents.js';
import { missingLink, soughtPage } from './missing-link.js';

/**
 * About page detection patterns
 */
const ABOUT_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    /^about\s*(?:us|me)$/i,
    /^about$/i,
    /^about\s+the\s+(company|team|author)/i,
    /^about\s+the\s+(?:university|college|school|institute|institution|museum|library|foundation|association|organi[sz]ation|agency|firm)$/i,
    /^about\s+this\s+(?:blog|site|website)$/i,
    /^who\s+we\s+are$/i,
    /^our\s+(story|history|mission|vision|team|company)$/i,
    /^(?:our\s+)?(?:mission|vision)\s*(?:&|and|,)\s*(?:our\s+)?(?:mission|vision|values)$/i,
    /^meet\s+the\s+team$/i,
    ...everyLanguage(ABOUT_LINK_TEXT),
  ],
  // URL path patterns
  urlPaths: [
    /\/about[-_]?(?:us|me)\/?$/i,
    /\/about\/?$/i,
    /\/company\/?$/i,
    /\/who[-_]?we[-_]?are\/?$/i,
    /\/our[-_]?(story|team|mission)\/?$/i,
    /\/(?:biz-kimiz|(?:bizim-)?hikayemiz|kunye(?:miz)?|haqqimizda)\/?$/i,
    /\/meet[-_]?the[-_]?team\/?$/i,
    // `/team` at the top of the site; `/pricing/team` is a plan
    /^(?:https?:\/\/[^/]+)?(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/team\/?$/i,
    /\/bizi-tani(?:yin)?\/?$/i,
    /\/(?:hakki(?:miz|m|n)da|(?:ue?ber|over)-(?:uns|ons|mich|mij)|a-propos(?:-de-(?:nous|moi))?|qui-(?:sommes-nous|suis-je)|sobre(?:-(?:nosotros|nos|mi|mim))?|quienes-somos|quien-soy|quem-(?:somos|sou)|chi-(?:siamo|sono)|derbare-me(?:-de)?)\/?$/i,
  ],
};

/** A page inside the about section, which a navigation may link without its first page: `/about/team` */
const IN_ABOUT_SECTION = /\/about(?:[-_]?us)?\/[^/?#]/i;

/** What opens a menu's list, where it is a button or a link without an address */
const MENU_HEADING = ['nav', 'header', '[role="navigation"]']
  .flatMap((menu) => ['a:not([href])', 'a[href=""]', 'a[href^="#"]', 'a[href^="javascript:"]', 'button'].map((opener) => `${menu} li ${opener}`))
  .join(', ');

/** "About Example" and "Example Who?", then the same in the other languages */
const ABOUT_NAME = [/^about\s+(.+)$/i, /^(.+?)\s+who\s*\??$/i, ...everyLanguage(ABOUT_NAME_TEXT)];

/** What a site writes behind its name and nobody says in a link: "Example Project", "Example GmbH" */
const KIND_OF_OWNER = /\s+(?:project|foundation|group|holding|software|company|corporation|corp|inc|llc|ltd|limited|gmbh|ag|bv|nv|ab|aps|oy|srl|spa|sarl|ltda|vakfi|dernegi)$/;

/** Whether an address lies in the about section of a site that names itself in it: `/over-example/team` */
function inSectionOnSite(context: AuditContext, href: string): boolean {
  const folders = foldHref(href).replace(/[?#].*$/, '').replace(/^https?:\/\/[^/]*/i, '').split('/');
  return folders.some((folder) => /[-_]/.test(folder) && namesThisSite(context, folder.replace(/[-_]+/g, ' ')));
}

/**
 * Whether a link's text is "About" and the name of this site: "About Example" on
 * example.com or where the site calls itself "Example" or "Example Project",
 * "Example Hakkında" in Turkish, "Over Example" in Dutch. "Örnek Kimdir?" asks
 * who the site is. "About this documentation" and "About cookies" are about
 * something else, and so is a part of the name: "About coffee" on a site called
 * Coffee Roasters. The first word of the name is enough only for a link whose
 * address says the same, as a person's site has it: "About Jane", `/about-jane`.
 */
function namesThisSite(context: AuditContext, text: string, href = ''): boolean {
  // A host name has no accents: "Örnek Hakkında" is about ornek.com
  const words = (value: string): string => foldAccents(value).toLowerCase().replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const plain = foldAccents(text);
  const names = ABOUT_NAME.map((pattern) => words(pattern.exec(plain)?.[1] ?? '')).filter(Boolean);
  if (names.length === 0) return false;
  const host = words(siteName(new URL(finalUrlOf(context)).hostname) ?? '').replace(/ /g, '');
  // "Investing | Example" names a section too: of several parts only the one the host bears out is the name
  const parts = (context.$('meta[property="og:site_name" i]').attr('content') ?? '').split(/\s+[|·•–—-]\s+/).map(words);
  const own = parts.length === 1 ? parts[0]! : (parts.find((part) => host !== '' && part.replace(/ /g, '').startsWith(host)) ?? '');
  // At the top of the site: an article about a subject stands in a folder
  const path = foldHref(href).replace(/[?#].*$/, '').replace(/^https?:\/\/[^/]*/i, '').replace(/^\/|\/$/g, '');
  const sameInAddress = path !== '' && !path.includes('/') && words(path) === words(text);
  if (sameInAddress && names.some((name) => (own === '' ? name.length > 2 : name === own.split(' ')[0]) && host.startsWith(name))) return true;
  return names.some((name) => name === own || name === own.replace(KIND_OF_OWNER, '') || name.replace(/ /g, '') === host);
}

const ABOUT = soughtPage({
  what: 'about page',
  named: (text, href) => readsAs(text, ABOUT_PATTERNS.linkText) || ABOUT_PATTERNS.urlPaths.some((pattern) => pattern.test(foldHref(href).replace(/[?#].*$/, ''))),
  near: /^(?:(?:learn|read|find\s+out|all|more)\s+)*about(?:\s+(?:us|me|this\s+(?:site|website|blog|project)|(?:the\s+|our\s+)?(?:organi[sz]ation|company|team|site|project|author|foundation|museum|university|agency|institute|group)))?$|(?<!\p{L})(?:who\s+we\s+are|our\s+(?:story|history|mission|vision|values|company|team)|company\s+(?:profile|overview|history|info\p{L}*)|corporate\s+(?:profile|information)|(?:mission|vision)(?:\s*(?:and|&|,)\s*(?:mission|vision))?$|hakk[ıi]m[ıi]zda|(?:kurum|s[ıi]rket|f[ıi]rma|vak[ıi]f|dernek|beled[ıi]ye|okul|un[ıi]vers[ıi]te)\p{L}*\s+hakk[ıi]nda|b[ıi]z\s+k[ıi]m[ıi]z|k[ıi]m[ıi]z|(?<!\p{L}\s*)kurumsal(?:\s+(?:yap\p{L}*|k[ıi]ml[ıi]k|prof[ıi]l|b[ıi]lg[ıi]\p{L}*))?$|tar[ıi]hce\p{L}*|(?:m[ıi]syon|v[ıi]zyon)\p{L}*|h[ıi]kayem[ıi]z|(?:uber|ueber)\s+(?:uns|mich|das\s+unternehmen)|wer\s+wir\s+sind|unternehmen$|a\s+propos(?:\s+de\s+(?:nous|l['’]\p{L}+))?$|qui\s+sommes|notre\s+(?:histoire|entreprise|mission|equipe)|l['’]entreprise|sobre\s+(?:nosotros|nos|mi|la\s+empresa|a\s+empresa)|qu[ie]+nes\s+somos|quem\s+somos|nuestra\s+(?:historia|empresa|mision)|nossa\s+historia|la\s+empresa|chi\s+(?:siamo|sono)|la\s+nostra\s+storia|azienda$|over\s+(?:ons|mij)|wie\s+(?:zijn\s+we|we\s+zijn)|om\s+oss|tentang(?:\s+kami)?|rolunk|haqq[ıi]m[ıi]zda|derbare\s+me)(?!\p{L})/iu,
});

/**
 * Checks for an about/company page
 *
 * An about page builds trust by explaining who is behind the website.
 * It's a key E-E-A-T signal that helps users and search engines
 * understand the authority and expertise of content creators.
 */
export const aboutPageRule = defineRule({
  id: 'eeat-about-page',
  name: 'About Page',
  description: 'Looks for a link to an About or company page',
  category: 'eeat',
  weight: 8,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundLinks: Array<{ href: string; text: string; location: string }> = [];

    // Check all links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().replace(/\s+/g, ' ').trim();

      // Another site's about page says nothing about this one. A site may link
      // its own with the full address, and its documentation the main host's
      if (!href || leadsToOwnSite(context, href) === null || leadsToAnotherSite(context, href)) return;

      // Check link text
      if (readsAs(text, ABOUT_PATTERNS.linkText) || (href.trim() !== '#' && namesThisSite(context, text, href))) {
        foundLinks.push({ href, text: text.slice(0, 50), location: detectLocation($, el) });
        return;
      }

      // Check URL path
      const path = foldHref(href).replace(/[?#].*$/, '');
      for (const pattern of ABOUT_PATTERNS.urlPaths) {
        if (pattern.test(path)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50) || 'About', location });
          return;
        }
      }
    });

    // Check navigation specifically
    const navAbout = $('nav a, header a, [role="navigation"] a').filter((_, el) => {
      const href = $(el).attr('href') || '';
      return (IN_ABOUT_SECTION.test(href) || inSectionOnSite(context, href)) && leadsToOwnSite(context, href) !== null && !leadsToAnotherSite(context, href);
    });

    // The heading of a menu that opens the about pages, and has no address itself
    if (foundLinks.length === 0) {
      const heading = $(MENU_HEADING)
        .toArray()
        .map((el) => $(el).text().replace(/\s+/g, ' ').trim())
        .find((text) => readsAs(text, ABOUT_PATTERNS.linkText) || namesThisSite(context, text));
      if (heading) foundLinks.push({ href: '', text: heading.slice(0, 50), location: 'navigation' });
    }

    if (navAbout.length > 0 && foundLinks.length === 0) {
      navAbout.each((_, el) => {
        const href = $(el).attr('href') || '';
        const text = $(el).text().trim();
        foundLinks.push({ href, text, location: 'navigation' });
      });
    }

    if (foundLinks.length > 0) {
      const inNav = foundLinks.some((link) =>
        link.location === 'navigation' || link.location === 'header'
      );

      return {
        ruleId: 'eeat-about-page',
        status: 'pass',
        score: 100,
        message: `About page link found${inNav ? ' in navigation' : ''}`,
        details: {
          hasAboutPage: true,
          inNavigation: inNav,
          links: foundLinks.slice(0, 3),
        },
      };
    }

    if (isBotProtection(context)) {
      return notMeasured('eeat-about-page', NOT_THE_SITE, { hasAboutPage: false }, 'could-not-verify');
    }

    if (isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('eeat-about-page', "Not judged: a visitor's own page, such as a sign-in or a basket, is kept to its form", { hasAboutPage: false }, 'not-applicable');
    }

    if (linksNeedRender(context)) {
      return notMeasured(
        'eeat-about-page',
        'This page is built by a script and was not rendered, so whether it links an about page is not known; rerun with --render',
        { hasAboutPage: false },
        'needs-render'
      );
    }

    const missing = missingLink(context, ABOUT);
    if (missing.settled) {
      return notMeasured('eeat-about-page', missing.message, undefined, 'not-applicable');
    }
    return {
      ruleId: 'eeat-about-page',
      status: 'warn',
      score: 50,
      message: missing.message,
      details: {
        hasAboutPage: false,
        ...missing.details,
        recommendation: 'Link the page that says who you are from this page, in the navigation or the footer, by a name such as "About"; if the site has none, add one',
      },
    };
  },
});

/**
 * Detect element location (header, footer, navigation, body)
 */
function detectLocation($: CheerioAPI, el: Element): string {
  const parents = $(el).parents();

  for (let i = 0; i < parents.length; i++) {
    const parent = parents.eq(i);
    const tagName = parent.prop('tagName')?.toLowerCase() || '';
    const className = parent.attr('class')?.toLowerCase() || '';
    const id = parent.attr('id')?.toLowerCase() || '';
    const role = parent.attr('role')?.toLowerCase() || '';

    if (tagName === 'nav' || role === 'navigation' || className.includes('nav')) {
      return 'navigation';
    }

    if (tagName === 'header' || role === 'banner' || className.includes('header') || id.includes('header')) {
      return 'header';
    }

    if (tagName === 'footer' || role === 'contentinfo' || className.includes('footer') || id.includes('footer')) {
      return 'footer';
    }
  }

  return 'body';
}
