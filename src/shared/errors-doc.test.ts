/**
 * docs/errors.md lists every error code. The codes are read from the source,
 * so a new one that is not described there, or one described there that no
 * longer exists, fails here.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
/** `code` there names a remark on a comparison or on structured data, not a failure */
const NOT_ERRORS = ['src/dashboard/contract.ts', 'src/dashboard/comparison.ts', 'src/structured-data/check-google.ts', 'src/structured-data/read.ts'];
/** Never shown under these names: `classifyError` puts a code of the page on the first, and the second is for the recorded test sites */
const INTERNAL = ['body-too-large', 'replay-miss'];
const UNIONS = ['AuditErrorCode', 'ApiErrorCode', 'UpdateErrorCode'];
const KEBAB = /'([a-z][a-z0-9-]*)'/g;

function codesInSource(): Map<string, string> {
  const found = new Map<string, string>();
  const files = (readdirSync(join(ROOT, 'src'), { recursive: true }) as string[])
    .map((file) => `src/${file}`)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('src/rules/') && !NOT_ERRORS.includes(file));
  for (const file of files) {
    const text = readFileSync(join(ROOT, file), 'utf8');
    const expressions = [
      ...[...text.matchAll(/\bcode: ([^,}\n]*)/g)].map((m) => m[1]!),
      ...[...text.matchAll(/\b(?:refuse|failed)\((\s*'[^']*'),/g)].map((m) => m[1]!),
      ...[...text.matchAll(/new (?:AuditError|ApiError|UpdateError)\((?:\d+,)?(\s*'[^']*')/g)].map((m) => m[1]!),
      ...[...text.matchAll(/readonly code = ('[^']*')/g)].map((m) => m[1]!),
      ...UNIONS.map((name) => new RegExp(`type ${name} =([^;]*);`).exec(text)?.[1] ?? ''),
    ];
    for (const [, code] of expressions.join('\n').matchAll(KEBAB)) if (!found.has(code!) && !INTERNAL.includes(code!)) found.set(code!, file);
  }
  return found;
}

/** The codes in the first column of the page's tables */
function codesInDocs(): Set<string> {
  const rows = readFileSync(join(ROOT, 'docs/errors.md'), 'utf8').split('\n').filter((line) => line.startsWith('| `'));
  return new Set(rows.flatMap((row) => [...row.split('|')[1]!.matchAll(/`([a-z][a-z0-9-]*)`/g)].map((m) => m[1]!)));
}

describe('docs/errors.md', () => {
  it('has every error code the source has, and no other', () => {
    const source = codesInSource();
    const docs = codesInDocs();
    expect(source.size).toBeGreaterThan(60);
    expect([...source].filter(([code]) => !docs.has(code)).map(([code, file]) => `${code} (${file})`)).toEqual([]);
    expect([...docs].filter((code) => !source.has(code))).toEqual([]);
  });
});
