/**
 * The fix a rule prints follows its verdict.
 *
 * `seomator explain`, the console and the LLM report (MCP `get_audit`) print
 * a rule's fix text beside its finding. When a rule stops flagging something
 * it used to flag, the old advice must go too: an agent that reads "add an
 * integrity hash to cross-origin scripts" will add one to a tag manager and
 * break it at the next publish.
 *
 * Each case runs the rule on a page that still offends and on the corrected
 * page, stores both audits, and reads them back through `get_audit`: the
 * offending one shows the new fix, the corrected one has no issue for the rule.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { createMcpServer } from '../mcp/server.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { explainRule, type RuleExplanation } from '../rules/explain.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { closeAuditsDatabase } from '../storage/audits-db/index.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import type { AuditContext, AuditResult, InboundEdge, RuleResult, SiteContext } from '../types.js';

interface FixCase {
  ruleId: string;
  /** A page the rule still flags */
  offending: () => AuditContext | Promise<AuditContext>;
  /** The same page, corrected */
  corrected: () => AuditContext | Promise<AuditContext>;
  /** Words the new fix text carries */
  fix: string;
  /** Advice the old fix text gave and the new one must not */
  withdrawn?: string;
}

const PAGE = 'https://example.com/page';
const page = (html: string, overrides: Partial<AuditContext> = {}) => createTestContext(html, { url: PAGE, ...overrides });

/** A crawl in which `edges` point at PAGE */
const inboundSite = (edges: InboundEdge[]): SiteContext => ({
  entryUrl: 'https://example.com/',
  pageCount: 3,
  depthByUrl: new Map(),
  inboundLinksByUrl: new Map([[PAGE, new Set(edges.map((edge) => edge.from))]]),
  outboundLinksByUrl: new Map(),
  inboundEdgesByUrl: new Map([[PAGE, edges]]),
  normalize: (url) => url,
});

