import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findUnknownKeys, knownConfigKeys, refuseKey } from './known-keys.js';
import { getDefaultConfig } from './defaults.js';
import { loadConfig } from './loader.js';
import { CONFIG_PRESETS, getPresetConfig } from './writer.js';

const rules = {
  ruleIds: ['core-title-length', 'content-duplicate-near'],
  optionsOf: (id: string) => (id === 'content-duplicate-near' ? ['warn_threshold', 'fail_threshold'] : []),
};

describe('the keys a config file may set', () => {
  it('knows every default, and nothing the defaults and presets use is unknown', () => {
    expect(knownConfigKeys()).toEqual(expect.arrayContaining(['project.domains', 'crawler.max_pages', 'rules.override', 'rule_options', 'custom.search']));
    expect(findUnknownKeys(getDefaultConfig())).toEqual([]);
    for (const preset of CONFIG_PRESETS) expect(findUnknownKeys(getPresetConfig(preset))).toEqual([]);
  });

  it('names an unknown key, an unknown section and a section that is not a table', () => {
    const config = { crawler: { max_pagez: 5 }, foo: { bar: 1 }, output: 'json', max_pages: 3 } as never;
    expect(findUnknownKeys(config)).toEqual([
      { path: 'crawler.max_pagez', message: 'unknown key, so it has no effect. Did you mean "crawler.max_pages"?' },
      { path: 'foo', message: 'unknown key, so it has no effect.' },
      { path: 'output', message: 'must be a table ([output]), so this value has no effect.' },
      { path: 'max_pages', message: 'unknown key, so it has no effect. Did you mean "crawler.max_pages"?' },
    ]);
  });

  it('leaves what has a checker of its own, and the machine setting, alone', () => {
    const config = {
      rules: { override: { 'any-id': { priority: 'low' } } },
      rule_options: { 'any-id': { anything: 1 } },
      custom: { search: [{ name: 'x', nope: 1 }] },
      ci: { fail_undr: 1 },
      update: { check: false },
    } as never;
    expect(findUnknownKeys(config)).toEqual([]);
    expect(findUnknownKeys(null as never)).toEqual([]);
  });
});

describe('seomator config <key> <value>', () => {
  it.each([
    ['crawler.max_pages', 5],
    ['crawler', { max_pages: 5 }],
    ['project.domains', ['a.com']],
    ['rules.override.core-title-length.priority', 'low'],
    ['rules.override.core-title-length', { fail_ci: true }],
    ['rule_options.content-duplicate-near.warn_threshold', 0.7],
    ['custom.search', [{ name: 'x', text: 'y' }]],
  ])('writes %s', (key, value) => {
    expect(refuseKey(key, value, rules)).toBeNull();
  });

  it.each([
    ['foo.bar', 1, 'Unknown key: foo.bar.'],
    ['crawler.max_pagez', 5, 'Did you mean "crawler.max_pages"?'],
    ['max_pages', 5, 'Did you mean "crawler.max_pages"?'],
    ['crawler', { max_pagez: 5 }, 'Unknown key: crawler.max_pagez.'],
    ['ci', { fail_undr: 5 }, 'Unknown key: ci.fail_undr. Did you mean "ci.fail_under"?'],
    ['ci.fail_undr', 5, 'Did you mean "ci.fail_under"?'],
    ['crawler', 5, 'crawler is a table'],
    ['crawler.max_pages.x', 5, 'Unknown key: crawler.max_pages.x.'],
    ['rules.override.core-title-lenght.priority', 'low', 'Did you mean "rules.override.core-title-length.priority"?'],
    ['rules.override.core-title-length.failci', true, 'Did you mean "rules.override.core-title-length.fail_ci"?'],
    ['rule_options.core-title-length.min', 5, 'reads no options'],
    ['toString', 5, 'Unknown key'],
  ])('refuses %s = %j', (key, value, message) => {
    expect(refuseKey(key, value, rules)).toContain(message);
  });
});

describe('a config file on disk', () => {
  let dir: string;
  const previous = process.env['SEOMATOR_HOME'];
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-keys-'));
    process.env['SEOMATOR_HOME'] = path.join(dir, 'home');
  });
  afterEach(() => {
    if (previous === undefined) delete process.env['SEOMATOR_HOME'];
    else process.env['SEOMATOR_HOME'] = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('loads with an unknown key in it, warning once and naming the key and the file', () => {
    const file = path.join(dir, 'seomator.toml');
    fs.writeFileSync(file, '[crawler]\nmax_pagez = 5\nmax_pages = 7\n');
    fs.mkdirSync(path.join(dir, '.seomator'));
    fs.writeFileSync(path.join(dir, '.seomator', 'settings.json'), '{"foo":{"bar":1}}');
    const { config, warnings } = loadConfig(dir);
    expect(config.crawler.max_pages).toBe(7);
    expect(warnings).toEqual([
      { path: 'crawler.max_pagez', message: `unknown key, so it has no effect. Did you mean "crawler.max_pages"? (${file})` },
      { path: 'foo', message: `unknown key, so it has no effect. (${path.join(dir, '.seomator', 'settings.json')})` },
    ]);
  });

  it('says where a syntax error is, on one line', () => {
    const file = path.join(dir, 'seomator.toml');
    fs.writeFileSync(file, '[project]\nname = "x"\n[crawler]\nmax_pages = = 5\n');
    let caught: unknown;
    try {
      loadConfig(dir);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'config-syntax', details: { file, line: 4, column: 13 } });
    const { message } = caught as Error;
    expect(message).toMatch(/^Failed to parse .*seomator\.toml at line 4, column 13: Unexpected character/);
    expect(message).not.toContain('\n');
  });

  it('calls a --config that cannot be read a config error', () => {
    expect(() => loadConfig(dir, {}, '.')).toThrow(expect.objectContaining({ code: 'config' }));
  });
});
