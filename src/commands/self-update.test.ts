import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { channelNote, runSelfUpdate, updateCommand } from './self-update.js';
import { runConfig } from './config.js';
import { getVersion } from '../version.js';
import { installUpdateCheck } from '../update/check.js';
import { startChannel, tempWorld, type TestChannel } from '../update/test-channel.js';

const saved = { ...process.env };
const current = getVersion();
let world: ReturnType<typeof tempWorld>;
let channel: TestChannel;
let out: string[];
let err: string[];

beforeEach(async () => {
  world = tempWorld();
  channel = await startChannel();
  process.env = { ...saved, SEOMATOR_HOME: world.seomatorHome, ...channel.env() };
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void err.push(args.join(' ')));
  process.exitCode = 0;
});

afterEach(async () => {
  vi.restoreAllMocks();
  process.env = { ...saved };
  process.exitCode = 0;
  await channel.close();
  world.cleanup();
});

describe('self update --check', () => {
  it('exits 1 with the version and command when an update exists', async () => {
    channel.publish('99.0.0', { serial: 1 });
    await runSelfUpdate({ check: true, json: true });
    const result = JSON.parse(out.join('\n'));
    expect(result).toMatchObject({ current, latest: '99.0.0', status: 'available', kind: 'source', source: 'downloads', lastError: null });
    expect(result.command).toBe('npm install -g @seomator/seo-audit@99.0.0');
    expect(process.exitCode).toBe(1);
  });

  it('exits 0 when this is the latest', async () => {
    channel.publish(current, { serial: 1 });
    await runSelfUpdate({ check: true });
    expect(out).toEqual([`SEOmator ${current} is the latest.`]);
    expect(process.exitCode).toBe(0);
  });

  it('says so when this version is ahead of the published one', async () => {
    channel.publish('0.0.1', { serial: 1 });
    await runSelfUpdate({ check: true });
    expect(out[0]).toBe(`You have ${current}; the published version is 0.0.1.`);
    expect(process.exitCode).toBe(0);
  });
});

describe('self update', () => {
  it('gives a copy it cannot update in place the exact command, and exits 2', async () => {
    channel.publish('99.0.0', { serial: 1 });
    await runSelfUpdate({ json: true });
    const result = JSON.parse(out.join('\n'));
    expect(result).toMatchObject({ error: true, code: 'manual-update-required', exitCode: 2, details: { kind: 'source' } });
    expect(result.hint).toBe('Run: npm install -g @seomator/seo-audit@99.0.0');
    expect(process.exitCode).toBe(2);
  });

  it('has a command for every install kind', () => {
    expect(updateCommand('npm-global', '8.1.0', null)).toBe('npm install -g @seomator/seo-audit@8.1.0');
    expect(updateCommand('npx', '8.1.0', null)).toBe('npx -y @seomator/seo-audit@latest <command>');
    expect(updateCommand('other-global', '8.1.0', '/Users/a/Library/pnpm/global/5/node_modules/@seomator/seo-audit')).toBe('pnpm add -g @seomator/seo-audit@latest');
    expect(updateCommand('project', '8.1.0', '/work/site/node_modules/@seomator/seo-audit')).toBe("cd '/work/site' && npm install @seomator/seo-audit@8.1.0");
  });

  it('quotes a project path, so a hint an agent runs stays one argument', () => {
    expect(updateCommand('project', '8.1.0', "/work/a b; rm -rf ~/'x/node_modules/@seomator/seo-audit"))
      .toBe("cd '/work/a b; rm -rf ~/'\\''x' && npm install @seomator/seo-audit@8.1.0");
  });
});

describe('update.check in config', () => {
  it('is a global setting only', async () => {
    await runConfig('update.check', 'false', { global: false, local: false, list: false });
    expect(process.exitCode).toBe(2);
    expect(err.join('\n')).toContain('Run: seomator config update.check false --global');
  });

  it('writes the global setting the check reads', async () => {
    await runConfig('update.check', 'false', { global: true, local: false, list: false });
    const settings = JSON.parse(fs.readFileSync(path.join(world.seomatorHome, 'settings.json'), 'utf8'));
    expect(settings.update.check).toBe(false);
  });

  it('rejects a value other than true or false', async () => {
    await runConfig('update.check', 'sometimes', { global: true, local: false, list: false });
    expect(process.exitCode).toBe(2);
  });
});

describe('the daily check', () => {
  it('asks nothing when the command is the one that turns it off', () => {
    const start = vi.fn();
    installUpdateCheck(['node', 'cli.js', 'config', 'update.check', 'false', '--global'], {}, start);
    installUpdateCheck(['node', 'cli.js', '--version'], {}, start);
    expect(start).not.toHaveBeenCalled();
    // `mcp` starts one and never prints, so nothing is left on this process
    installUpdateCheck(['node', 'cli.js', 'mcp'], {}, start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('tells a rejected answer from a server it could not reach', () => {
    expect(channelNote({ code: 'offline', detail: 'x', at: '' })).toBe(
      "Couldn't reach downloads.seomator.com; asking npm for the latest version."
    );
    expect(channelNote({ code: 'signature', detail: 'The signature does not match (key ab)', at: '' })).toBe(
      'Ignored what downloads.seomator.com answered (The signature does not match (key ab)); asking npm for the latest version.'
    );
  });
});
