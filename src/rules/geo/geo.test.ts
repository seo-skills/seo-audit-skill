import { describe, it, expect, vi, afterEach } from 'vitest';
import { aiBotAccessRule } from './ai-bot-access.js';
import { contentSignalsRule } from './content-signals.js';
import { payPerCrawlRule } from './pay-per-crawl.js';
import { noaiSignalsRule } from './noai-signals.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext } from '../../types.js';
import * as cheerio from 'cheerio';

const HTML = '<html><body><p>Fixture</p></body></html>';

function createContext(): AuditContext {
  return {
    url: 'https://example.com/',
    html: HTML,
    $: cheerio.load(HTML),
    headers: {},
    links: [],
    images: [],
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
  };
}

/** Serve the given robots.txt to the rule's own fetch */
function stubRobotsTxt(body: string | null): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      body === null
        ? new Response('', { status: 404 })
        : new Response(body, { status: 200, headers: { 'content-type': 'text/plain' } })
    )
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('aiBotAccessRule', () => {
  it('passes when robots.txt allows everything', async () => {
    stubRobotsTxt('User-agent: *\nDisallow:\n');
    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('pass');
  });

  it('flags a site that blocks current answer engines while allowing GPTBot', async () => {
    // Regression: the old bot list knew only the retired anthropic-ai and
    // Claude-Web, so a site blocking Claude-SearchBot and OAI-SearchBot scored a
    // clean pass while being invisible to ChatGPT search and Claude.
    stubRobotsTxt(
      [
        'User-agent: Claude-SearchBot',
        'Disallow: /',
        '',
        'User-agent: OAI-SearchBot',
        'Disallow: /',
        '',
        'User-agent: GPTBot',
        'Allow: /',
      ].join('\n')
    );

    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('warn');
    expect(result.details?.blockedCitationBots).toEqual(
      expect.arrayContaining(['Claude-SearchBot', 'OAI-SearchBot'])
    );
  });

  it('does not penalise blocking training-only crawlers', async () => {
    // Opting out of model training is a policy choice, not an SEO defect.
    stubRobotsTxt(
      [
        'User-agent: GPTBot',
        'Disallow: /',
        '',
        'User-agent: CCBot',
        'Disallow: /',
        '',
        'User-agent: Applebot-Extended',
        'Disallow: /',
      ].join('\n')
    );

    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('pass');
    expect(result.details?.blockedTrainingBots).toEqual(
      expect.arrayContaining(['GPTBot', 'CCBot', 'Applebot-Extended'])
    );
    expect(result.details?.blockedCitationBots).toEqual([]);
  });

  it('FIXED takes the crawlers that collect for training for that, not for answer engines', async () => {
    stubRobotsTxt('User-agent: ClaudeBot\nUser-agent: Amazonbot\nDisallow: /\n');
    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('pass');
    expect(result.details?.blockedTrainingBots).toEqual(['ClaudeBot', 'Amazonbot']);
  });

  it.each(['Claude-SearchBot', 'Claude-User', 'Amzn-SearchBot', 'Amzn-User', 'PerplexityBot'])('warns when %s is blocked', async (bot) => {
    stubRobotsTxt(`User-agent: ${bot}\nDisallow: /\n`);
    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('warn');
    expect(result.details?.blockedCitationBots).toEqual([bot]);
  });

  it('fails when a blanket wildcard disallow blocks every answer engine', async () => {
    stubRobotsTxt('User-agent: *\nDisallow: /\n');
    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('fail');
  });

  it('passes when robots.txt is missing', async () => {
    stubRobotsTxt(null);
    const result = await aiBotAccessRule.run(createContext());
    expect(result.status).toBe('pass');
  });
});

describe('payPerCrawlRule', () => {
  const run = (headers: Record<string, string>) => payPerCrawlRule.run(createTestContext('<html></html>', { statusCode: 402, headers }));

  it('FIXED reads the payment terms of an x402 answer', async () => {
    expect((await run({ 'PAYMENT-REQUIRED': 'eyJ4NDAyVmVyc2lvbiI6Mn0=' })).status).toBe('pass');
  });

  it('warns when the answer names no terms', async () => {
    expect((await run({})).status).toBe('warn');
    expect((await run({ 'payment-required': ' ' })).status).toBe('warn');
  });
});

describe('contentSignalsRule', () => {
  it('is not measured when robots.txt was not fetched', async () => {
    const result = await contentSignalsRule.run(createTestContext('<html></html>'));
    expect(result.status).toBe('not-measured');
    expect(result.weight).toBe(0);
  });

  it('passes when robots.txt has no Content-Signal', async () => {
    const result = await contentSignalsRule.run(
      createTestContext('<html></html>', { robotsTxtContent: 'User-agent: *\nDisallow:\n' })
    );
    expect(result.status).toBe('pass');
  });

  it('warns on a value that is not yes or no', async () => {
    const result = await contentSignalsRule.run(
      createTestContext('<html></html>', {
        robotsTxtContent: 'Content-Signal: ai-train=maybe\n',
      })
    );
    expect(result.status).toBe('warn');
  });

  it('warns when ai-train=yes contradicts a training-crawler block', async () => {
    const result = await contentSignalsRule.run(
      createTestContext('<html></html>', {
        robotsTxtContent: 'User-agent: GPTBot\nDisallow: /\n\nContent-Signal: ai-train=yes\n',
      })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('ai-train=yes');
  });

  it('passes ai-train=no next to a training-crawler block', async () => {
    const result = await contentSignalsRule.run(
      createTestContext('<html></html>', {
        robotsTxtContent: 'User-agent: GPTBot\nDisallow: /\n\nContent-Signal: ai-train=no\n',
      })
    );
    expect(result.status).toBe('pass');
  });
});

describe('noaiSignalsRule', () => {
  it('passes when the page declares no opt-out', async () => {
    const result = await noaiSignalsRule.run(createTestContext('<html><head></head></html>'));
    expect(result.status).toBe('pass');
    expect(result.details?.directives).toEqual([]);
  });

  it('reports noai without warning', async () => {
    const html = '<html><head><meta name="robots" content="noai, noimageai"></head></html>';
    const result = await noaiSignalsRule.run(createTestContext(html));
    expect(result.status).toBe('pass');
    expect(result.details?.directives).toEqual(expect.arrayContaining(['noai', 'noimageai']));
  });
});
