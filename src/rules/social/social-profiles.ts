import { onErrorScreen } from '../error-screen.js';
import type { AuditContext } from '../../types.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { siteName } from '../../shared/site-name.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { isVisitorUrl } from '../visitor-url.js';
import { extractJsonLdScripts, extractTypedItems, resolveNode } from '../schema/utils.js';

/**
 * Social media profile URL patterns
 */
const SOCIAL_PROFILE_PATTERNS = [
  { platform: 'Facebook', pattern: /^https?:\/\/([\w-]+\.)?facebook\.com\/(?!sharer|share)([\w.-]+|(pages|people)\/[^/]+\/\d+)\/?$/i },
  { platform: 'Facebook', pattern: /^https?:\/\/([\w-]+\.)?facebook\.com\/profile\.php\?id=\d+$/i },
  { platform: 'Twitter/X', pattern: /^https?:\/\/((www|mobile)\.)?(twitter|x)\.com\/(?!intent|share|home\/?$)@?[\w]+\/?$/i },
  // The follow button of X. intent/tweet and intent/post share a page
  { platform: 'Twitter/X', pattern: /^https?:\/\/((www|mobile)\.)?(twitter|x)\.com\/intent\/(follow|user)\/?\?(screen_name|user_id)=\w+$/i },
  { platform: 'Instagram', pattern: /^https?:\/\/(www\.)?instagram\.com\/[\w.]+\/?$/i },
  { platform: 'LinkedIn', pattern: /^https?:\/\/([\w-]+\.)?linkedin\.com\/(company|in|school|showcase)\/[\w.%-]+(\/(home|about|posts|mycompany))?\/?$/i },
  { platform: 'YouTube', pattern: /^https?:\/\/((www|m)\.)?youtube\.com\/(@[\w.%-]+|channel\/[\w-]+|c\/[\w%-]+|user\/[\w-]+)\/?$/i },
  // The short address of a channel, youtube.com/angular, and a subscribe link
  { platform: 'YouTube', pattern: /^https?:\/\/((www|m)\.)?youtube\.com\/(?!(?:watch|playlist|embed|shorts|live|results|feed|hashtag|gaming|premium|music|redirect|about|t|c|user|channel|subscription_center)\/?$)[\w-]+\/?$/i },
  { platform: 'YouTube', pattern: /^https?:\/\/((www|m)\.)?youtube\.com\/subscription_center\?add_user=[\w-]+$/i },
  { platform: 'TikTok', pattern: /^https?:\/\/(www\.)?tiktok\.com\/@[\w.-]+\/?$/i },
  { platform: 'Pinterest', pattern: /^https?:\/\/([\w-]+\.)?pinterest\.[a-z.]{2,6}\/[\w]+\/?$/i },
  { platform: 'GitHub', pattern: /^https?:\/\/(www\.)?github\.com\/[\w-]+\/?$/i },
  { platform: 'Threads', pattern: /^https?:\/\/(www\.)?threads\.(net|com)\/@[\w.]+\/?$/i },
  // A handle, or the account's own id: did:plc:oxl6rq
  { platform: 'Bluesky', pattern: /^https?:\/\/bsky\.app\/profile\/[\w.:-]+\/?$/i },
  // t.me/name is a public channel or account; t.me/+x and /joinchat/x are invitations
  { platform: 'Telegram', pattern: /^https?:\/\/(t|telegram)\.me\/(?!share|joinchat)(s\/)?\w+\/?$/i },
  { platform: 'Medium', pattern: /^https?:\/\/(www\.)?medium\.com\/@[\w.-]+\/?$/i },
  // Any host may run Mastodon, so this comes after every other /@name
  { platform: 'Mastodon', pattern: /^https?:\/\/[\w.-]+\/@[\w]+\/?$/i },
];

/** Parameters that name the account; any other query (`?lang=en`, `?utm_source=`) or fragment says nothing about it */
const NAMES_ACCOUNT = /^(?:id|add_user|screen_name|user_id)$/;

function withoutNoise(href: string): string {
  try {
    const url = new URL(href);
    for (const key of [...url.searchParams.keys()]) if (!NAMES_ACCOUNT.test(key)) url.searchParams.delete(key);
    url.hash = '';
    return url.href;
  } catch {
    return href;
  }
}

/** A class or id that names the person who wrote the page, as a word of its own */
const AUTHOR_WORD = /(?:^|[-_\s])(?:author|byline|bio|contributor)s?(?:$|[-_\s])/i;

