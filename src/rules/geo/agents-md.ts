import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { looksLikeHtml, probeOnce } from './probe.js';
import { siteOriginOf } from '../../crawler/robots.js';

const PATHS = ['/AGENTS.md', '/.well-known/AGENTS.md', '/docs/AGENTS.md'];

/**
 * Rule: AGENTS.md
 *
 * Looks once per origin for an instructions file coding agents can read.
 * An HTML document at that path is a single-page fallback, not the file.
 */
export const agentsMdRule = defineRule({
  id: 'geo-agents-md',
  name: 'AGENTS.md',
  description: 'Checks that the origin publishes an AGENTS.md file rather than an HTML fallback',
  category: 'geo',
  weight: 2,
  run: async (context: AuditContext) => {
    const origin = siteOriginOf(context);
    if (!origin) {
      return pass('geo-agents-md', 'Page URL has no origin to probe', { found: false });
    }

    const checks = await Promise.all(
      PATHS.map(async (path) => {
        const result = await probeOnce(context, `${origin}${path}`, {});
        return { path, result };
      })
    );

    const real = checks.find(
      (check) => check.result && check.result.status === 200 && !looksLikeHtml(check.result)
    );
    if (real) {
      return pass('geo-agents-md', `AGENTS.md found at ${real.path}`, { path: real.path });
    }

    const html = checks.find(
      (check) => check.result && check.result.status === 200 && looksLikeHtml(check.result)
    );
    if (html) {
      return warn('geo-agents-md', `${html.path} returned an HTML document instead of the instructions file`, {
        path: html.path,
        recommendation: 'Serve AGENTS.md as text or Markdown, not the site HTML fallback.',
      });
    }

    const silent = checks.filter(({ result }) => result === null).map(({ path }) => path);
    if (silent.length > 0) {
      return notMeasured('geo-agents-md', `No answer for ${silent.join(', ')}, and no AGENTS.md at the other usual paths`, { paths: PATHS, unanswered: silent }, 'could-not-verify');
    }

    return warn('geo-agents-md', 'No AGENTS.md at the usual paths', {
      paths: PATHS,
      recommendation: 'Add /AGENTS.md describing how an agent should use this site.',
    });
  },
});
