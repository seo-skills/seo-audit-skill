/**
 * Accessibility with axe-core: grouping, the static rules that defer to axe,
 * and a real page in a real browser.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { createTestContext } from '../../testing/test-context.js';
import { axeGroupRules, AXE_STATIC_EQUIVALENTS, AXE_VERDICT_IDS } from './axe-rules.js';
import { headingOrderRule } from './heading-order.js';
import { colorContrastRule } from './color-contrast.js';
import { Auditor } from '../../audit/auditor.js';
import { fetchPageWithPlaywright, closeBrowser, initBrowser } from '../../crawler/playwright-fetcher.js';
import { AXE_PROBE, type AxeViolation } from '../../render/axe.js';
import { contrastPairsOf } from '../../shared/contrast-pairs.js';
import { getRuleById } from '../registry.js';
import { resolveRuleOptions } from '../define-rule.js';
import { evaluateGate } from '../../scoring/gate.js';
import type { AuditResult, RuleResult } from '../../types.js';
import '../loader.js';

const rule = (key: string) => axeGroupRules.find((r) => r.id === `a11y-axe-${key}`)!;
const violation = (id: string, impact: AxeViolation['impact'] = 'serious'): AxeViolation => ({
  id,
  impact,
  tags: ['wcag2a'],
  help: `help for ${id}`,
  helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${id}`,
  nodes: 2,
  targets: ['#a', '#b'],
});

function rendered(violations: AxeViolation[] | null) {
  const context = createTestContext('<html></html>');
  context.renderedHtml = '<html></html>';
  if (violations) context.probes = { axe: { version: '4.14.1', violations } };
  return context;
}

describe('grouped axe rules', () => {
  it('report each violation in its WCAG area, and serious ones fail', async () => {
    const context = rendered([violation('marquee'), violation('region', 'moderate')]);
    expect((await rule('media').run(context)).status).toBe('fail');
    expect((await rule('landmarks').run(context)).status).toBe('warn');
    expect((await rule('tables').run(context)).status).toBe('pass');
  });

  it("are not measured on the page a protection service shows, and are on the site's own that holds its script", async () => {
    const at = (html: string) => {
      const { $ } = createTestContext(html);
      return { ...rendered([violation('region', 'moderate')]), renderedHtml: html, rendered$: $ };
    };
    const check = '<html><head><title>Just a moment...</title><script>window._cf_chl_opt = {}</script></head><body><div id="challenge"></div></body></html>';
    expect(await rule('landmarks').run(at(check))).toMatchObject({ status: 'not-measured', message: expect.stringContaining('Bot protection') });
    expect((await rule('landmarks').run(at(check.replace('<div id="challenge"></div>', '<h1>Kettles</h1>')))).status).toBe('warn');
  });

  it('says nothing of a <blink> with nothing in it, and does of one with text', async () => {
    const media = async (html: string) => {
      const context = createTestContext(html);
      context.probes = { axe: { version: '4.14.1', violations: [violation('blink')] } };
      return (await rule('media').run(context)).status;
    };
    expect(await media('<blink class="spacer-gif"></blink>')).toBe('pass');
    expect(await media('<blink class="spacer-gif"></blink><blink>Sale</blink>')).toBe('fail');
  });

  it('leave violations a static rule answers to that rule', async () => {
    expect(AXE_STATIC_EQUIVALENTS['image-alt']).toBe('images-alt-present');
    const result = await rule('other').run(rendered([violation('image-alt'), violation('color-contrast')]));
    expect(result.status).toBe('pass');
    for (const target of new Set(Object.values(AXE_STATIC_EQUIVALENTS))) expect(getRuleById(target), target).toBeDefined();
  });

  it('put an axe rule no group names under "other"', async () => {
    const result = await rule('other').run(rendered([violation('link-in-text-block')]));
    expect(result.status).toBe('fail');
    expect(result.details?.violations).toEqual([expect.objectContaining({ axeRule: 'link-in-text-block', wcag: ['wcag2a'] })]);
  });

  it('say of a level AAA rule that it is one, after what a site is expected to meet', async () => {
    const enhanced = { ...violation('color-contrast-enhanced'), tags: ['wcag2aaa', 'wcag146'] };
    // What only level AAA asks for is a warning, whatever axe's impact
    expect((await rule('other').run(rendered([enhanced]))).status).toBe('warn');
    const both = await rule('other').run(rendered([enhanced, violation('link-in-text-block')]));
    expect(both.status).toBe('fail');
    expect(both.message).toBe('axe found other problems: link-in-text-block (serious, 2 elements); color-contrast-enhanced (serious, beyond WCAG AA: level AAA, 2 elements)');
    expect(both.status).toBe('fail');
  });

  it('skip the axe rules disable_axe_rules lists', async () => {
    const landmarks = rule('landmarks');
    const result = await landmarks.run(rendered([violation('region')]), { disable_axe_rules: ['region'] });
    expect(result.status).toBe('pass');
  });

  it('are not measured when the engine did not run', async () => {
    expect(await rule('aria').run(rendered(null))).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
  });
});

describe('violations a static rule also covers', () => {
  // Every statically covered id shows in one group, except those whose
  // static rule reports axe's own verdict
  const SHOWN = Object.keys(AXE_STATIC_EQUIVALENTS).filter((id) => !AXE_VERDICT_IDS.has(id));

  it('are the 28 axe ids whose rule keeps its own verdict, each shown by exactly one group', async () => {
    expect(SHOWN).toHaveLength(28);
    for (const id of SHOWN) {
      const raised: string[] = [];
      for (const group of axeGroupRules) {
        if ((await group.run(rendered([violation(id, 'critical')]))).status !== 'pass') raised.push(group.id);
      }
      expect(raised, id).toHaveLength(1);
    }
  });

  it('raise a passing group to a warning, naming the rule, the element and the static rule', async () => {
    const result = await rule('names').run(rendered([violation('button-name', 'critical')]));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('button-name');
    expect(result.message).toContain('#a');
    expect(result.details?.staticRuleViolations).toEqual([
      expect.objectContaining({ axeRule: 'button-name', staticRule: AXE_STATIC_EQUIVALENTS['button-name'], examples: ['#a', '#b'] }),
    ]);
  });

  it('leave a group failing on its own violations failing, and a warning a warning', async () => {
    const failing = await rule('names').run(rendered([violation('aria-dialog-name'), violation('link-name')]));
    expect(failing.status).toBe('fail');
    expect(failing.message).toContain('link-name');
    const warning = await rule('names').run(rendered([violation('aria-dialog-name', 'minor'), violation('link-name')]));
    expect(warning.status).toBe('warn');
  });

  it('never show an id whose static rule takes axe verdict', async () => {
    expect(AXE_VERDICT_IDS.size).toBe(21);
    for (const group of axeGroupRules) {
      expect((await group.run(rendered([...AXE_VERDICT_IDS].map((id) => violation(id))))).status).toBe('pass');
    }
  });

  it('follow disable_axe_rules', async () => {
    const result = await rule('names').run(rendered([violation('button-name')]), { disable_axe_rules: ['button-name'] });
    expect(result.status).toBe('pass');
  });

  it('do not change the static rule: it still reads the HTML', async () => {
    const imagesAlt = getRuleById('images-alt-present')!;
    const html = '<html><body><img src="/a.png" alt="A logo"></body></html>';
    const plain = createTestContext(html);
    const withAxe = createTestContext(html);
    withAxe.renderedHtml = html;
    withAxe.probes = { axe: { version: '4.14.1', violations: [violation('image-alt', 'critical')] } };
    const before = await imagesAlt.run(plain, {});
    const after = await imagesAlt.run(withAxe, {});
    expect(after.status).toBe(before.status);
  });

  describe('under a fail_ci gate on the group', () => {
    const PAGE = 'https://example.com/';
    const audit = async (violations: AxeViolation[] | null): Promise<AuditResult> => {
      const context = violations ? rendered(violations) : createTestContext('<html></html>');
      // A page without a render: the auditor reports the group not measured, needs-render
      const row: RuleResult = violations
        ? await rule('names').run(context)
        : { ruleId: 'a11y-axe-names', status: 'not-measured', message: 'Needs a browser render', score: 50, reason: 'needs-render' };
      return {
        url: PAGE,
        overallScore: 90,
        timestamp: '2026-12-05T00:00:00.000Z',
        crawledPages: 1,
        categoryResults: [
          {
            categoryId: 'a11y',
            score: 90,
            passCount: 0,
            warnCount: 0,
            failCount: 0,
            results: [{ ...row, details: { ...row.details, pageUrl: PAGE } }],
          },
        ],
      };
    };
    const gate = async (violations: AxeViolation[] | null) =>
      evaluateGate(await audit(violations), { failUnder: 0, overrides: { 'a11y-axe-names': { fail_ci: true } } });

    it('old violations only: fails as before', async () => {
      expect((await gate([violation('aria-dialog-name')])).exitCode).toBe(1);
    });

    it('new violations only: a warning, which never trips the gate', async () => {
      expect((await gate([violation('button-name', 'critical'), violation('link-name', 'serious')])).exitCode).toBe(0);
    });

    it('mixed: fails on the old violation, exactly as without the new ones', async () => {
      const mixed = await gate([violation('aria-dialog-name'), violation('button-name', 'critical')]);
      const old = await gate([violation('aria-dialog-name')]);
      expect(mixed.exitCode).toBe(1);
      expect(mixed.failedCiRules).toEqual(old.failedCiRules);
    });

    it('unrendered page: unevaluated, as before', async () => {
      const unrendered = await gate(null);
      expect(unrendered.exitCode).toBe(1);
      expect(unrendered.unevaluated.map((u) => u.ruleId)).toEqual(['a11y-axe-names']);
    });
  });
});

describe('static rules that defer to axe', () => {
  it('a11y-color-contrast takes axe verdict when a render ran axe', async () => {
    const result = await colorContrastRule.run(rendered([violation('color-contrast')]));
    expect(result.status).toBe('fail');
    expect(result.details?.engine).toBe('axe-core 4.14.1');
  });

  it('and its own heuristic without one', async () => {
    const result = await colorContrastRule.run(createTestContext('<html><body><p>plain</p></body></html>'));
    expect(result.details?.engine).toBeUndefined();
  });
});

describe('accessibility rules that score axe verdict on a rendered page', () => {
  // h1 then h3 skips a level in the HTML; axe judged the rendered page
  const SKIPPING = '<html><body><h1>Title</h1><h3>Part</h3></body></html>';
  const renderedPage = (html: string, violations: AxeViolation[] | null) => {
    const context = createTestContext(html);
    context.renderedHtml = html;
    if (violations) context.probes = { axe: { version: '4.14.1', violations } };
    return context;
  };
  const registered = () => getRuleById('a11y-heading-order')!;

  it('take axe pass over a skip only the HTML shows, and keep the HTML check in details', async () => {
    expect((await headingOrderRule.run(createTestContext(SKIPPING))).status).not.toBe('pass');
    const result = await registered().run(renderedPage(SKIPPING, []), {});
    expect(result.status).toBe('pass');
    expect(result.details?.engine).toBe('axe-core 4.14.1');
    expect(result.details?.staticCheck).toMatchObject({ status: (await headingOrderRule.run(createTestContext(SKIPPING))).status });
    expect(result.details?.staticAgrees).toBe(false);
  });

  it('fail on a serious violation the HTML check could not see, and warn on a lesser one', async () => {
    const clean = '<html><body><h1>Title</h1><h2>Part</h2></body></html>';
    expect((await registered().run(renderedPage(clean, [violation('heading-order', 'serious')]), {})).status).toBe('fail');
    const moderate = await registered().run(renderedPage(clean, [violation('heading-order', 'moderate')]), {});
    expect(moderate.status).toBe('warn');
    expect(moderate.details?.staticAgrees).toBe(false);
  });

  it('read only the axe ids the rule owns, the union of several', async () => {
    const ariaRequired = getRuleById('a11y-aria-required')!;
    const page = renderedPage('<html><body></body></html>', [violation('aria-required-parent'), violation('region', 'moderate')]);
    const result = await ariaRequired.run(page, {});
    expect(result.status).toBe('fail');
    expect(result.details?.violations).toEqual([expect.objectContaining({ axeRule: 'aria-required-parent' })]);
  });

  it('leave out the axe rules their disable_axe_rules lists, answering from the HTML when none is left', async () => {
    // Declared, so a seomator.toml entry reaches the rule as the Auditor resolves it
    expect(resolveRuleOptions(registered(), { disable_axe_rules: ['heading-order'] })).toEqual({ disable_axe_rules: ['heading-order'] });
    const clean = '<html><body><h1>Title</h1><h2>Part</h2></body></html>';
    const excepted = await registered().run(renderedPage(clean, [violation('heading-order', 'serious')]), { disable_axe_rules: ['heading-order'] });
    expect(excepted.status).toBe('pass');
    expect(excepted.details?.engine).toBeUndefined();
    // A rule owning two axe rules still judges the one not listed
    const ariaRequired = getRuleById('a11y-aria-required')!;
    const both = renderedPage('<html><body></body></html>', [violation('aria-required-parent'), violation('aria-required-children', 'minor')]);
    const result = await ariaRequired.run(both, { disable_axe_rules: ['aria-required-parent'] });
    expect(result.status).toBe('warn');
    expect(result.details?.violations).toEqual([expect.objectContaining({ axeRule: 'aria-required-children' })]);
  });

  it('answer from the HTML without a render, or when axe did not run', async () => {
    expect((await registered().run(createTestContext(SKIPPING), {})).status).toBe((await headingOrderRule.run(createTestContext(SKIPPING))).status);
    const failedProbe = await registered().run(renderedPage(SKIPPING, null), {});
    expect(failedProbe.details?.engine).toBeUndefined();
  });

  it('leave rules whose HTML check covers more than their axe ids, and non-accessibility owners, on their own verdict', async () => {
    for (const id of [
      'a11y-skip-link',
      'a11y-duplicate-id',
      'a11y-aria-labels',
      'a11y-video-captions',
      // axe reports these only as "needs review", never as violations
      'a11y-form-multiple-labels',
      'a11y-identical-links-purpose',
      'images-alt-present',
      'redirect-meta-refresh',
    ]) {
      const owned = Object.entries(AXE_STATIC_EQUIVALENTS).filter(([, owner]) => owner === id).map(([axeId]) => axeId);
      const result = await getRuleById(id)!.run(renderedPage('<html><body><main><h1>T</h1></main></body></html>', owned.map((axeId) => violation(axeId, 'critical'))), {});
      expect(result.details?.engine, id).toBeUndefined();
    }
  });
});

const FIXTURE_HTML = `<!doctype html><html lang="en"><head><title>Accessibility fixture</title></head><body>
  <p>Text outside any landmark.</p>
  <marquee>Scrolling news</marquee>
  <div role="button" aria-checked="true" tabindex="0">Toggle</div>
  <p style="color:#777777;background-color:#888888">Low contrast text</p>
</body></html>`;

/** One page with a violation of each axe rule whose verdict a rule scores */
const VERDICT_IDS_HTML = `<!doctype html><html lang="en" xml:lang="de"><head><title>Verdict fixture</title>
<meta name="viewport" content="width=device-width, maximum-scale=1">
<meta name="viewport" content="width=device-width, maximum-scale=3"></head><body><main>
  <h1>Main title</h1><h3>A skipped level</h3><h2></h2>
  <p style="color:#777777;background-color:#888888">Low contrast text</p>
  <div><button style="width:12px;height:12px;padding:0;border:0">a</button><button style="width:12px;height:12px;padding:0;border:0">b</button></div>
  <a href="/one" accesskey="k">One</a> <a href="/two" accesskey="k">Two</a>
  <div aria-hidden="true"><a href="/hidden">Hidden yet focusable</a></div>
  <div role="tablist"><span>No tabs here</span></div>
  <div role="listitem">An item without a list</div>
  <span role="madeup">Unknown role</span> <span aria-madeup="yes">Unknown attribute</span>
  <iframe src="about:blank"></iframe>
  <input type="image" src="/go.png">
  <button aria-label="Submit the form">Send</button>
  <object data="/movie.swf"></object>
  <img src="/x.png" alt="" role="presentation" tabindex="0">
  <svg role="img" width="10" height="10"><circle cx="5" cy="5" r="4"></circle></svg>
  <p lang="notalanguage">Text in an unknown language</p>
  <div tabindex="4">A positive tabindex</div>
  <label for="field">First label</label> <label for="field">Second label</label> <input id="field">
  <a href="/story-a">Read more</a> <a href="/story-b">Read more</a>
</main></body></html>`;

