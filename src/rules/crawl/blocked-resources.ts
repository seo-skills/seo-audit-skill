import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';
import { RobotsMatcher, type RobotsRule } from '../../crawler/robots.js';

/** The search engines whose rendering counts here: each obeys one group, its own or else `*` */
const SEARCH_ENGINES = ['Googlebot', 'Bingbot'];

/** Resource directories that should not be blocked by robots.txt, and the kinds of file a page loads from each */
const RESOURCE_DIRECTORIES: ReadonlyArray<[path: string, extensions: readonly string[]]> = [
  ['/css/', ['.css']],
  ['/styles/', ['.css']],
  ['/js/', ['.js']],
  ['/scripts/', ['.js']],
  ['/assets/', ['.css', '.js']],
  ['/static/', ['.css', '.js']],
  ['/wp-content/', ['.css', '.js']],
  ['/wp-includes/', ['.css', '.js']],
  ['/themes/', ['.css', '.js']],
];

/**
 * A rule for a file type, such as `/*.css`, `/*.min.js$` or `/*.js?ver=`, or one
 * that names a CSS or JS file to its end (`/app.js$`). `/*.json` is another type,
 * and `/lib/chat*.js` covers the versions of the file `chat`, not a type.
 */
const RESOURCE_EXTENSION = /(?:^|[/*])\*\.(?:css|js)(?![a-z0-9])|(?:^|\/)(?:\*[^/]*|[^/*]+)\.(?:css|js)\$$/i;

/**
 * Whether an Allow of the same group opens a path that a Disallow covers: the
 * longer pattern decides, and Allow wins a tie (RFC 9309, section 2.2.2).
 */
function reopened(rules: readonly RobotsRule[], disallow: RobotsRule, path: string): boolean {
  return rules.some((rule) => rule.allow && rule.pattern.length >= disallow.pattern.length && rule.regex.test(path));
}

/** A rule for one file of another type, `/wp-content/uploads/demos/index.html`: it covers no CSS or JS */
const OTHER_FILE = /\/[^/*]+\.(?!css$|js$)[a-z][a-z0-9]{1,4}\$?$/;

/** A rule for one other file type to its end, `/wp-content/uploads/*.pdf$` */
const OTHER_FILE_TYPE = /\*\.(?!css\$|js\$)[a-z][a-z0-9]{1,4}\$$/;

const WOOCOMMERCE_FOLDER = /^\/wp-content\/uploads\/(?:wc-|woocommerce)/;

/** Where Shopify serves the scripts of web pixels, which count visits and draw nothing. Its own robots.txt disallows them in every shop */
const SHOPIFY_PIXELS = /^\/cdn\/wpm\//;

/** The Disallow rules of one group that keep CSS or JS from the crawler it governs */
function findBlockedResources(rules: readonly RobotsRule[]): { paths: string[]; extensions: string[] } {
  const paths: string[] = [];
  const extensions: string[] = [];

  for (const rule of rules) {
    if (rule.allow) continue;
    const { pattern } = rule;
    const lower = pattern.toLowerCase();
    if (SHOPIFY_PIXELS.test(lower)) continue;
    /** An address the pattern covers; one that ends in `$` covers no longer one */
    const covered = pattern.replace(/\$$/, '').replaceAll('*', 'x');

    // WooCommerce disallows its folders of logs and downloads in every shop; a
    // page loads no CSS or JS from them. Page builders do keep CSS in other uploads
    const directory = WOOCOMMERCE_FOLDER.test(lower) || OTHER_FILE.test(lower) || OTHER_FILE_TYPE.test(lower) ? undefined : RESOURCE_DIRECTORIES.find(([path]) => lower.startsWith(path));
    if (directory) {
      const files = pattern.endsWith('$') ? [covered] : directory[1].map((extension) => `${covered}x${extension}`);
      if (!files.every((file) => reopened(rules, rule, file))) paths.push(pattern);
    }
    if (RESOURCE_EXTENSION.test(pattern) && !reopened(rules, rule, covered)) extensions.push(pattern);
  }

  return { paths, extensions };
}

/**
 * Rule: Blocked Resources
 *
 * Checks if robots.txt blocks important CSS or JavaScript resources. It reads
 * the rules of the file, one answer for the site; whether a rule of another
 * shape stops a script of a page is `js-blocked-resources`. Only the group a
 * search engine obeys counts, and a Disallow that an Allow opens for CSS and JS
 * blocks nothing.
 *
 * A directory's name says that CSS or JS may be in it, not that a page loads any
 * from it: with no rule for a file type, the finding is advisory.
 *
 * When search engines cannot access CSS and JS files, they cannot render
 * the page properly, which negatively impacts indexing and ranking.
 */
export const blockedResourcesRule = defineRule({
  id: 'crawl-blocked-resources',
  name: 'Blocked Resources',
  description: 'Checks if robots.txt blocks important CSS/JS resources',
  category: 'crawl',
  weight: 7,
  run: async (context: AuditContext) => {
    const robotsTxtContent = context.robotsTxtContent;

    if (!robotsTxtContent) {
      return pass(
        'crawl-blocked-resources',
        'No robots.txt content available to check',
        { robotsTxtAvailable: false }
      );
    }

    const groups = SEARCH_ENGINES.map((agent) => new RobotsMatcher(robotsTxtContent, agent).rules);
    const disallowRules = new Set(groups.flat().filter((rule) => !rule.allow).map((rule) => rule.pattern));

    if (disallowRules.size === 0) {
      return pass(
        'crawl-blocked-resources',
        'No Disallow rule in robots.txt applies to Googlebot or Bingbot',
        { disallowRuleCount: 0 }
      );
    }

    const blocked = groups.map(findBlockedResources);
    const blockedPaths = [...new Set(blocked.flatMap(({ paths }) => paths))];
    const blockedExtensions = [...new Set(blocked.flatMap(({ extensions }) => extensions))];
    const allBlocked = new Set([...blockedPaths, ...blockedExtensions]);
    const totalBlocked = allBlocked.size;

    const details = {
      disallowRuleCount: disallowRules.size,
      blockedResourcePaths: blockedPaths,
      blockedResourceExtensions: blockedExtensions,
      totalBlockedRules: totalBlocked,
    };

    if (totalBlocked > 0) {
      const issues: string[] = [];
      if (blockedPaths.length > 0) {
        issues.push(`${counted(blockedPaths.length, 'path rule')} for ${blockedPaths.length === 1 ? 'a directory that usually holds' : 'directories that usually hold'} them (${blockedPaths.slice(0, 3).join(', ')})`);
      }
      if (blockedExtensions.length > 0) {
        issues.push(`${counted(blockedExtensions.length, 'rule')} blocking CSS/JS file extensions`);
      }

      const byFolderOnly = blockedExtensions.length === 0;
      const finding = warn(
        'crawl-blocked-resources',
        `robots.txt may block CSS/JS resources: ${issues.join('; ')}${byFolderOnly ? '. Whether a page loads a file from there was not checked here; js-blocked-resources names the scripts one does' : ''}`,
        {
          ...details,
          impact: 'Search engines cannot render pages properly without CSS and JavaScript',
          recommendation: 'Allow search engines to access CSS and JS files by removing or adjusting these Disallow rules',
        }
      );
      return byFolderOnly ? { ...finding, advisory: true } : finding;
    }

    return pass(
      'crawl-blocked-resources',
      'No robots.txt rule keeps search engines from a CSS/JS directory or file type (js-blocked-resources judges the scripts each page loads)',
      details
    );
  },
});
