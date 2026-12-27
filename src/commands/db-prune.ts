import * as fs from 'node:fs';
import * as readline from 'node:readline/promises';
import chalk from 'chalk';
import { InvalidArgumentError } from 'commander';
import { closeAuditsDatabase, getAuditsDatabase, getAuditsDbPath } from '../storage/index.js';
import { compactAudits, pruneAudits, selectPrunable, type PrunableAudit } from '../storage/audits-db/prune.js';
import { emitCommandError } from './machine-error.js';

export interface DbPruneOptions {
  /** Milliseconds, from {@link parseAge} */
  olderThan?: number;
  keepLatest?: number;
  dryRun: boolean;
  yes: boolean;
}

const UNITS: Record<string, number> = { h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

/** `90d`, `12w` or `48h` in milliseconds. No `m`: it reads as minutes and as months. */
export function parseAge(value: string): number {
  const match = /^([1-9]\d{0,4})([hdw])$/.exec(value.trim());
  if (!match) throw new InvalidArgumentError('older-than must be a number with h, d or w, such as 90d');
  return Number(match[1]) * UNITS[match[2]!]!;
}

const count = (n: number): string => `${n} audit${n === 1 ? '' : 's'}`;

function print(audits: PrunableAudit[]): void {
  let domain: string | undefined;
  for (const audit of audits) {
    if (audit.domain !== domain) console.log(chalk.bold(`  ${(domain = audit.domain)}`));
    const pages = `${audit.pages} page${audit.pages === 1 ? '' : 's'}`;
    console.log(`    ${audit.auditId}  ${audit.endedAt}  ${audit.status === 'completed' ? `score ${audit.score}` : audit.status}, ${pages}  ${audit.startUrl}`);
  }
}

async function confirmed(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    // Ctrl-D and Ctrl-C end the question without an answer, which is a no
    const answer = await Promise.race([rl.question(question), new Promise<string>((resolve) => rl.once('close', () => resolve('')))]);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** Delete stored audits by age and number, after showing them */
export async function runDbPrune(options: DbPruneOptions): Promise<void> {
  const { olderThan, keepLatest } = options;
  if (olderThan === undefined && keepLatest === undefined) {
    emitCommandError({
      json: false,
      code: 'invalid-option',
      message: 'db prune needs --older-than, --keep-latest or both.',
      hint: 'See what it would remove: seomator db prune --older-than 90d --keep-latest 5 --dry-run',
      exitCode: 2,
    });
    return;
  }
  if (!fs.existsSync(getAuditsDbPath())) {
    console.log(`Nothing to remove: no audits are stored in ${getAuditsDbPath()}.`);
    return;
  }
  try {
    const db = getAuditsDatabase();
    const { remove, inUse } = selectPrunable(db, {
      ...(olderThan !== undefined && { olderThanMs: olderThan }),
      ...(keepLatest !== undefined && { keepLatest }),
    });
    if (inUse.length > 0) {
      console.log(`Kept, because ${inUse.length === 1 ? 'it is' : 'they are'} running or can be continued with --resume:`);
      print(inUse);
      console.log();
    }
    if (remove.length === 0) {
      console.log('Nothing to remove.');
      return;
    }
    console.log(`${options.dryRun ? 'Would remove' : 'To remove'} ${count(remove.length)} from ${db.path}, with the HTML stored for them:`);
    print(remove);
    console.log();
    if (options.dryRun) {
      console.log('Dry run: nothing was removed.');
      return;
    }
    if (!options.yes) {
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        emitCommandError({
          json: false,
          code: 'confirmation-needed',
          message: 'Nothing was removed: db prune asks before it deletes, and there is no terminal to ask on.',
          hint: 'Pass --yes to delete without being asked.',
          exitCode: 2,
        });
        return;
      }
      if (!(await confirmed(`Delete ${count(remove.length)}? This cannot be undone. [y/N] `))) {
        console.log('Nothing was removed.');
        return;
      }
    }
    const removed = pruneAudits(db, remove);
    console.log(chalk.green(`Removed ${count(removed.length)}.`));
    const spared = remove.length - removed.length;
    if (spared > 0) console.log(chalk.yellow(`Left ${count(spared)}: resumed or already deleted since the list was read.`));
    if (removed.length === 0) return;
    const freed = compactAudits(db);
    console.log(
      chalk.dim(freed === null ? 'audits.db keeps its size for now; the next audits use the space.' : `audits.db is ${(freed / 1_048_576).toFixed(1)} MB smaller.`)
    );
  } finally {
    closeAuditsDatabase();
  }
}
