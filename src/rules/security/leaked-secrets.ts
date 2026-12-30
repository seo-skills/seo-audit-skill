import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

interface LeakedSecret {
  /** Secret type/provider */
  type: string;
  /** Masked match value */
  match: string;
  /** Surrounding text, the secret masked in it too */
  context: string;
}

/**
 * Where a key can start: not in the middle of a longer run of letters, as the
 * same letters are by chance in an embedded font or image, or as `key-…` is in
 * a class name. The escapes `%3D` and `\\n` end in a letter and start one.
 */
const START = String.raw`(?:(?<=%[0-9A-Fa-f]{2}|\\[nrt])|(?<![\w+/-]))`;
/** An account's ID also follows a slash, in the address of its API */
const AFTER_SLASH = START.replace('+/-', '+-');
const END = String.raw`(?![\w+=-])`;
const whole = (key: string, before = START): RegExp => new RegExp(before + key + END, 'g');

/** A login in an address */
const LOGIN = /^[a-z+]+:\/\/([^:]+):([^@]+)@(.+)$/i;
/** Names nobody can register, kept for documentation and tests (RFC 2606 and RFC 6761) */
const RESERVED_HOST = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid)$/i;
/** What a manual writes where the reader's own login goes */
const PLACEHOLDER_LOGIN = /^(?:user(?:name)?:pass(?:word|wd)?)$/i;

/** Whether a login is an example in a manual, not one that opens anything */
function isExampleLogin(value: string): boolean {
  const [, user, password, host] = LOGIN.exec(value) ?? [];
  return host !== undefined && (RESERVED_HOST.test(host) || PLACEHOLDER_LOGIN.test(`${user}:${password}`));
}

/** The first characters of a key that its header line announces */
const KEY_BODY = /[A-Za-z0-9+/]{40}/;

