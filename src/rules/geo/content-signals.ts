import type { AuditContext } from '../../types.js';
import { noRulesWords } from '../../crawler/robots.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { blockedBots } from './blocked-bots.js';

const YES_OR_NO = ['yes', 'no'];

/**
 * The keys and what each may say. `use` is on trial at Cloudflare, whose managed
 * robots.txt writes it; the draft itself has the other three.
 */
const KNOWN_KEYS = new Map([
  ['search', YES_OR_NO],
  ['ai-input', YES_OR_NO],
  ['ai-train', YES_OR_NO],
  ['use', ['immediate', 'reference', 'full']],
]);

/**
 * Training crawlers. Blocking these while declaring ai-train=yes contradicts
 * the policy the file just stated.
 */
const TRAINING_BOTS = ['GPTBot', 'CCBot', 'Google-Extended', 'ClaudeBot', 'Bytespider'];

interface SignalParse {
  present: boolean;
  pairs: Map<string, string>;
  errors: string[];
}

function parseSignals(content: string): SignalParse {
  const pairs = new Map<string, string>();
  const errors: string[] = [];
  let present = false;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const match = /^content-signal:\s*(.*)$/i.exec(line);
    if (!match) continue;
    present = true;
    const body = match[1].trim();
    if (!body) {
      errors.push('empty Content-Signal');
      continue;
    }
    for (const part of body.split(',')) {
      const token = part.trim();
      const kv = /^([a-z0-9-]+)\s*=\s*([a-z]+)$/i.exec(token);
      const key = kv?.[1].toLowerCase() ?? '';
      const value = kv?.[2].toLowerCase() ?? '';
      const allowed = KNOWN_KEYS.get(key);
      if (allowed?.includes(value)) pairs.set(key, value);
      else if (!allowed && YES_OR_NO.includes(value)) errors.push(`unknown key ${key}`);
      else errors.push(token || 'empty token');
    }
  }

  // Written once per group of crawlers, one mistake is still one
  return { present, pairs, errors: [...new Set(errors)] };
}

/**
 * Rule: Content-Signal in robots.txt
 *
 * Absence is fine: the directive is optional. A typo, an unknown key, or
 * ai-train=yes next to a blanket disallow of a training crawler is not.
 * A site without robots.txt has no directive; one whose robots.txt could not be
 * read is not measured.
 */
export const contentSignalsRule = defineRule({
  id: 'geo-content-signals',
  name: 'Content-Signal Policy',
  description:
    'Checks robots.txt Content-Signal syntax and contradictions with training-crawler blocks',
  category: 'geo',
  weight: 6,
  run: (context: AuditContext) => {
    const absent = context.robotsTxtStatus === 'absent';
    const content = absent ? '' : context.robotsTxtContent;
    if (content === undefined) {
      return notMeasured(
        'geo-content-signals',
        'robots.txt could not be read, so Content-Signal cannot be checked',
        { reason: 'robotsTxtContent missing' },
        'could-not-verify'
      );
    }

    const parsed = parseSignals(content);
    const blocked = blockedBots(content, TRAINING_BOTS);
    const train = parsed.pairs.get('ai-train');
    const contradiction = train === 'yes' && blocked.length > 0;

    const details = {
      present: parsed.present,
      signals: Object.fromEntries(parsed.pairs),
      errors: parsed.errors,
      blockedTrainingBots: blocked,
    };

    if (!parsed.present) {
      return pass('geo-content-signals', absent ? `${noRulesWords(context.robotsTxt?.status)}, so no Content-Signal directive` : 'robots.txt has no Content-Signal directive', details);
    }

    if (parsed.errors.length > 0 || contradiction) {
      const parts = [...parsed.errors];
      if (contradiction) {
        parts.push(`ai-train=yes while ${blocked.join(', ')} ${blocked.length === 1 ? 'is' : 'are'} disallowed`);
      }
      return warn('geo-content-signals', `Content-Signal problem: ${parts.join('; ')}`, {
        ...details,
        recommendation:
          'Use search, ai-input, and ai-train with yes or no, and use with immediate, reference or full. If training crawlers are disallowed, set ai-train=no.',
      });
    }

    return pass('geo-content-signals', 'Content-Signal directive is consistent', details);
  },
});