/** The page of one author: `/author/jane-doe` */
const AUTHOR_PAGE = /\/(?:authors?|contributors?|yazar(?:lar)?)\/[^/]+\/?$/i;

/** Whether a link stands in an author's bio: it is that person's account, not the site's */
function isAuthorLink($: CheerioAPI, link: Cheerio<Element>): boolean {
  // The page's own header and footer are the site's, whoever it is named after
  const frame = link.closest('header, footer');
  if (frame.length > 0 && frame.closest('article, main, section').length === 0) return false;
  if (/(?:^|\s)author(?:\s|$)/i.test(link.attr('rel') ?? '')) return true;
  return link
    .parentsUntil('main, body')
    .toArray()
    .some((el) => {
      const $el = $(el);
      if (/schema\.org\/Person\b/i.test($el.attr('itemtype') ?? '')) return true;
      return AUTHOR_WORD.test($el.attr('class') ?? '') || AUTHOR_WORD.test($el.attr('id') ?? '');
    });
}

/**
 * Whether a link outside the usual places is still the site's own: it says so
 * (`rel="me"`), it stands outside the page's content, or the account carries
 * the name of the site (`@SmashingMagazineVideos` on smashingmagazine.com). A
 * link in the text to somebody else's account is none of the site's.
 */
function isOwnAccount($: CheerioAPI, link: Cheerio<Element>, site: string | undefined, onAuthorPage: boolean): boolean {
  // On an author's page `rel="me"` speaks for the author
  if (!onAuthorPage && /(?:^|\s)me(?:\s|$)/i.test(link.attr('rel') ?? '')) return true;
  if ($('main, article, [role="main"]').length > 0 && link.closest('main, article, [role="main"]').length === 0) return true;
  const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const name = letters(site ?? '');
  return name.length >= 4 && letters(withoutNoise(link.attr('href') ?? '').replace(/^https?:\/\/[^/]+/i, '')).includes(name);
}

/**
 * JSON-LD nodes of the page that may carry the site's `sameAs`: the top ones,
 * and those of an `@graph` but a person, who is a post's author. Whom a
 * `WebSite` names as its publisher is the site's owner, person or not, and
 * counts wherever the node with the owner's fields stands. So does the
 * `contactPoint` of any of them, where some shops write the accounts. Any other
 * nested node (a brand, a seller) is not the site's.
 */
function profileOwners($: CheerioAPI): Array<Record<string, unknown>> {
  const scripts = extractJsonLdScripts($);
  const publishers = scripts
    .flatMap((script) => extractTypedItems(script))
    .filter((item) => item.type === 'WebSite')
    .flatMap((item) => [item.data.publisher].flat())
    .map((publisher) => resolveNode($, publisher))
    .filter((publisher) => publisher !== null);
  const top = scripts.flat().filter((node) => node !== null && typeof node === 'object') as Array<Record<string, unknown>>;
  const stated = top.flatMap((node) => {
    const graph = Array.isArray(node['@graph']) ? (node['@graph'] as Array<Record<string, unknown> | null>) : [];
    const isType = (entry: Record<string, unknown>, type: string): boolean => [entry['@type']].flat().includes(type);
    const entries = graph.filter((entry) => entry !== null && typeof entry === 'object') as Array<Record<string, unknown>>;
    return [node, ...entries.filter((entry) => !isType(entry, 'Person'))];
  });
  const owners = [...publishers, ...stated];
  const contactPoints = owners
    .flatMap((owner) => [owner.contactPoint].flat())
    .map((point) => resolveNode($, point))
    .filter((point) => point !== null);
  return [...owners, ...contactPoints];
}

/**
 * Check if link is likely a profile link (not a share/action link)
 */
function isProfileLink(link: string): { isProfile: boolean; platform?: string } {
  const href = withoutNoise(link.trim());
  for (const { platform, pattern } of SOCIAL_PROFILE_PATTERNS) {
    if (pattern.test(href)) {
      return { isProfile: true, platform };
    }
  }
  return { isProfile: false };
}

/**
 * Rule: Check for links to social media profiles
 *
 * Social profile links help establish brand presence and provide
 * users with ways to connect on social platforms.
 * Also validates sameAs structured data for social profiles.
 */
