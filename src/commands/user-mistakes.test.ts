/**
 * Ordinary mistakes, through the real program in cli.ts: each ends with a
 * message and exit 2, never a stack trace and Node's exit 1.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-mistakes-'));
const originalArgv = process.argv;
const originalHome = process.env['SEOMATOR_HOME'];

beforeAll(() => {
  process.env['SEOMATOR_NO_UPDATE_CHECK'] = '1';
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
});
afterAll(() => {
  process.argv = originalArgv;
  if (originalHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = originalHome;
  delete process.env['SEOMATOR_NO_UPDATE_CHECK'];
  fs.rmSync(root, { recursive: true, force: true });
});

/** Run `seomator <args>` in `cwd`; the program's own exit is a code, not the end of the test */
const run = (cwd: string, ...args: string[]) => launch(cwd, args, () => false);

/** The same for a command that works: it is done once it has printed its answer */
const works = (cwd: string, ...args: string[]) => launch(cwd, args, (out) => out.length > 0);

async function launch(cwd: string, args: string[], done: (out: string[]) => boolean): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  let code: number | undefined;
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  vi.spyOn(console, 'log').mockImplementation((...line) => void out.push(line.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...line) => void err.push(line.join(' ')));
  vi.spyOn(process, 'exit').mockImplementation((status) => {
    code ??= Number(status ?? 0);
    throw new Error('exit');
  });
  process.exitCode = undefined;
  process.argv = ['node', 'seomator', ...args];
  vi.resetModules();
  await import('../cli.js');
  await vi.waitFor(() => expect(done(out) || (code ?? process.exitCode) !== undefined).toBe(true), { timeout: 10_000 });
  return { code: code ?? Number(process.exitCode ?? 0), out: out.join('\n'), err: err.join('\n') };
}

const folder = (name: string, toml?: string): string => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  process.env['SEOMATOR_HOME'] = path.join(root, `${name}-home`);
  if (toml !== undefined) fs.writeFileSync(path.join(dir, 'seomator.toml'), toml);
  return dir;
};

describe('a syntax error in seomator.toml', { timeout: 60_000 }, () => {
  const broken = '[crawler]\nmax_pages = = 5\n';
  it.each([
    ['audit', 'http://127.0.0.1:1/'],
    ['crawl', 'http://127.0.0.1:1/'],
    ['analyze'],
    ['config'],
    ['config', 'show'],
    ['config', 'crawler.max_pages'],
    ['config', 'crawler.max_pages', '5'],
    ['config', 'validate'],
  ])('%s %s', async (...args) => {
    const { code, err } = await run(folder('syntax', broken), ...args);
    expect(code).toBe(2);
    expect(err).toMatch(/Failed to parse .*seomator\.toml at line 2, column 13: /);
    expect(err).not.toMatch(/^\s+at /m);
  });

  it.each([[['audit', 'http://127.0.0.1:1/', '--format', 'json']], [['analyze', '--json']], [['config', '--json']]])(
    'answers %j with the code and the place',
    async (args) => {
      const { code, out } = await run(folder('syntax', broken), ...args);
      expect(code).toBe(2);
      expect(JSON.parse(out)).toMatchObject({ error: true, code: 'config-syntax', details: { line: 2, column: 13 } });
    }
  );

  it('keeps the shape of config validate --json, with the place added', async () => {
    const dir = folder('syntax', broken);
    const { out } = await run(dir, 'config', 'validate', '--json');
    expect(JSON.parse(out)).toMatchObject({
      valid: false,
      configPath: path.join(dir, 'seomator.toml'),
      errors: [{ path: '', code: 'config-syntax', line: 2, column: 13 }],
      warnings: [],
    });
  });
});

describe('seomator config', { timeout: 60_000 }, () => {
  it('refuses a key that does not exist and writes nothing', async () => {
    const dir = folder('set');
    const { code, err } = await run(dir, 'config', 'crawler.max_pagez', '5');
    expect(code).toBe(2);
    expect(err).toContain('Unknown key: crawler.max_pagez. Did you mean "crawler.max_pages"?');
    expect(fs.existsSync(path.join(dir, '.seomator'))).toBe(false);
  });

  it.each([
    ['crawler.max_pages', 'many', 'crawler.max_pages'],
    ['crawler.max_pages', '0', 'crawler.max_pages'],
    ['crawler.respect_robots', 'maybe', 'true or false'],
    ['output.format', 'pdf', 'output.format'],
    ['crawler.exclude', '/tag/*', 'array of strings'],
  ])('refuses %s = %s, which no audit would accept, and leaves the file as it was', async (key, value, said) => {
    const dir = folder(`value-${key}-${value.replace(/\W/g, '')}`);
    const before = fs.readdirSync(dir, { recursive: true });
    const { code, err } = await run(dir, 'config', key, value);
    expect(code).toBe(2);
    expect(err).toContain(said);
    expect(err).toContain('Nothing was written.');
    expect(fs.readdirSync(dir, { recursive: true })).toEqual(before);
  });

  it('writes a value an audit accepts, a name made of digits as text', async () => {
    const dir = folder('good-value');
    const settings = () => JSON.parse(fs.readFileSync(path.join(dir, '.seomator', 'settings.json'), 'utf8'));
    await works(dir, 'config', 'crawler.max_pages', '5');
    await works(dir, 'config', 'project.name', '2026');
    expect(settings()).toEqual({ crawler: { max_pages: 5 }, project: { name: '2026' } });
  });

  it('says which file wins when another one sets the same key', async () => {
    const dir = folder('precedence', '[crawler]\nmax_pages = 7\n');
    const toml = path.join(dir, 'seomator.toml');
    expect((await works(dir, 'config', 'crawler.max_pages', '7')).err).toBe('');
    expect((await works(dir, 'config', 'crawler.max_pages', '9', '--global')).err).toContain('settings.json sets crawler.max_pages = 7, which wins');
    expect((await works(dir, 'config', 'crawler.max_pages', '8')).err).toContain(`${toml} sets crawler.max_pages = 7. The local setting wins over it`);
    fs.rmSync(path.join(dir, '.seomator'), { recursive: true });
    expect((await works(dir, 'config', 'crawler.max_pages', '9', '--global')).err).toContain(`${toml} sets crawler.max_pages = 7, which wins over the global setting`);
  });

  it('names unknown keys already in the file', async () => {
    const { code, out } = await run(folder('unknown', '[crawler]\nmax_pagez = 5\n[project]\ndomains = ["a.com"]\n'), 'config', 'validate', '--config', 'nope.toml');
    expect(code).toBe(2);
    expect(out).toBe('');
    const dir = folder('unknown');
    vi.restoreAllMocks();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const { runConfig } = await import('./config.js');
    await runConfig('validate', undefined, { global: false, local: false, list: false, json: true });
    const { valid, warnings } = JSON.parse(log.mock.calls.flat().join('\n'));
    expect(valid).toBe(true);
    expect(warnings.map((one: { path: string }) => one.path)).toEqual(['project.domains', 'crawler.max_pagez']);
  });
});

