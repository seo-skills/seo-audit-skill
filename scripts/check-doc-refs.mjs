#!/usr/bin/env node
/**
 * Check what the docs point at: that every relative link leads to a file and
 * a heading that exist, and that every flag they name is one the built CLI
 * takes. Reports `file:line` for each miss and exits 1; changes nothing.
 *
 * Second half of `npm run check:docs`, after scripts/sync-docs.mjs. Requires
 * `npm run build` first: the flags are read from `dist/cli.js --help`.
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Flags the docs name that belong to another program */
const OTHER_PROGRAMS = new Set([
  '--max-old-space-size', // node
  '--tls-min-v1.0', // node
  '--access', // npm
  '--allow-scripts', // npm
  '--secrets', // scripts/release-assets.mjs
  '--no-source', // scripts/release-assets.mjs
]);

/** Flags that still work and are left out of the help on purpose (`hideHelp()` in src/cli.ts) */
const HIDDEN = { audit: ['--no-cwv'], serve: ['--no-cwv'] };

/** Pages about past versions name flags that are gone, on purpose */
const PAST = /(^|\/)(CHANGELOG|TODOS|upgrading-to-\d+)\.md$/;

/** Its `--names` are CSS variables */
const NO_FLAGS = /^DESIGN\.md$/;

/** The lines of a document with a mark on those inside a code fence */
function linesOf(text) {
  let fence = null;
  return text.split('\n').map((line, index) => {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    const inside = fence !== null;
    if (mark && fence === null) fence = mark;
    else if (mark && mark[0] === fence?.[0] && mark.length >= fence.length) fence = null;
    return { line, number: index + 1, code: inside || Boolean(mark) };
  });
}

/** A heading's anchor as GitHub makes it */
export function slug(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Every anchor a Markdown document has */
export function anchorsOf(text) {
  const anchors = new Set();
  const seen = new Map();
  for (const { line, code } of linesOf(text)) {
    if (code) continue;
    for (const [, id] of line.matchAll(/<[^>]+\b(?:id|name)="([^"]+)"/g)) anchors.add(id);
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*$/)?.[1];
    if (heading === undefined) continue;
    // In code, `<url>` is text and not a tag
    const base = slug(heading.replace(/`([^`]*)`/g, (_, text) => text.replace(/[<>]/g, '')).replace(/\*/g, ''));
    const times = seen.get(base) ?? 0;
    seen.set(base, times + 1);
    anchors.add(times === 0 ? base : `${base}-${times}`);
  }
  return anchors;
}

/** Relative links of `text`, at `file`, that lead nowhere */
export function brokenLinks(file, text, read = (path) => (existsSync(path) ? readFile(path) : null)) {
  const broken = [];
  for (const { line, number, code } of linesOf(text)) {
    if (code) continue;
    const prose = line.replace(/`[^`]*`/g, (span) => ' '.repeat(span.length));
    const targets = [
      ...[...prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map((m) => m[1]),
      ...[...prose.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/g)].map((m) => m[1]),
      ...[...prose.matchAll(/<(?:a|img|source)\b[^>]*?\b(?:href|src|srcset)="([^"\s]+)/g)].map((m) => m[1]),
    ];
    for (const target of targets) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      const [path, anchor] = target.split('#');
      const at = path ? resolve(dirname(file), decodeURIComponent(path)) : file;
      const found = at === file ? text : read(at);
      if (found === null) broken.push({ number, target, why: 'no such file' });
      else if (anchor && at.endsWith('.md') && !anchorsOf(found).has(decodeURIComponent(anchor))) broken.push({ number, target, why: 'no such heading' });
    }
  }
  return broken;
}

function readFile(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    // A folder: it is there, and has no headings to look at
    return '';
  }
}

/**
 * Flags `text` names that the CLI does not take. `commands` maps a command
 * ("", "audit", "db restore") to its flags. A flag after `seomator <command>`
 * must be that command's; one named alone in code, any command's.
 */