/** Whether a key follows its `BEGIN` line: a manual often shows the line with dots under it */
function hasKeyBody(content: string, from: number): boolean {
  const end = content.indexOf('-----', from);
  return KEY_BODY.test(content.slice(from, end === -1 || end > from + 600 ? from + 600 : end).replace(/\\[nr]|&#1[03];|<br\s*\/?>/g, '\n'));
}

/**
 * Patterns for detecting common secrets.
 * Each pattern targets a specific provider or secret type.
 */
const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp; isReal?: (value: string, content: string, end: number) => boolean }> = [
  // AWS
  { name: 'AWS Access Key', pattern: whole('AKIA[0-9A-Z]{16}') },
  { name: 'AWS Secret Key', pattern: /aws_secret_access_key\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})["']?/gi },

  // Google
  { name: 'Google OAuth Client Secret', pattern: /GOCSPX-[A-Za-z0-9_-]{28}/g },

  // GitHub
  { name: 'GitHub Token', pattern: /gh[pousr]_[A-Za-z0-9_]{36,}/g },

  // Stripe
  { name: 'Stripe Secret Key', pattern: /sk_live_[0-9a-zA-Z]{24,}/g },
  { name: 'Stripe Restricted Key', pattern: /rk_live_[0-9a-zA-Z]{24,}/g },

  // Slack
  { name: 'Slack Token', pattern: /xox[baprs]-[0-9]{10,13}-[0-9]{10,13}[a-zA-Z0-9-]*/g },
  { name: 'Slack Webhook', pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[a-zA-Z0-9]{20,}/g },

  // Twilio
  { name: 'Twilio API Key', pattern: whole('SK[a-f0-9]{32}', AFTER_SLASH) },
  { name: 'Twilio Account SID', pattern: whole('AC[a-f0-9]{32}', AFTER_SLASH) },

  // SendGrid
  { name: 'SendGrid API Key', pattern: /SG\.[a-zA-Z0-9_-]{22}\.[a-zA-Z0-9_-]{43}/g },

  // Mailgun
  { name: 'Mailgun API Key', pattern: whole('key-[0-9a-zA-Z]{32}') },

  // NPM
  { name: 'NPM Token', pattern: /npm_[A-Za-z0-9]{36}/g },

  // Private Keys
  { name: 'RSA Private Key', pattern: /-----BEGIN RSA PRIVATE KEY-----/g, isReal: (_, content, end) => hasKeyBody(content, end) },
  { name: 'SSH Private Key', pattern: /-----BEGIN (?:OPENSSH|EC|DSA|PGP) PRIVATE KEY-----/g, isReal: (_, content, end) => hasKeyBody(content, end) },
  { name: 'PEM Private Key', pattern: /-----BEGIN PRIVATE KEY-----/g, isReal: (_, content, end) => hasKeyBody(content, end) },

  // Generic patterns (stricter to avoid false positives)
  // Basic Auth: username must be alphanumeric, password must not contain / or quotes, host must have a dot.
  // `https://mailto:ann@example.com` is an email link with https:// put before it, no user name and password
  { name: 'Basic Auth in URL', pattern: /https?:\/\/(?!(?:mailto|tel|sms):)[a-zA-Z0-9_-]+:[^/@\s"'<>]+@[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)+/gi, isReal: (value) => !isExampleLogin(value) },
  { name: 'Bearer Token (JWT)', pattern: /bearer\s+eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/gi },

  // Database connection strings (stricter: username alphanumeric, password no slashes, host must have dot or be localhost)
  { name: 'MongoDB URI', pattern: /mongodb(?:\+srv)?:\/\/[a-zA-Z0-9_-]+:[^/@\s"'<>]+@(?:localhost|[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)+)/gi, isReal: (value) => !isExampleLogin(value) },
  { name: 'PostgreSQL URI', pattern: /postgres(?:ql)?:\/\/[a-zA-Z0-9_-]+:[^/@\s"'<>]+@(?:localhost|[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)+)/gi, isReal: (value) => !isExampleLogin(value) },
  { name: 'MySQL URI', pattern: /mysql:\/\/[a-zA-Z0-9_-]+:[^/@\s"'<>]+@(?:localhost|[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)+)/gi, isReal: (value) => !isExampleLogin(value) },

  // Shopify
  { name: 'Shopify Access Token', pattern: /shpat_[a-fA-F0-9]{32}/g },
  { name: 'Shopify Shared Secret', pattern: /shpss_[a-fA-F0-9]{32}/g },
];

/**
 * Google values a page is meant to carry: a Maps key, a Firebase app's key and
 * database address. They grant what their owner allows, and the page cannot
 * show whether that is limited, so they are named and not called leaked.
 * (cloud.google.com, "Manage API keys"; firebase.google.com, "Learn about using
 * and managing API keys for Firebase".)
 */
const BROWSER_KEYS: Array<{ name: string; pattern: RegExp; check: string }> = [
  { name: 'Google API Key', pattern: whole('AIza[0-9A-Za-z_-]{35}'), check: 'limit it to this website and to the APIs it needs' },
  // From the start of a host name, which is 63 characters at most: tried from every
  // letter of an embedded image, the search takes minutes
  { name: 'Firebase URL', pattern: /(?<![a-z0-9-])[a-z0-9-]{1,63}\.firebaseio\.com/gi, check: 'check that its security rules refuse strangers' },
];

/** A key to a payment account's test data: it moves no money, and many a page shows one in a code sample */
const TEST_KEY = /[sr]k_test_[0-9a-zA-Z]{24,}/g;

/** An OAuth client ID: Google's sign-in button is set up by writing it in the page */
const PUBLIC_IDENTIFIER = /(?<![0-9])[0-9]+-[0-9A-Za-z_]{32}\.apps\.googleusercontent\.com/g;

/**
 * Mask a secret value for safe display.
 */
function maskSecret(value: string): string {
  if (value.length <= 12) {
    return value.slice(0, 4) + '****';
  }
  return value.slice(0, 8) + '...' + value.slice(-4);
}

/** How much text before and after a secret says where it stands, and how much is read to see another one there whole */
const AROUND = 20;
const READ_AROUND = 600;

/** Every secret of a text masked, real or not: what is left can be shown */
function maskAll(text: string): string {
  const patterns = [...SECRET_PATTERNS, ...BROWSER_KEYS].map(({ pattern }) => pattern);
  return [...patterns, TEST_KEY].reduce((masked, pattern) => masked.replace(new RegExp(pattern.source, pattern.flags), maskSecret), text);
}

/** Where a secret stands, with the secret itself and any other beside it masked. After the first line of a private key stands the key */
function contextOf(content: string, from: number, value: string): string {
  const to = from + value.length;
  const before = maskAll(content.slice(Math.max(0, from - READ_AROUND), from)).slice(-AROUND);
  const after = value.startsWith('-----BEGIN') ? '' : maskAll(content.slice(to, to + READ_AROUND)).slice(0, AROUND);
  return `${before}${maskSecret(value)}${after}`.replace(/\s+/g, ' ').trim();
}

/**
 * Rule: Leaked Secrets
 *
 * Scans HTML and inline JavaScript for API keys, tokens and passwords left in public view.
 * This is a critical security issue that requires immediate action.
 */
export const leakedSecretsRule = defineRule({
  id: 'security-leaked-secrets',
  name: 'Leaked Secrets',
  description: 'Scans HTML and inline scripts for API keys, tokens and passwords left in public view',
  category: 'security',
  weight: 10,
  run: (context: AuditContext) => {
    const { $, html } = context;

    const leakedSecrets: LeakedSecret[] = [];
    const seenMatches = new Set<string>();

    // Get all inline script content
    const scriptContent: string[] = [];
    $('script:not([src])').each((_, el) => {
      const content = $(el).html();
      if (content) scriptContent.push(content);
    });

    // Combine HTML and scripts for scanning
    const contentToScan = html + '\n' + scriptContent.join('\n');

    for (const { name, pattern, isReal } of SECRET_PATTERNS) {
      // Reset regex state for global patterns
      pattern.lastIndex = 0;

      let match;
      let matchCount = 0;

      while ((match = pattern.exec(contentToScan)) !== null && matchCount < 5) {
        const matchValue = match[0];
        if (isReal && !isReal(matchValue, contentToScan, pattern.lastIndex)) continue;

        // Skip duplicates
        if (seenMatches.has(matchValue)) continue;
        seenMatches.add(matchValue);

        // Get surrounding context
        const contextStr = contextOf(contentToScan, match.index, matchValue);

        leakedSecrets.push({
          type: name,
          match: maskSecret(matchValue),
          context: contextStr.slice(0, 60) + (contextStr.length > 60 ? '...' : ''),
        });

        matchCount++;
      }
    }

    const publicIdentifiers = [...new Set(contentToScan.match(PUBLIC_IDENTIFIER) ?? [])].slice(0, 5);
    const browserKeys = BROWSER_KEYS.flatMap(({ name, pattern, check }) =>
      [...new Set(contentToScan.match(pattern) ?? [])].slice(0, 5).map((value) => ({ type: name, match: maskSecret(value), check }))
    );
    const testKeys = [...new Set(contentToScan.match(TEST_KEY) ?? [])].slice(0, 5).map((value) => ({ type: 'Stripe Test Key', match: maskSecret(value) }));
    const known = {
      ...(testKeys.length > 0 && { testKeys }),
      ...(browserKeys.length > 0 && { browserKeys }),
      ...(publicIdentifiers.length > 0 && { publicIdentifiers }),
    };

    if (leakedSecrets.length === 0 && browserKeys.length + testKeys.length > 0) {
      const found = [
        ...(browserKeys.length > 0 ? [counted(browserKeys.length, 'browser key')] : []),
        ...(testKeys.length > 0 ? [counted(testKeys.length, 'payment test key')] : []),
      ];
      const checks = new Set(browserKeys.map(({ type, check }) => `${type}: ${check}`));
      if (testKeys.length > 0) checks.add('Stripe Test Key: it moves no money, but replace it if it opens the test data of your own account');
      return warn('security-leaked-secrets', `No secret found, but ${found.join(' and ')} anyone can copy. ${[...checks].join('; ')}`, known);
    }

    if (leakedSecrets.length === 0) {
      return pass('security-leaked-secrets', 'No exposed secrets detected', {
        patternsChecked: SECRET_PATTERNS.length + BROWSER_KEYS.length + 1,
        ...known,
      });
    }

    // Group by type for summary
    const byType = leakedSecrets.reduce((acc, secret) => {
      acc[secret.type] = (acc[secret.type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    return fail(
      'security-leaked-secrets',
      `Found ${counted(leakedSecrets.length, 'potential exposed secret')}`,
      {
        secrets: leakedSecrets.slice(0, 10),
        totalSecrets: leakedSecrets.length,
        byType,
        ...known,
      }
    );
  },
});
