import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { configuredHtmlPolicy } from './storage-policy.js';
import { loadConfig } from './loader.js';
import { validateConfig } from './validator.js';

describe('[storage]', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-storage-'));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const write = (toml: string) => fs.writeFileSync(path.join(dir, 'seomator.toml'), toml);

  it('keeps the HTML of five crawls of a site, up to 1 GB, unless told otherwise', () => {
    expect(configuredHtmlPolicy()).toEqual({ save: true, rendered: true, crawlsPerSite: 5, maxBytes: 1024 ** 3 });
    write('[storage]\nsave_rendered_html = false\nhtml_crawls_per_site = 2\nhtml_max_mb = 100\n');
    expect(configuredHtmlPolicy()).toEqual({ save: true, rendered: false, crawlsPerSite: 2, maxBytes: 100 * 1024 ** 2 });
    write('[storage]\nsave_html = false\n');
    expect(configuredHtmlPolicy().save).toBe(false);
  });

  it('is checked, and a mistake in it never turns storing on', () => {
    write('[storage]\nsave_html = false\nhtml_max_mb = 0\nhtml_crawls_per_site = "many"\n');
    const { errors } = validateConfig(loadConfig().config);
    expect(errors.map((error) => error.path)).toEqual(expect.arrayContaining(['storage.html_max_mb', 'storage.html_crawls_per_site']));
    expect(configuredHtmlPolicy()).toMatchObject({ save: false, crawlsPerSite: 5 });
  });
});
