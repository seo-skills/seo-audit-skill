import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { getVersion } from './version.js';

const manifestVersion: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version;

const g = globalThis as { __SEOMATOR_VERSION__?: string };

describe('getVersion', () => {
  afterEach(() => {
    delete g.__SEOMATOR_VERSION__;
  });

  it('reads package.json when no version was stamped in at build time', () => {
    expect(getVersion()).toBe(manifestVersion);
    expect(getVersion()).not.toBe('0.0.0');
  });

  it('uses the version a bundle stamped in, as the desktop main process does', () => {
    g.__SEOMATOR_VERSION__ = '9.9.9';
    expect(getVersion()).toBe('9.9.9');
  });

  it('ignores an empty stamped version', () => {
    g.__SEOMATOR_VERSION__ = '';
    expect(getVersion()).toBe(manifestVersion);
  });
});
