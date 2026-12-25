// Regression: ISSUE-010 — --refresh and --resume advertised features that do not exist
// Found by /qa on 2026-09-04
// Report: .gstack/qa-reports/qa-report-cli-config-2026-09-04b.md
//
// `--refresh` promises "Ignore cache, fetch all pages fresh". There is no
// cache: `LinkCache` is never instantiated outside its own test, and no rule
// fetches an external link, so nothing is cached to ignore.
//
// `--resume` promised "Resume interrupted crawl" from the `frontier` table,
// which `schema.ts` created with two indexes and no code ever wrote to. It is
// real on `audit --crawl` since then; `crawl` still has nothing to resume.
//
// Both were listed in `--help` on `audit` and `crawl`. They stay parseable so
// existing scripts keep working — they were getting a full fresh crawl, which
// is still what they get — but they no longer advertise themselves, and using
// one says so.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { warnUnimplementedFlags, UNIMPLEMENTED_FLAGS } from './unimplemented-flags.js';

afterEach(() => vi.restoreAllMocks());

describe('a caller who passes one is told it does nothing', () => {
  it('warns for --refresh', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ refresh: true }, 'crawl');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('--refresh'));
    expect(err).toHaveBeenCalledWith(expect.stringContaining('no effect'));
  });

  it('warns for --resume', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ resume: true }, 'crawl');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('--resume'));
  });

  it('warns once per flag when both are passed', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ refresh: true, resume: true }, 'crawl');
    expect(err).toHaveBeenCalledTimes(2);
  });

  it('says nothing when neither is passed', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ verbose: true, crawl: false }, 'crawl');
    expect(err).not.toHaveBeenCalled();
  });

  it('does not fire on a falsy value, which is the default', () => {
    // Commander defaults both to false, so every run carries the key.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ refresh: false, resume: false }, 'crawl');
    expect(err).not.toHaveBeenCalled();
  });

  it('warns on stderr, so a redirected report is still only the report', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    warnUnimplementedFlags({ refresh: true }, 'crawl');
    expect(err).toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('the flags are not advertised', () => {
  const cli = readFileSync(new URL('../cli.ts', import.meta.url).pathname, 'utf8');

  it('registers them hidden rather than as documented options', () => {
    // A `.option('-r, --refresh', 'Ignore cache, ...')` line is what put a
    // promise of caching into `--help` on two commands. `audit --refresh` is
    // real now (it bypasses the link cache), so only `audit` documents it.
    expect(cli.match(/\.option\(\s*'-r, --refresh'/g)).toHaveLength(1);
    expect(cli).toMatch(/\.option\('-r, --refresh', 'Check every external link again/);
    expect(cli.match(/\.option\(\s*'--resume'/g)).toHaveLength(1);
    expect(cli).toMatch(/hideHelp\(\)/);
  });

  it('still accepts them, so a script passing one keeps running', () => {
    // Removing the options outright would make Commander exit with "unknown
    // option" on a command line that used to work.
    expect(cli).toMatch(/new Option\('-r, --refresh'\)/);
    expect(cli).toMatch(/new Option\('--resume'\)/);
  });

  it('does not call them no-ops on audit, where they are implemented', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnUnimplementedFlags({ refresh: true, resume: true }, 'audit');
    expect(err).not.toHaveBeenCalled();
  });

  it('keeps both flags in one list, so neither is half-removed', () => {
    expect(UNIMPLEMENTED_FLAGS.map((f) => f.key).sort()).toEqual(['refresh', 'resume']);
  });
});

describe('the docs do not teach them either', () => {
  // ISSUE-018: `skill/SKILL.md` is what an agent reads to drive this tool, and
  // it carried a "Force fresh crawl (ignore cache)" section, a "Resume
  // interrupted crawl" section, a row for each flag in the options table, and a
  // worked example mapping "Re-audit the site, ignore cached results" onto
  // `--refresh`. An agent following it reported bypassing a cache that does not
  // exist. README.md, docs/quickstart.md and docs/configuration.md said the
  // same. Nothing guarded prose against a flag that stopped existing.
  const ROOT = new URL('../../', import.meta.url).pathname;

  /** Docs a user or agent reads as current instructions. */
  const LIVE_DOCS = [
    'SKILL.md',
    'skill/SKILL.md',
    'README.md',
    'docs/quickstart.md',
    'docs/configuration.md',
  ];

  it.each(LIVE_DOCS)('%s does not tell anyone to use them', async (doc) => {
    const { readFileSync, existsSync } = await import('node:fs');
    const path = ROOT + doc;
    if (!existsSync(path)) return;
    const text = readFileSync(path, 'utf8');

    // The docs describe `audit`; `--refresh` is real there and may be taught
    for (const { flags } of UNIMPLEMENTED_FLAGS.filter((f) => f.on.includes('audit'))) {
      const flag = flags.split(', ').pop()!;
      const lines = text
        .split('\n')
        .map((l, i) => [i + 1, l] as const)
        .filter(([, l]) => l.includes(flag));
      expect(lines, `${doc} still documents ${flag}:\n${lines.map(([n, l]) => `  ${n}: ${l}`).join('\n')}`).toEqual(
        []
      );
    }
  });
});
