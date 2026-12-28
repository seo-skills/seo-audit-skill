/**
 * robots.txt read by the group a crawler obeys (RFC 9309, section 2.2): several
 * User-agent lines share one group, a named group replaces `*`, and the longer
 * of an Allow and a Disallow decides.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { blockedResourcesRule } from './blocked-resources.js';
import { RobotsMatcher } from '../../crawler/robots.js';
import { crawlDelayRule } from './crawl-delay.js';

const judge = (rule: typeof crawlDelayRule, lines: string[]) => rule.run(createTestContext('', { robotsTxtContent: lines.join('\n') }));

describe('crawl-blocked-resources', () => {
  const blocked = async (...lines: string[]) => {
    const { status, details } = await judge(blockedResourcesRule, lines);
    return { status, rules: [...((details?.blockedResourcePaths as string[]) ?? []), ...((details?.blockedResourceExtensions as string[]) ?? [])] };
  };

  it.each([
    [['User-agent: Googlebot', 'User-agent: ExampleBot']],
    [['User-agent: *', 'User-agent: GPTBot', '', '# a comment', 'User-agent: CCBot']],
  ])('reads every User-agent line of a group: %j', async (agents) => {
    expect(await blocked(...agents, 'Disallow: /wp-includes/')).toEqual({ status: 'warn', rules: ['/wp-includes/'] });
  });

  it('ignores a group for other bots', async () => {
    expect((await blocked('User-agent: ExampleBot', 'User-agent: GPTBot', 'Disallow: /js/')).status).toBe('pass');
  });

  it('reads the group of a named engine in place of *', async () => {
    const open = ['User-agent: Googlebot', 'User-agent: Bingbot', 'Disallow: /admin/', ''];
    expect((await blocked(...open, 'User-agent: *', 'Disallow: /js/')).status).toBe('pass');
    // Bingbot has no group of its own here, so it obeys *
    expect(await blocked('User-agent: Googlebot', 'Disallow: /admin/', '', 'User-agent: *', 'Disallow: /js/')).toEqual({ status: 'warn', rules: ['/js/'] });
    expect(await blocked('User-agent: *', 'Disallow: /admin/', '', 'User-agent: Googlebot', 'Disallow: /*.css$')).toEqual({ status: 'warn', rules: ['/*.css$'] });
  });

  it.each([
    [['Disallow: /wp-content/', 'Allow: /wp-content/*.css', 'Allow: /wp-content/*.js']],
    [['Allow: /js/', 'Disallow: /js/']],
    [['Disallow: /js/', 'Allow: /js/*.js$']],
    [['Disallow: /*.js', 'Allow: /*.js$']],
  ])('passes a Disallow that an Allow opens: %j', async (rules) => {
    expect((await blocked('User-agent: *', ...rules)).status).toBe('pass');
  });

  it.each([
    [['Disallow: /wp-content/', 'Allow: /wp-content/uploads/'], ['/wp-content/']],
    [['Disallow: /wp-content/', 'Allow: /wp-content/*.css'], ['/wp-content/']],
    // The longer Disallow outranks the Allow
    [['Disallow: /assets/', 'Allow: /*.js$', 'Allow: /*.css$'], ['/assets/']],
    [['Allow: /wp-content/*.js', 'Allow: /wp-content/*.css', 'Disallow: /wp-content/', 'Disallow: /wp-content/plugins/private/'], ['/wp-content/plugins/private/']],
    [['Disallow: /*.js?ver='], ['/*.js?ver=']],
  ])('still reports one that stays shut: %j', async (rules, found) => {
    expect(await blocked('User-agent: *', ...rules)).toEqual({ status: 'warn', rules: found });
  });

  it('does not take JSON for JavaScript', async () => {
    expect((await blocked('User-agent: *', 'Disallow: /*.json$')).status).toBe('pass');
  });
});

describe('crawl-crawl-delay', () => {
  it('reads every User-agent line of a group', async () => {
    expect(await judge(crawlDelayRule, ['User-agent: Bingbot', 'User-agent: ExampleBot', 'Crawl-delay: 30'])).toMatchObject({ status: 'warn', details: { crawlDelay: 30, userAgent: 'Bingbot' } });
    expect((await judge(crawlDelayRule, ['User-agent: ExampleBot', 'Crawl-delay: 30'])).status).toBe('pass');
  });

  it('finds a long delay behind a short one, and names the group', async () => {
    const short = ['User-agent: *', 'Crawl-delay: 1', ''];
    expect(await judge(crawlDelayRule, [...short, 'User-agent: bingbot', 'Crawl-delay: 30'])).toMatchObject({ status: 'warn', details: { crawlDelay: 30, userAgent: 'Bingbot' } });
    expect(await judge(crawlDelayRule, short)).toMatchObject({ status: 'pass', details: { crawlDelay: 1, userAgent: '*' } });
  });
});

describe('several groups for one agent (css-tricks.com)', () => {
  const FILE = ['User-agent: *', 'Allow: /', '', 'User-agent: ExampleBot', 'Disallow: /', '', 'User-agent: *', 'Disallow: /wp-admin/', 'Disallow: /js/', '', 'User-agent: *', 'Crawl-delay: 20'];

  it('are read as one', async () => {
    const matcher = new RobotsMatcher(FILE.join('\n'), 'SEOmatorBot/9.0');
    expect(matcher.explain('https://css-tricks.test/wp-admin/x')).toEqual({ allowed: false, pattern: '/wp-admin/' });
    expect(matcher.isAllowed('https://css-tricks.test/a-guide/')).toBe(true);
    expect(matcher.crawlDelaySeconds).toBe(20);
    expect((await judge(blockedResourcesRule, FILE)).status).toBe('warn');
    expect((await judge(crawlDelayRule, FILE)).status).toBe('warn');
  });

  it('are still replaced by a group that names the crawler', () => {
    const matcher = new RobotsMatcher([...FILE, 'User-agent: SEOmatorBot', 'Disallow: /private/'].join('\n'), 'SEOmatorBot/9.0');
    expect(matcher.isAllowed('https://css-tricks.test/wp-admin/x')).toBe(true);
    expect(matcher.isAllowed('https://css-tricks.test/private/x')).toBe(false);
    expect(matcher.crawlDelaySeconds).toBeUndefined();
  });
});