const CASES: FixCase[] = [
  {
    ruleId: 'security-mixed-content',
    offending: () => page('<html><body><script src="http://cdn.example.net/x.js"></script></body></html>'),
    corrected: () => page('<html><body><script src="https://cdn.example.net/x.js"></script></body></html>'),
    fix: 'over https://',
    // security-protocol-relative asks to remove these
    withdrawn: 'protocol-relative',
  },
  {
    ruleId: 'perf-js-file-size',
    offending: () => page(`<html><body><script>var a="${'x'.repeat(200_000)}"</script></body></html>`),
    corrected: () => page('<html><body><script src="/a.js"></script></body></html>'),
    fix: 'Move large inline scripts into files',
    withdrawn: 'tree shaking',
  },
  {
    ruleId: 'security-sri',
    offending: () => page('<html><body><script src="https://cdn.jsdelivr.net/npm/x@1.2.3/x.js"></script></body></html>'),
    corrected: () =>
      page('<html><body><script src="https://cdn.jsdelivr.net/npm/x@1.2.3/x.js" integrity="sha384-abc" crossorigin="anonymous"></script></body></html>'),
    fix: 'public CDN at an exact version',
    withdrawn: 'to cross-origin scripts and stylesheets',
  },
  {
    ruleId: 'core-canonical-loop',
    offending: () => page('<html><head><link rel="canonical" href="https://example.com/other"></head></html>'),
    corrected: () => page(`<html><head><link rel="canonical" href="${PAGE}"></head></html>`),
    fix: 'point its canonical at itself',
    withdrawn: 'Break the canonical loop',
  },
  {
    ruleId: 'redirect-broken',
    offending: () =>
      page('<html></html>', {
        statusCode: 404,
        redirectChain: [
          { url: PAGE, statusCode: 301 },
          { url: 'https://example.com/gone', statusCode: 404 },
        ],
      }),
    corrected: () =>
      page('<html></html>', {
        statusCode: 200,
        redirectChain: [
          { url: PAGE, statusCode: 301 },
          { url: 'https://example.com/new', statusCode: 200 },
        ],
      }),
    fix: 'not a broken redirect',
  },
  {
    ruleId: 'links-local-file',
    offending: () => page('<html><body><a href="file:///C:/site/page.html">Page</a></body></html>'),
    corrected: () => page('<html><body><a href="/home/">Home</a></body></html>'),
    fix: 'site routes such as /home/ are fine',
  },
  {
    ruleId: 'core-nosnippet',
    offending: () => page('<html><head><meta name="robots" content="max-snippet:0"></head></html>'),
    corrected: () => page('<html><head><meta name="robots" content="max-snippet:-1"></head></html>'),
    fix: 'max-snippet:-1 means no limit',
  },
  {
    ruleId: 'links-nofollow-appropriate',
    offending: () =>
      page('<html><body><a href="https://ads.example.net/offer">Sponsored offer</a></body></html>', {
        links: [{ href: 'https://ads.example.net/offer', text: 'Sponsored offer', isInternal: false, isNoFollow: false }],
      }),
    corrected: () =>
      page('<html><body><a href="https://ads.example.net/offer" rel="sponsored">Sponsored offer</a></body></html>', {
        links: [{ href: 'https://ads.example.net/offer', text: 'Sponsored offer', isInternal: false, isNoFollow: false }],
      }),
    fix: 'rel="sponsored"',
  },
  {
    ruleId: 'links-localhost',
    offending: () => page('<html><body><a href="http://localhost:3000/pricing">Pricing</a></body></html>'),
    corrected: () => page('<html><body><a href="https://example.com/blog/localhost-tips">Tips</a></body></html>'),
    fix: 'a path that only mentions localhost is fine',
    withdrawn: 'Remove localhost and 127.0.0.1 links',
  },
  {
    ruleId: 'links-anchor-text',
    offending: () =>
      page('<html><body><a href="/pricing"><img src="/p.png" alt="Website"></a></body></html>', {
        links: [{ href: 'https://example.com/pricing', text: '', isInternal: true, isNoFollow: false }],
      }),
    corrected: () =>
      page('<html><body><a href="/pricing"><img src="/p.png" alt="Pricing plans"></a></body></html>', {
        links: [{ href: 'https://example.com/pricing', text: '', isInternal: true, isNoFollow: false }],
      }),
    fix: 'alt text',
  },
  {
    ruleId: 'social-og-url-canonical',
    offending: () =>
      page('<html><head><meta property="og:url" content="https://example.com/other"><link rel="canonical" href="/page"></head></html>'),
    corrected: () =>
      page('<html><head><meta property="og:url" content="https://example.com/page"><link rel="canonical" href="/page"></head></html>'),
    fix: 'relative canonical',
  },
  {
    ruleId: 'a11y-button-name',
    offending: () => page('<html><body><form><input type="button"></form></body></html>'),
    corrected: () => page('<html><body><form><input type="submit"><input type="button" value="Send"></form></body></html>'),
    fix: "keeps the browser's own label",
  },
  {
    ruleId: 'a11y-aria-valid',
    offending: () => page('<html><body><div role="doc-sidebar">x</div></body></html>'),
    corrected: () => page('<html><body><section role="doc-chapter">x</section></body></html>'),
    fix: 'doc-*',
  },
  {
    ruleId: 'crawl-canonical-redirect',
    offending: () => {
      // HEAD is refused and GET finds the canonical gone
      vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
      return page('<html><head><link rel="canonical" href="https://example.com/gone"></head></html>');
    },
    corrected: () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string | URL | Request, init?: RequestInit) => new Response(null, { status: init?.method === 'HEAD' ? 405 : 200 }))
      );
      return page(`<html><head><link rel="canonical" href="${PAGE}"></head></html>`);
    },
    fix: 'answers 200 without redirecting',
  },
  {
    ruleId: 'core-canonical-header',
    offending: () =>
      page('<html><head><link rel="canonical" href="https://example.com/page1"></head></html>', {
        headers: { link: '<https://example.com/page2>; rel="canonical"' },
      }),
    corrected: () =>
      page(`<html><head><link rel="canonical" href="${PAGE}"></head></html>`, { headers: { link: `<${PAGE}>; rel="canonical"` } }),
    fix: 'core-canonical-conflicting scores the conflict',
    withdrawn: 'reserve Link header for PDFs',
  },
  {
    ruleId: 'core-canonical-conflicting',
    offending: () =>
      page('<html><head><link rel="canonical" href="https://example.com/page1"></head></html>', {
        headers: { link: '<https://example.com/page2>; rel="canonical"' },
      }),
    // A relative tag and an absolute header naming the same URL
    corrected: () =>
      page('<html><head><link rel="canonical" href="/page"></head></html>', { headers: { link: `<${PAGE}>; rel="canonical"` } }),
    fix: 'resolved against the page before they are compared',
    withdrawn: 'sitemap',
  },
  {
    ruleId: 'links-weak-inbound',
    offending: () =>
      page('<html></html>', {
        site: inboundSite([
          { from: 'https://example.com/', nofollow: false, anchor: 'Page', chrome: true },
          { from: 'https://example.com/', nofollow: false, anchor: 'Our page', chrome: false },
        ]),
      }),
    corrected: () =>
      page('<html></html>', {
        site: inboundSite([
          { from: 'https://example.com/', nofollow: false, anchor: 'Page', chrome: true },
          { from: 'https://example.com/blog', nofollow: false, anchor: 'Our page', chrome: false },
        ]),
      }),
    fix: 'from a second relevant page',
  },
  {
    ruleId: 'links-orphan-pages',
    offending: () => page('<html></html>', { site: inboundSite([]) }),
    corrected: () =>
      page('<html></html>', { site: inboundSite([{ from: 'https://example.com/', nofollow: false, anchor: 'Page', chrome: true }]) }),
    fix: 'links-weak-inbound',
  },
  {
    ruleId: 'social-og-title',
    offending: () => page('<html><head><title>T</title></head><body><meta property="og:title" content="T"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta property="og:title" content="T"></head><body></body></html>'),
    fix: 'a tag written in <body> does not count',
  },
  {
    ruleId: 'social-og-description',
    // The page has an Open Graph block, so the rule judges the description
    offending: () => page('<html><head><title>T</title><meta property="og:title" content="T"></head><body><meta property="og:description" content="D"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta property="og:title" content="T"><meta property="og:description" content="D"></head><body></body></html>'),
    fix: 'a tag written in <body> does not count',
  },
  {
    ruleId: 'social-og-image',
    offending: () => page('<html><head><title>T</title><meta property="og:title" content="T"></head><body><meta property="og:image" content="https://example.com/i.png"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta property="og:title" content="T"><meta property="og:image" content="https://example.com/i.png"></head><body></body></html>'),
    fix: 'a tag written in <body> does not count',
  },
  {
    ruleId: 'social-twitter-card',
    offending: () => page('<html><head><title>T</title></head><body><meta name="twitter:card" content="summary"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta name="twitter:card" content="summary"></head><body></body></html>'),
    fix: 'a tag written in <body> does not count',
  },
  {
    ruleId: 'social-og-url',
    offending: () => page('<html><head><title>T</title><meta property="og:title" content="T"></head><body><meta property="og:url" content="https://example.com/page"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta property="og:title" content="T"><meta property="og:url" content="https://example.com/page"></head><body></body></html>'),
    fix: 'inside <head>',
  },
  {
    ruleId: 'social-tags-in-body',
    offending: () => page('<html><head><title>T</title></head><body><meta property="og:title" content="T"></body></html>'),
    corrected: () => page('<html><head><title>T</title><meta property="og:title" content="T"></head><body></body></html>'),
    fix: 'from <body> into <head>',
  },
  {
    ruleId: 'htmlval-invalid-head',
    offending: () => page('<html><head><title>T</title><div>promo</div><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
    corrected: () => page('<html><head><title>T</title><link rel="canonical" href="https://example.com/page"></head><body><div>promo</div></body></html>'),
    fix: 'noscript and template',
    withdrawn: 'only meta, link, title, style, script, and base belong there',
  },
  {
    ruleId: 'core-canonical-outside-head',
    offending: () => page(`<html><head><title>T</title></head><body><link rel="canonical" href="${PAGE}"></body></html>`),
    // Written in <head> after a break: htmlval-invalid-head's finding, not this rule's
    corrected: () => page(`<html><head><title>T</title><div>promo</div><link rel="canonical" href="${PAGE}"></head><body></body></html>`),
    fix: "htmlval-invalid-head's finding",
  },
  {
    ruleId: 'content-meta-in-body',
    offending: () => page('<html><head><title>T</title></head><body><meta name="description" content="Lost"></body></html>'),
    corrected: () =>
      page('<html><head><title>T</title><div>promo</div><meta name="description" content="Late"></head><body></body></html>'),
    fix: "htmlval-invalid-head's finding",
    withdrawn: 'Put every <meta> element inside <head>',
  },
  {
    ruleId: 'perf-http2',
    offending: () => page('<html></html>', { renderedHtml: '<html></html>' }),
    corrected: () => page('<html></html>', { renderedHtml: '<html></html>', headers: { 'alt-svc': 'h3=":443"' } }),
    fix: 'read only when the run renders',
  },
  {
    ruleId: 'perf-minify-css',
    offending: () => page(`<html><head><style>${'p {\n  color: red;\n\n\n}\n'.repeat(800)}</style></head></html>`),
    corrected: () => page('<html><head><style>p{color:red}</style></head></html>'),
    fix: 'judged only when the run renders',
  },
  {
    ruleId: 'perf-minify-js',
    offending: () => page(`<html><head><script>${'function a() {\n    return 1;\n\n\n}\n'.repeat(800)}</script></head></html>`),
    corrected: () => page('<html><head><script>function a(){return 1}</script></head></html>'),
    fix: 'judged only when the run renders',
  },
];