const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!hasChromium)('axe in a real browser', () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(FIXTURE_HTML);
  });
  let url = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    server.close();
    await closeBrowser();
  });

  it('finds the fixture violations, in the right rules', async () => {
    const result = await new Auditor({ measureCwv: true, categories: ['a11y'] }).audit(url);
    const byId = new Map(result.categoryResults[0].results.map((r) => [r.ruleId, r]));
    expect(byId.get('a11y-axe-media')?.status).toBe('fail');
    expect(byId.get('a11y-axe-aria')?.status).toBe('fail');
    expect(byId.get('a11y-axe-landmarks')?.status).toBe('warn');
    expect(byId.get('a11y-color-contrast')).toMatchObject({ status: 'fail', details: expect.objectContaining({ engine: expect.stringContaining('axe-core') }) });
    expect(contrastPairsOf(byId.get('a11y-color-contrast')?.details)).toEqual([{ text: '#777777', background: '#888888', ratio: expect.any(Number), needed: 4.5, elements: 1 }]);
  }, 60_000);

  it('adds under 1.5 s to a render', async () => {
    const withoutAxe = performance.now();
    await fetchPageWithPlaywright(url, 30000, { probes: [] });
    const plain = performance.now() - withoutAxe;
    const withAxe = performance.now();
    const render = await fetchPageWithPlaywright(url, 30000, { probes: [AXE_PROBE] });
    expect(render.probes?.['axe']).toBeDefined();
    expect(performance.now() - withAxe - plain).toBeLessThan(1500);
  }, 60_000);

  it('marks the axe rules not measured on a static run', async () => {
    const result = await new Auditor({ measureCwv: false, categories: ['a11y'] }).audit(url);
    const axe = result.categoryResults[0].results.filter((r) => r.ruleId.startsWith('a11y-axe-'));
    expect(axe).toHaveLength(10);
    expect(axe.every((r) => r.status === 'not-measured' && r.reason === 'needs-render')).toBe(true);
  }, 60_000);
});

// The system Chrome a render would use, when the bundled build is missing
const browserAvailable = await initBrowser().then(
  () => true,
  () => false
);

describe.skipIf(!browserAvailable)('the axe rules whose verdict a rule scores, in a real browser', () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(VERDICT_IDS_HTML);
  });
  let url = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    server.close();
    await closeBrowser();
  });

  it('can each be reported as a violation', async () => {
    const render = await fetchPageWithPlaywright(url, 30000, { probes: [AXE_PROBE] });
    const found = new Set((render.probes?.['axe'] as { violations: AxeViolation[] }).violations.map((v) => v.id));
    // The probe keeps violations only: a rule scoring axe's verdict on an id
    // axe never reports as one would pass every page
    expect([...AXE_VERDICT_IDS].filter((id) => !found.has(id))).toEqual([]);
    // The page has two visible labels on one field, and same-text links to
    // different pages: axe leaves both as "needs review"
    expect(found.has('form-field-multiple-labels')).toBe(false);
    expect(found.has('identical-links-same-purpose')).toBe(false);
  }, 60_000);
});
