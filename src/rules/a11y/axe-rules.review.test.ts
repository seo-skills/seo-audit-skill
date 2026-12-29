import { describe, expect, it } from 'vitest';
import { AXE_PROBE, type AxeViolation } from '../../render/axe.js';
import { createTestContext } from '../../testing/test-context.js';
import { axeGroupRules } from './axe-rules.js';

const run = (group: string, found: { violations?: AxeViolation[]; needsReview?: AxeViolation[] }, options?: Record<string, string[]>) => {
  const context = createTestContext('<html></html>', { probes: { axe: { version: '4.14.1', violations: [], ...found } } });
  return axeGroupRules.find(({ id }) => id === `a11y-axe-${group}`)!.run(context, options);
};
const found = (id: string): AxeViolation => ({ id, impact: 'serious', tags: ['wcag2a'], help: id, helpUrl: '', nodes: 2, targets: ['iframe'] });

describe('what axe leaves to a person', () => {
  it('raises its own group to a warning, however serious', async () => {
    const result = await run('frames', { needsReview: [found('frame-title-unique')] });
    expect(result.status).toBe('warn');
    expect(result.message).toContain('frame-title-unique (2 elements, first iframe)');
    expect((await run('media', { needsReview: [found('no-autoplay-audio')] })).status).toBe('warn');
    expect((await run('media', { needsReview: [found('frame-title-unique')] })).status).toBe('pass');
  });

  it('does not soften a violation, and can be left out', async () => {
    const both = await run('media', { violations: [found('marquee')], needsReview: [found('no-autoplay-audio')] });
    expect(both.status).toBe('fail');
    expect(both.message).toContain('no-autoplay-audio');
    expect((await run('media', { needsReview: [found('no-autoplay-audio')] }, { disable_axe_rules: ['no-autoplay-audio'] })).status).toBe('pass');
  });

  it('is asked of axe for the two rules alone that never report a violation', async () => {
    const script = await (AXE_PROBE.script as () => Promise<string>)();
    expect(script).toContain('["frame-title-unique","no-autoplay-audio"]');
    expect(script).toContain('reviewOnFail: false');
  });
});