describe('files and folders that cannot be used', { timeout: 60_000 }, () => {
  /** A path no file can be made at, whoever runs the test: its parent is a file */
  const blocked = (dir: string) => {
    fs.writeFileSync(path.join(dir, 'file'), '');
    return path.join(dir, 'file', 'x');
  };

  it('report --since that is not a date', async () => {
    const { code, err } = await run(folder('since'), 'report', '--list', '--since', 'notadate');
    expect(code).toBe(2);
    expect(err).toContain('--since must be a date, not "notadate"');
  });

  it('report --all-findings without an audit or without JSON', async () => {
    for (const args of [['--format', 'json'], ['2026-01-01-abc123']]) {
      const { code, err, out } = await run(folder('findings'), 'report', ...args, '--all-findings');
      expect(code).toBe(2);
      expect(err + out).toContain('--all-findings needs one audit and --format json');
    }
  });

  it('a data directory that is a file', async () => {
    const dir = folder('home');
    process.env['SEOMATOR_HOME'] = blocked(dir);
    const { code, out } = await run(dir, 'report', '--list', '--format', 'json');
    expect(code).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ error: true, code: 'storage' });
  });

  it('config --global with nowhere to write', async () => {
    const dir = folder('global');
    process.env['SEOMATOR_HOME'] = blocked(dir);
    const { code, err } = await run(dir, 'config', 'crawler.max_pages', '5', '--global');
    expect(code).toBe(2);
    expect(err).toContain(`Could not write ${path.join(dir, 'file', 'x', 'settings.json')}`);
  });

  it('a report path that cannot be written is named', async () => {
    const { writeReport } = await import('./audit.js');
    const target = path.join(blocked(folder('report')), 'a.json');
    expect(() => writeReport(target, 'x', 'Report')).toThrow(
      expect.objectContaining({ code: 'write-failed', message: expect.stringContaining(`Could not write ${target}`) })
    );
  });
});

describe('a damaged settings file', { timeout: 60_000 }, () => {
  const broken = '{ "crawler": { "max_pages": 50, } ';
  const damaged = (name: string): { dir: string; file: string } => {
    const dir = folder(name);
    const file = path.join(dir, '.seomator', 'settings.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, broken);
    return { dir, file };
  };

  it('is not written over: config names it, says what to do and exits 2', async () => {
    const { dir, file } = damaged('settings-refused');
    const { code, err } = await run(dir, 'config', 'crawler.max_pages', '20');
    expect(code).toBe(2);
    expect(err).toContain(`${file} is not valid JSON`);
    expect(err).toContain('--force');
    expect(fs.readFileSync(file, 'utf8')).toBe(broken);
  });

  it('is kept as a .bak when forced, beside an earlier one', async () => {
    const { dir, file } = damaged('settings-forced');
    fs.writeFileSync(`${file}.bak`, 'an earlier one');
    const { code, err } = await works(dir, 'config', 'crawler.max_pages', '20', '--force');
    expect(code).toBe(0);
    expect(err).toContain(`${file}.bak2`);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ crawler: { max_pages: 20 } });
    expect(fs.readFileSync(`${file}.bak2`, 'utf8')).toBe(broken);
    expect(fs.readFileSync(`${file}.bak`, 'utf8')).toBe('an earlier one');
  });

  it('is named by every command that reads the config', async () => {
    const { dir, file } = damaged('settings-named');
    expect((await works(dir, 'config', 'crawler.max_pages')).err).toContain(`${file}: is not valid JSON`);
  });

  it('that is empty has nothing to lose', async () => {
    const { dir, file } = damaged('settings-empty');
    fs.writeFileSync(file, '\n');
    expect((await works(dir, 'config', 'crawler.max_pages', '20')).code).toBe(0);
  });
});