let home: string;
let client: Client;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-fix-text-'));
  process.env['SEOMATOR_HOME'] = home;
  const mcp = createMcpServer({ allowPrivate: false, allowHosts: [] });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
});

afterEach(() => vi.unstubAllGlobals());

afterAll(() => {
  closeAuditsDatabase();
  rmSync(home, { recursive: true, force: true });
});

/** Run a rule the way the auditor does: weight, advisory and page URL injected */
async function judge(ruleId: string, context: AuditContext): Promise<RuleResult> {
  const rule = getRuleById(ruleId)!;
  const result = await rule.run(context);
  return {
    ...result,
    weight: result.weight ?? rule.weight,
    ...(rule.advisory && { advisory: true }),
    details: { ...result.details, pageUrl: context.url },
  };
}

/** Store a one-rule audit and read it back as `get_audit` serves it */
async function getAudit(ruleId: string, result: RuleResult): Promise<string> {
  const rule = getRuleById(ruleId)!;
  const audit: AuditResult = {
    url: PAGE,
    overallScore: 80,
    categoryResults: [buildCategoryResult(rule.category, [result])],
    timestamp: new Date().toISOString(),
    crawledPages: 1,
  };
  const saved = saveAuditToDatabase(audit, { projectName: 'fix-text' });
  const response = (await client.callTool({ name: 'get_audit', arguments: { id: saved.auditId } })) as {
    content: Array<{ text: string }>;
  };
  return response.content[0].text;
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

describe.each(CASES)('$ruleId fix text', ({ ruleId, offending, corrected, fix, withdrawn }) => {
  it('explain prints the new fix', () => {
    const explanation = explainRule(ruleId) as RuleExplanation;
    expect(explanation.fix).toContain(fix);
    if (withdrawn) expect(explanation.fix).not.toContain(withdrawn);
  });

  it('get_audit prints it beside a page that still offends', async () => {
    const result = await judge(ruleId, await offending());
    expect(['fail', 'warn']).toContain(result.status);
    const report = await getAudit(ruleId, result);
    expect(report).toContain(`rule="${ruleId}"`);
    // What the check says of this page, or the text `explain` prints
    const printed = getFixSuggestion(ruleId, result);
    expect(report.replace(/<\/?untrusted-[0-9a-f]+>/g, '')).toContain(`<fix>${escapeXml(printed)}</fix>`);
    if (withdrawn) expect(printed).not.toContain(withdrawn);
  });

  it('the corrected page drops out of get_audit’s issues', async () => {
    const result = await judge(ruleId, await corrected());
    expect(['fail', 'warn']).not.toContain(result.status);
    const report = await getAudit(ruleId, result);
    expect(report).not.toContain(`rule="${ruleId}"`);
  });
});

describe('redirect-resource fix text', () => {
  // It never flags now, so there is no offending page: an http resource is
  // listed, passes, and is scored by security-mixed-content
  it('explain says where the finding is scored', () => {
    expect((explainRule('redirect-resource') as RuleExplanation).fix).toContain('security-mixed-content');
  });

  it('a page with http resources has no redirect-resource issue in get_audit', async () => {
    const result = await judge(
      'redirect-resource',
      await page('<html><head><script src="http://cdn.example.com/app.js"></script></head></html>')
    );
    expect(result.status).toBe('pass');
    expect(await getAudit('redirect-resource', result)).not.toContain('rule="redirect-resource"');
  });
});
