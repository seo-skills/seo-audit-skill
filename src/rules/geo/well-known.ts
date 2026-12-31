import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { leftOpen, looksLikeHtml, probeOnce, type ProbeResult } from './probe.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { linkHeaderLinks } from '../../pages/indexability.js';

const MANIFESTS = [
  '/.well-known/mcp.json',
  // Not a settled standard: the path some MCP servers publish their card under
  '/.well-known/mcp/server-card.json',
  '/.well-known/agent-card.json',
  '/.well-known/agent.json',
];
/** What a page's `Link` header calls such a manifest, wherever it is served */
const MANIFEST_REL = /(?:^|\s)(?:agent-card|mcp-server-card)(?:\s|$)/i;
const LEGACY = '/.well-known/ai-plugin.json';

/**
 * Rule: Well-known agent manifests
 *
 * Probes once per origin for an MCP server card or an agent card, and reads the
 * page's own `Link` header, which may name one under another path. A leftover
 * ChatGPT plugin file with no current manifest is called out on its own. When
 * nothing was found and the server left one of the paths open, it is not known.
 */
export const wellKnownAgentRule = defineRule({
  id: 'geo-well-known',
  name: 'Well-Known Agent Manifest',
  description: 'Checks for an MCP or agent-card manifest under .well-known',
  category: 'geo',
  weight: 1,
  run: async (context: AuditContext) => {
    const origin = siteOriginOf(context);
    if (!origin) {
      return pass('geo-well-known', 'Page URL has no origin to probe', { found: false });
    }

    const found: string[] = [];
    const checks: Array<{ path: string; result: ProbeResult | null }> = [];
    for (const path of MANIFESTS) {
      const result = await probeOnce(context, `${origin}${path}`, {});
      checks.push({ path, result });
      if (result && result.status === 200 && !looksLikeHtml(result)) found.push(path);
    }

    if (found.length > 0) {
      return pass('geo-well-known', `Agent manifest found: ${found.join(', ')}`, { found });
    }

    const declared = linkHeaderLinks(context.headers['link']).filter(({ params }) => MANIFEST_REL.test(params['rel'] ?? '')).map(({ target }) => target);
    if (declared.length > 0) {
      return pass('geo-well-known', `The page's Link header names an agent manifest: ${declared.join(', ')}`, { found: declared });
    }

    const legacy = await probeOnce(context, `${origin}${LEGACY}`, {});
    if (legacy && legacy.status === 200 && !looksLikeHtml(legacy)) {
      return warn('geo-well-known', 'Only a legacy ai-plugin.json manifest was found', {
        found: [LEGACY],
        recommendation: 'Replace the ChatGPT plugin file with an MCP server card or an agent card.',
      });
    }

    const open = await leftOpen(context, checks);
    if (open.length > 0) {
      const asked = open.map(({ path, why }) => `${path} (${why})`).join(', ');
      return notMeasured('geo-well-known', `Whether there is an agent manifest is not known: ${asked}`, { found: [], unanswered: open.map(({ path }) => path) }, 'could-not-verify');
    }

    return warn('geo-well-known', `No MCP or agent-card manifest under ${origin}/.well-known`, {
      found: [],
      recommendation: 'Publish /.well-known/mcp.json or /.well-known/agent-card.json if agents should call this site.',
    });
  },
});