export function unknownFlags(text, commands) {
  const any = new Set([...commands.values()].flatMap((flags) => [...flags]));
  const unknown = [];
  const lines = linesOf(text);
  for (let i = 0; i < lines.length; i++) {
    const { number } = lines[i];
    let line = lines[i].line;
    // A command written over several lines
    while (lines[i].code && line.endsWith('\\') && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i].line;

    for (const [, rest] of line.matchAll(/(?:\bseomator|cli\.js|@seomator\/seo-audit(?:@[\w.]+)?)((?:\s+[^`|#;&\s]+)+)/g)) {
      const words = rest.trim().split(/\s+/);
      const command = [2, 1].map((n) => words.slice(0, n).join(' ')).find((name) => commands.has(name)) ?? '';
      for (const word of words) {
        const flag = word.match(/^(--[a-z][a-z0-9-]*)/)?.[1];
        if (flag && !commands.get(command).has(flag) && !OTHER_PROGRAMS.has(flag)) unknown.push({ number, flag, command });
      }
    }
    for (const [, flag] of line.matchAll(/`(--[a-z][a-z0-9.-]*)/g)) {
      if (!any.has(flag) && !OTHER_PROGRAMS.has(flag)) unknown.push({ number, flag, command: null });
    }
  }
  return unknown;
}

/** The flags one `--help` text lists, and the commands under it */
export function readHelp(help) {
  const flags = new Set(['--help', '--version']);
  for (const line of help.split('\n')) {
    if (!/^ {2}-/.test(line)) continue;
    for (const [flag] of line.trim().split(/ {2,}/)[0].matchAll(/--[a-z][a-z0-9-]*/g)) flags.add(flag);
  }
  const names = [];
  let listing = false;
  for (const line of help.split('\n')) {
    if (/^\S/.test(line)) listing = line.startsWith('Commands:');
    const name = listing ? line.match(/^ {2}([a-z][\w-]*)/)?.[1] : undefined;
    if (name && name !== 'help') names.push(name);
  }
  return { flags, names };
}

/** Every command of the built CLI with its flags, asked in parallel */
async function commandsOf(cli) {
  const commands = new Map();
  const ask = async (path) => {
    const { stdout } = await run(process.execPath, [cli, ...path, '--help'], { env: { ...process.env, SEOMATOR_NO_UPDATE_CHECK: '1', NO_COLOR: '1' }, maxBuffer: 1 << 24 });
    const { flags, names } = readHelp(stdout);
    for (const flag of HIDDEN[path.join(' ')] ?? []) flags.add(flag);
    commands.set(path.join(' '), flags);
    await Promise.all(names.map((name) => ask([...path, name])));
  };
  await ask([]);
  return commands;
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const cli = join(root, 'dist', 'cli.js');
  if (!existsSync(cli)) {
    console.error('check-doc-refs: dist/cli.js is missing. Run `npm run build` first.');
    process.exit(1);
  }
  const markdown = (folder) => readdirSync(join(root, folder)).filter((name) => name.endsWith('.md')).map((name) => join(root, folder, name));
  const files = ['.', 'docs', 'skill', 'skill/references', 'references'].filter((folder) => existsSync(join(root, folder))).flatMap(markdown);

  const commands = await commandsOf(cli);
  const problems = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const name = relative(root, file);
    for (const { number, target, why } of brokenLinks(file, text)) problems.push(`${name}:${number}: link to ${target}: ${why}`);
    if (PAST.test(name) || NO_FLAGS.test(name)) continue;
    for (const { number, flag, command } of unknownFlags(text, commands)) {
      problems.push(`${name}:${number}: ${flag} is not a flag of ${command ? `seomator ${command}` : command === null ? 'any command' : 'seomator'}`);
    }
  }

  if (problems.length > 0) {
    console.error(`check-doc-refs: ${problems.length} problem${problems.length === 1 ? '' : 's'} in the docs:`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log(`check-doc-refs: links and flags of ${files.length} documents hold, against ${commands.size} commands.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
