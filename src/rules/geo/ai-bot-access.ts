import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { noAnswer } from '../no-answer.js';
import { brokeDown } from './probe.js';
import { noRulesWords, readRobotsTxt, robotsTxtUrlOf } from '../../crawler/robots.js';
import { counted } from '../count.js';
import { blockedBots as blockedOf } from './blocked-bots.js';

/**
 * Known AI crawler user-agent identifiers.
 * These are the primary bots used by generative AI platforms to index web content.
 */
/**
 * Known AI crawlers, split by what blocking them actually costs you.
 *
 * `citation` bots fetch pages to answer a user's question right now, and the
 * answer can cite you. Blocking one removes you from that surface outright.
 *
 * `training` bots collect corpora for model training. Blocking those is a
 * legitimate, common editorial choice with no direct effect on AI-search
 * visibility, so it should not be reported the same way.
 */
export const AI_BOTS_BY_PURPOSE = {
  citation: [
    'OAI-SearchBot', // ChatGPT search index
    'ChatGPT-User', // ChatGPT user-triggered browsing
    'PerplexityBot',
    'Perplexity-User',
    'Claude-User',
    'Claude-SearchBot',
    'Google-Extended', // gates Gemini and AI Overviews grounding
    'DuckAssistBot',
    'MistralAI-User',
    'Amzn-SearchBot',
    'Amzn-User',
    'Applebot',
    'YouBot',
  ],
  training: [
    'GPTBot',
    'ClaudeBot', // Claude-SearchBot and Claude-User fetch for answers
    'Amazonbot', // Amzn-SearchBot and Amzn-User fetch for answers
    'Google-CloudVertexBot',
    'Applebot-Extended',
    'meta-externalagent',
    'FacebookBot',
    'CCBot',
    'Bytespider',
    'cohere-ai',
    'Diffbot',
    'Timpibot',
    'omgili',
    'anthropic-ai', // retired, still seen in robots.txt
    'Claude-Web', // retired, still seen in robots.txt
  ],
} as const;

const AI_BOTS = [
  ...AI_BOTS_BY_PURPOSE.citation,
  ...AI_BOTS_BY_PURPOSE.training,
] as const;

const CITATION_BOTS: readonly string[] = AI_BOTS_BY_PURPOSE.citation;

/**
 * Rule: AI Bot Access
 *
 * Checks whether the site's robots.txt blocks AI crawlers. Blocking
 * generative-AI bots prevents content from appearing in AI-generated
 * answers (ChatGPT, Perplexity, Google AI Overviews, etc.).
 *
 * This rule reads /robots.txt and asks, for each known AI bot, whether the
 * group that governs it disallows the whole site.
 *
 * Scoring is based on answer-engine crawlers, not training crawlers:
 * - No answer engine blocked: pass (even if training crawlers are blocked)
 * - Some answer engines blocked: warn
 * - Every answer engine blocked: fail
 * - robots.txt not read (no answer, 429, 5xx): not measured, since a crawler that
 *   cannot read it may stay away from the whole site (RFC 9309, 2.3.1.4)
 */
export const aiBotAccessRule = defineRule({
  id: 'geo-ai-bot-access',
  name: 'AI Bot Access',
  description:
    'Checks whether robots.txt blocks AI answer engines (OAI-SearchBot, PerplexityBot, Claude-SearchBot, Google-Extended). Training-only crawlers such as GPTBot and ClaudeBot are reported but not penalised.',
  category: 'geo',
  weight: 20,
  run: async (context: AuditContext) => {
    const robotsTxtUrl = robotsTxtUrlOf(context);

    let robotsContent: string | null = null;
    let status = 0;

    try {
      const result = await readRobotsTxt(context);
      status = result.statusCode;
      if (result.statusCode === 200) {
        robotsContent = result.html;
      } else if (result.statusCode === 0 || brokeDown(result.statusCode)) {
        return noAnswer('geo-ai-bot-access', robotsTxtUrl, result.statusCode === 0 ? 'no HTTP status' : `HTTP ${result.statusCode}`);
      }
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      return noAnswer('geo-ai-bot-access', robotsTxtUrl, error);
    }

    if (robotsContent === null) {
      return pass(
        'geo-ai-bot-access',
        `${noRulesWords(status)}, so AI bots are not blocked`,
        {
          robotsTxtUrl,
          robotsTxtAccessible: false,
          statusCode: status,
          blockedBots: [],
          totalBotsChecked: AI_BOTS.length,
        }
      );
    }

    const blockedBots = blockedOf(robotsContent, AI_BOTS);
    const allowedBots = AI_BOTS.filter((bot) => !blockedBots.includes(bot));
    const blockedCitationBots = blockedBots.filter((bot) => CITATION_BOTS.includes(bot));
    const blockedTrainingBots = blockedBots.filter((bot) => !CITATION_BOTS.includes(bot));

    const details: Record<string, unknown> = {
      robotsTxtUrl,
      robotsTxtAccessible: true,
      blockedBots,
      allowedBots,
      blockedCitationBots,
      blockedTrainingBots,
      totalBotsChecked: AI_BOTS.length,
      citationBotsChecked: CITATION_BOTS.length,
      blockedCount: blockedBots.length,
    };

    if (blockedBots.length === 0) {
      return pass('geo-ai-bot-access', 'AI bots are not blocked in robots.txt', details);
    }

    // Every citation-capable bot blocked: the site cannot appear in AI answers.
    if (blockedCitationBots.length >= CITATION_BOTS.length) {
      return fail(
        'geo-ai-bot-access',
        `All ${CITATION_BOTS.length} AI answer engines are blocked in robots.txt - this site cannot be cited in AI-generated answers`,
        {
          ...details,
          recommendation:
            'Allow the answer-engine crawlers (OAI-SearchBot, PerplexityBot, Claude-SearchBot, Google-Extended) to appear in AI answers. Training crawlers such as GPTBot and ClaudeBot can stay blocked if that is your policy.',
        }
      );
    }

    if (blockedCitationBots.length > 0) {
      return warn(
        'geo-ai-bot-access',
        `${counted(blockedCitationBots.length, 'AI answer engine')} blocked in robots.txt: ${blockedCitationBots.join(', ')}`,
        {
          ...details,
          recommendation:
            'These crawlers fetch pages to answer user questions and can cite you. Blocking them removes this site from those answers.',
        }
      );
    }

    // Only training crawlers blocked - a deliberate policy, not an SEO defect.
    return pass(
      'geo-ai-bot-access',
      `Answer-engine crawlers are allowed; ${counted(blockedTrainingBots.length, 'training-only crawler')} blocked: ${blockedTrainingBots.join(', ')}`,
      {
        ...details,
        note: 'Blocking training-only crawlers does not affect visibility in AI answers.',
      }
    );
  },
});
