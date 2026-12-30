import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { duplicateGaRule } from './duplicate-ga.js';

const run = (script: string) => duplicateGaRule.run(createTestContext(`<html><head><script>${script}</script></head><body></body></html>`));

describe('an Analytics ID in a comment', () => {
  it('is no second property', async () => {
    expect((await run("var ID = 'G-ABC1234567';\n\t// The old property (G-XYZ7654321): drop its cookie\ndrop();\n/* also G-QRS7654321 */"))).toMatchObject({ status: 'pass', details: { propertyIds: ['G-ABC1234567'] } });
  });

  it('is one in code, after an address too', async () => {
    expect((await run("load('https://tags.example.com/?id=G-ABC1234567');\ngtag('config', 'G-XYZ7654321');")).status).toBe('warn');
  });
});