export const socialProfilesRule = defineRule({
  id: 'social-profiles',
  name: 'Social Profile Links',
  description:
    'Checks for links to social media profiles in header, footer, or structured data',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const error = onErrorScreen('social-profiles', context);
    if (error) return error;
    const detectedProfiles: { platform: string; url: string }[] = [];
    const platforms = new Set<string>();
    let site: string | undefined;
    let onAuthorPage = false;
    try {
      const { hostname, pathname } = new URL(finalUrlOf(context));
      site = siteName(hostname);
      onAuthorPage = AUTHOR_PAGE.test(pathname);
    } catch {
      // No hostname to compare with
    }
    // The content of an author's page is about that person, but for an account named after the site
    const isAuthors = (link: Cheerio<Element>): boolean =>
      isAuthorLink($, link) || (onAuthorPage && link.closest('header, footer, nav').filter((_, frame) => $(frame).closest('main, article').length === 0).length === 0 && !isOwnAccount($, link, site, true));

    // Check links in header/footer (common locations for social links)
    const socialLinkContainers = [
      'header',
      'footer',
      'nav',
      '[class*="social"]',
      '[class*="follow"]',
      '[id*="social"]',
      '[aria-label*="social"]',
    ];

    // Check structured data for sameAs (Organization/Person schema)
    for (const url of profileOwners($).flatMap((owner) => [owner.sameAs].flat())) {
      if (typeof url !== 'string') continue;
      const { isProfile, platform } = isProfileLink(url);
      if (isProfile && platform && !platforms.has(platform)) {
        platforms.add(platform);
        detectedProfiles.push({ platform, url });
      }
    }

    // Check HTML links in social containers
    for (const container of socialLinkContainers) {
      try {
        $(`${container} a[href]`).each((_, el) => {
          if (isAuthors($(el) as Cheerio<Element>)) return;
          const href = $(el).attr('href') || '';
          const { isProfile, platform } = isProfileLink(href);
          if (isProfile && platform && !platforms.has(platform)) {
            platforms.add(platform);
            detectedProfiles.push({ platform, url: href });
          }
        });
      } catch {
        // Invalid selector, skip
      }
    }

    // Links elsewhere that are the site's own all the same
    $('a[href]').each((_, el) => {
      const link = $(el) as Cheerio<Element>;
      const href = link.attr('href') || '';
      const { isProfile, platform } = isProfileLink(href);
      if (!isProfile || !platform || platforms.has(platform)) return;
      if (isAuthors(link) || !isOwnAccount($, link, site, onAuthorPage)) return;
      platforms.add(platform);
      detectedProfiles.push({ platform, url: href });
    });

    // Also check all links as fallback
    if (detectedProfiles.length === 0) {
      $('a[href]').each((_, el) => {
        if (isAuthors($(el) as Cheerio<Element>)) return;
        const href = $(el).attr('href') || '';
        const { isProfile, platform } = isProfileLink(href);
        if (isProfile && platform && !platforms.has(platform)) {
          platforms.add(platform);
          detectedProfiles.push({ platform, url: href });
        }
      });
    }

    const profileCount = detectedProfiles.length;
    const platformList = detectedProfiles.map((p) => p.platform);

    // Good: Multiple social profiles found
    if (profileCount >= 3) {
      return pass(
        'social-profiles',
        `Found links to ${profileCount} social profiles: ${platformList.join(', ')}`,
        {
          hasProfiles: true,
          profileCount,
          profiles: detectedProfiles.slice(0, 10),
        }
      );
    }

    // Some profiles found
    if (profileCount > 0) {
      return warn(
        'social-profiles',
        `Only ${profileCount} social profile${profileCount === 1 ? '' : 's'} found (${platformList.join(', ')}). Consider adding more for brand presence`,
        {
          hasProfiles: true,
          profileCount,
          profiles: detectedProfiles,
          suggestion: 'Add links to major platforms like Facebook, Twitter/X, Instagram, or LinkedIn',
        }
      );
    }

    if (isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('social-profiles', "Not judged: a visitor's own page, such as a sign-in or a basket, is kept to its form", { hasProfiles: false, profileCount: 0 }, 'not-applicable');
    }

    // No profiles found
    return warn(
      'social-profiles',
      'No social media profile links found. Add links to your social profiles in header/footer',
      {
        hasProfiles: false,
        profileCount: 0,
        suggestion: 'Add social profile links in header/footer and include sameAs in Organization schema',
      }
    );
  },
});
