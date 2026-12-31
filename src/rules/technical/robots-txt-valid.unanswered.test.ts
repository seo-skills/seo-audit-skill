/** Which rule reports a robots.txt whose syntax could not be read */
import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, RobotsSnapshot } from '../../types.js';
import { robotsTxtExistsRule } from './robots-txt-exists.js';
import { robotsTxtValidRule } from './robots-txt-valid.js';

it.each([
  [429, false],
  [500, true],
  [404, true],
])('names technical-robots-txt-exists for HTTP %i only where that rule has a finding', async (status, reports) => {
  const robotsTxt: RobotsSnapshot = { url: 'https://shop.test/robots.txt', origin: 'https://shop.test', outcome: status === 404 ? 'absent' : 'error', status };
  const context = createTestContext('<p>Text</p>', { url: 'https://shop.test/', robotsTxt } as Partial<AuditContext>);
  expect((await robotsTxtExistsRule.run(context)).status).toBe(reports ? 'fail' : 'not-measured');
  const valid = await robotsTxtValidRule.run(context);
  expect(valid.status).toBe('not-measured');
  expect(valid.message.includes('technical-robots-txt-exists reports it')).toBe(reports);
});
