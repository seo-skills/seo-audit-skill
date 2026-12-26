/** `npm run check:docs` finds a dead link, a heading that moved and a flag the CLI does not take. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain .mjs script, no types
import { anchorsOf, brokenLinks, readHelp, unknownFlags } from '../scripts/check-doc-refs.mjs';

describe('links in the docs', () => {
  const guide = '# Guide\n\n## What’s new, and `--why`\n\n## Rules (416 total)\n\n## `seomator diff <url> [before]`\n\n## Twice\n\n## Twice\n\n```md\n## Not a heading\n```\n\n<a id="kept"></a>\n';
  const read = (path: string) => (path === '/docs/guide.md' ? guide : path === '/docs/assets' ? '' : null);
  const broken = (text: string) => brokenLinks('/docs/page.md', text, read).map(({ number, target, why }: any) => `${number} ${target}: ${why}`);

  it('makes anchors the way GitHub does', () => {
    expect([...anchorsOf(guide)]).toEqual(['guide', 'whats-new-and---why', 'rules-416-total', 'seomator-diff-url-before', 'twice', 'twice-1', 'kept']);
  });

  it('accepts what is there, other sites, and links shown as code', () => {
    expect(
      broken('# Page\n[a](guide.md) [b](guide.md#twice-1) [c](#page) [d](https://x.test/nope.md) [e](mailto:a@b.c) [f](./assets/) `[g](gone.md)`\n```\n[h](gone.md)\n```\n<a href="guide.md#kept">i</a>')
    ).toEqual([]);
  });

  it('names the line of a file or a heading that is not', () => {
    expect(broken('# Page\n[a](gone.md)\n[b](guide.md#not-a-heading) [c](#nowhere)\n[d]: ../gone.md\n<img src="gone.png">')).toEqual([
      '2 gone.md: no such file',
      '3 guide.md#not-a-heading: no such heading',
      '3 #nowhere: no such heading',
      '4 ../gone.md: no such file',
      '5 gone.png: no such file',
    ]);
  });
});

describe('flags in the docs', () => {
  const help = readHelp('Usage: seomator audit [options] <url>\n\nOptions:\n  -c, --categories <list>  Only these (not --nothing)\n  --no-cwv                 Skip it\n  -h, --help               display help\n\nCommands:\n  validate                 Check\n                           more\n  help [command]           display help\n');
  const commands = new Map([
    ['', new Set(['--help', '--version'])],
    ['audit', help.flags],
    ['db restore', new Set(['--help', '--from'])],
  ]);
  const unknown = (text: string) => unknownFlags(text, commands).map(({ number, flag, command }: any) => `${number} ${flag} ${command}`);

  it('reads flags and commands from the help', () => {
    expect([...help.flags]).toEqual(['--help', '--version', '--categories', '--no-cwv']);
    expect(help.names).toEqual(['validate']);
  });

  it('accepts a command’s own flags, and another program’s', () => {
    expect(unknown('`seomator audit https://a.test --no-cwv -c core`, `--from`, `--max-old-space-size=8192`, `npm publish --dry-run`\n```\nseomator db restore x --from=y # --nothing\n```')).toEqual([]);
  });

  it('names one the command does not take, on any line of it', () => {
    expect(unknown('```\nseomator audit https://a.test \\\n  --gone 1\nnpx @seomator/seo-audit audit u --from x\n```\n`--missing <n>`')).toEqual([
      '2 --gone audit',
      '4 --from audit',
      '6 --missing null',
    ]);
  });
});
