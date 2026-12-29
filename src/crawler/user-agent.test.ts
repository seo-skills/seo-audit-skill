import { describe, expect, it } from 'vitest';
import { getVersion } from '../version.js';
import { DEFAULT_USER_AGENT, MOBILE_USER_AGENT } from './user-agent.js';

describe('the default User-Agent', () => {
  it('carries the major and minor of the package, on desktop and mobile', () => {
    const [major, minor] = getVersion().split('.');
    expect(DEFAULT_USER_AGENT).toBe(`SEOmatorBot/${major}.${minor} (+https://www.npmjs.com/package/@seomator/seo-audit)`);
    expect(MOBILE_USER_AGENT).toMatch(/^Mozilla\/5\.0 \(Linux; Android /);
    expect(MOBILE_USER_AGENT.endsWith(DEFAULT_USER_AGENT)).toBe(true);
  });
});
