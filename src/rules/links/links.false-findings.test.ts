/**
 * Findings of the link rules whose claim was false for the page, or could not
 * be known from what the audit had read.
 */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import type { AuditContext, AuditRule, RuleResult } from '../../types.js';
import { depthRule } from './depth.js';

const HOME = 'https://shop.test/';
const run = async (rule: AuditRule, context: AuditContext): Promise<RuleResult> => rule.run(context);

describe('links-depth: a host no link leads to from the start page', () => {
  it('is measured from its own home page', async () => {
    const at = (path: string) => `https://themes.shop.test${path}`;
    const paths = ['/', '/a', '/b', '/c', '/d'];
    const { site, contexts } = await createTestSite([{ url: HOME, html: '' }, ...paths.map((path) => ({ url: at(path), html: '' })), { url: at('/lost'), html: '' }]);
    site.depthByUrl.set(HOME, 0);
    site.inboundEdgesByUrl = new Map(paths.slice(1).map((path, i) => [at(path), [{ from: at(paths[i]!), nofollow: false, anchor: 'x' }]]));
    const judge = (path: string) => run(depthRule, contexts.get(at(path))!);
    expect(await judge('/d')).toMatchObject({ status: 'warn', message: expect.stringContaining('4 clicks from the home page of themes.shop.test'), details: { depthOnHost: 4 } });
    expect(await judge('/')).toMatchObject({ status: 'pass', message: expect.stringContaining('no followed link leads to') });
    expect((await judge('/lost')).status).toBe('not-measured');
  });
});
