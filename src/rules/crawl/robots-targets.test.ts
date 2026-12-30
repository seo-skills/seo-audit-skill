/**
 * The checks that judge where a page points (canonical, hreflang, sitemap
 * entries) against robots.txt share one judge: the run's one reading of the
 * file, as Googlebot reads it, a target on another origin left to its own
 * host. A robots.txt that could not be read judges nothing.
 */
import { describe, it, expect } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { hreflangToDisallowedRule } from './hreflang-to-disallowed.js';
import { canonicalToDisallowedRule } from './canonical-to-disallowed.js';
import type { RobotsSnapshot } from '../../crawler/robots.js';
import type { AuditContext } from '../../types.js';

const ORIGIN = 'https://example.com';
const snapshot = (over: Partial<RobotsSnapshot> = {}): RobotsSnapshot => ({
  url: `${ORIGIN}/robots.txt`,
  origin: ORIGIN,
  outcome: 'ok',
  status: 200,
  content: 'User-agent: *\nDisallow: /de/\n',
  ...over,
});

const HREFLANG_PAGE =
  '<html lang="en"><head>' +
  `<link rel="alternate" hreflang="en" href="${ORIGIN}/">` +
  `<link rel="alternate" hreflang="de" href="${ORIGIN}/de/">` +
  '<link rel="alternate" hreflang="fr" href="https://example.fr/de/">' +
  '</head><body></body></html>';

async function home(html: string, robotsTxt: RobotsSnapshot, extra: Partial<AuditContext> = {}): Promise<AuditContext> {
  const { contexts } = await createTestSite([{ url: `${ORIGIN}/`, html }]);
  return Object.assign(contexts.get(`${ORIGIN}/`)!, { robotsTxt }, extra);
}

describe('hreflang and canonical targets against robots.txt', () => {
  it('flags a disallowed target on the same origin, uncrawled, and skips another host', async () => {
    const result = await hreflangToDisallowedRule.run(await home(HREFLANG_PAGE, snapshot()));
    expect(result.status).toBe('fail');
    expect(result.details).toMatchObject({ flagged: [{ code: 'de', url: `${ORIGIN}/de/` }], otherOriginTargets: 1 });
  });

  it('reads Googlebot\'s group, not the catch-all', async () => {
    const content = 'User-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /de/\n';
    const result = await hreflangToDisallowedRule.run(await home(HREFLANG_PAGE, snapshot({ content })));
    expect(result.status).toBe('pass');
  });

  it('allows every target when there is no robots.txt', async () => {
    const result = await hreflangToDisallowedRule.run(await home(HREFLANG_PAGE, snapshot({ outcome: 'absent', status: 404, content: '' })));
    expect(result.status).toBe('pass');
  });

  it('judges nothing when robots.txt answered with an error, and says why', async () => {
    const failed = snapshot({ outcome: 'error', status: 503, problem: 'HTTP 503', content: undefined });
    for (const [rule, html] of [
      [hreflangToDisallowedRule, HREFLANG_PAGE],
      [canonicalToDisallowedRule, `<html><head><link rel="canonical" href="${ORIGIN}/de/"></head></html>`],
    ] as const) {
      const result = await rule.run(await home(html, failed));
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('could-not-verify');
      expect(result.message).toContain(`${ORIGIN}/robots.txt returned HTTP 503`);
    }
  });

  it('does not judge a staging site, whose robots.txt blocks crawlers on purpose', async () => {
    const result = await hreflangToDisallowedRule.run(await home(HREFLANG_PAGE, snapshot({ content: 'User-agent: *\nDisallow: /\n' }), { staging: true }));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
  });

  it('flags a canonical that names a disallowed URL', async () => {
    const result = await canonicalToDisallowedRule.run(
      await home(`<html><head><link rel="canonical" href="${ORIGIN}/de/"></head></html>`, snapshot())
    );
    expect(result.status).toBe('fail');
  });
});
