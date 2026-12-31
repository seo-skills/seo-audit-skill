import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { EventEmitter } from 'node:events';
import { compareVersions, isValidVersion } from './version.js';
import {
  fetchLatest,
  openEnvelope,
  parseLatest,
  parseRelease,
  resolveUpdateBase,
  skillFileSetProblem,
  trustedKeys,
  UpdateError,
} from './manifest.js';
import { cacheNamespace, readCache, takeClaim, writeCache, CLAIM_TTL_MS } from './cache.js';
import {
  checkDisabled,
  DISCLOSURE,
  emitNotice,
  noticeFor,
  openChannel,
  refresh,
  startBackgroundRefresh,
  statusFrom,
} from './check.js';
import { detectInstallKind, otherGlobalManager, pathKind } from './install-kind.js';
import { envelope, latestDocument, makeKey, releaseDocument, startChannel, tempWorld, type TestChannel } from './test-channel.js';

const saved = { ...process.env };
let world: ReturnType<typeof tempWorld>;
let channel: TestChannel;

beforeEach(async () => {
  world = tempWorld();
  channel = await startChannel();
  process.env['SEOMATOR_HOME'] = world.seomatorHome;
});

afterEach(async () => {
  process.env = { ...saved };
  await channel.close();
  world.cleanup();
});

/** The env a real run would have: test channel, no CI, no test-runner flag */
function runEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { SEOMATOR_HOME: world.seomatorHome, ...channel.env(), ...extra };
}

describe('versions from the network', () => {
  it('accepts x.y.z and prereleases, nothing that could reach a shell', () => {
    expect(isValidVersion('8.1.0')).toBe(true);
    expect(isValidVersion('8.1.0-rc.1')).toBe(true);
    expect(isValidVersion('8.1.0; rm -rf ~')).toBe(false);
    expect(isValidVersion('8.1.0 --registry=http://evil')).toBe(false);
    expect(isValidVersion('latest')).toBe(false);
  });

  it('orders releases, and a prerelease below its release', () => {
    expect(compareVersions('8.1.0', '8.0.1')).toBeGreaterThan(0);
    expect(compareVersions('8.0.10', '8.0.9')).toBeGreaterThan(0);
    expect(compareVersions('8.1.0-rc.1', '8.1.0')).toBeLessThan(0);
    expect(compareVersions('8.1.0-rc.2', '8.1.0-rc.10')).toBeLessThan(0);
    expect(compareVersions('8.1.0', '8.1.0')).toBe(0);
  });
});

describe('the update base', () => {
  it('defaults to downloads.seomator.com over https', () => {
    expect(resolveUpdateBase({})).toEqual({ href: 'https://downloads.seomator.com', loopback: false, channel: 'production' });
  });

  it('refuses plain http except on a loopback address', () => {
    expect(() => resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://downloads.example.com' })).toThrow(UpdateError);
    expect(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://127.0.0.1:8000/' }).loopback).toBe(true);
    expect(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://[::1]:8000' }).loopback).toBe(true);
  });

  it('a base ending in /staging reads only the staging channel', () => {
    expect(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'https://downloads.seomator.com/staging' }).channel).toBe('staging');
  });

  it('honours a test key only for a loopback base', () => {
    const key = makeKey();
    const env = { SEOMATOR_UPDATE_TEST_PUBKEY: key.spkiBase64 };
    expect(trustedKeys(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://127.0.0.1:1' }), env).has(key.keyId)).toBe(true);
    expect(trustedKeys(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'https://downloads.seomator.com' }), env).has(key.keyId)).toBe(false);
  });
});

describe('signed envelopes', () => {
  const key = makeKey();
  const keys = trustedKeys(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://127.0.0.1:1' }), { SEOMATOR_UPDATE_TEST_PUBKEY: key.spkiBase64 });
  const doc = latestDocument('8.1.0', 3);

  it('opens one signed by a trusted key', () => {
    expect(openEnvelope(Buffer.from(envelope(doc, key)), keys)).toEqual(doc);
  });

  it('rejects a tampered payload', () => {
    const parsed = JSON.parse(envelope(doc, key));
    const bytes = Buffer.from(parsed.payload, 'base64');
    bytes[10] ^= 1;
    parsed.payload = bytes.toString('base64');
    expect(() => openEnvelope(Buffer.from(JSON.stringify(parsed)), keys)).toThrow(/signature does not match/);
  });

  it('rejects a key it does not trust, and a missing signature', () => {
    expect(() => openEnvelope(Buffer.from(envelope(doc, makeKey())), keys)).toThrow(/does not trust/);
    const unsigned = JSON.stringify({ payload: Buffer.from(JSON.stringify(doc)).toString('base64'), keyId: key.keyId });
    expect(() => openEnvelope(Buffer.from(unsigned), keys)).toThrow(/not a signed envelope/);
    expect(() => openEnvelope(Buffer.from(JSON.stringify(doc)), keys)).toThrow(/not a signed envelope/);
  });

  it('accepts any pinned key, so keys can rotate', () => {
    const second = makeKey();
    const both = new Map([...keys, ...trustedKeys(resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'http://127.0.0.1:1' }), { SEOMATOR_UPDATE_TEST_PUBKEY: second.spkiBase64 })]);
    expect(openEnvelope(Buffer.from(envelope(doc, second)), both)).toEqual(doc);
  });
});

describe('manifest documents', () => {
  it('reads schema 1 and ignores fields it does not know', () => {
    expect(parseLatest({ ...latestDocument('8.1.0', 1), future: 'x' }).version).toBe('8.1.0');
    expect(parseRelease({ ...releaseDocument('8.1.0'), desktop: { mac: 'x' } }).skill.files).toHaveLength(2);
  });

  it('refuses an unknown schema and a version that is not one', () => {
    expect(() => parseLatest({ ...latestDocument('8.1.0', 1), schema: 2 })).toThrow(/schema 2/);
    expect(() => parseLatest(latestDocument('8.1.0; rm -rf ~', 1))).toThrow(/version/);
  });

  it('refuses unsafe skill file sets before anything downloads', () => {
    const file = (p: string, bytes = 10) => ({ path: p, sha256: 'a'.repeat(64), bytes });
    const skill = file('SKILL.md');
    expect(skillFileSetProblem([skill, file('../x')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('/etc/passwd')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('a:b')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('references\\x.md')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('CON')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('.seomator-skill.json')])).toMatch(/Rejected/);
    expect(skillFileSetProblem([skill, file('skill.md')])).toMatch(/ignoring case/);
    expect(skillFileSetProblem([skill, file('big.md', 2 * 1024 * 1024)])).toMatch(/1 MB/);
    expect(skillFileSetProblem([file('README.md')])).toMatch(/no SKILL.md/);
    expect(skillFileSetProblem([skill, file('references/rules.md')])).toBeNull();
    // The skill as it stands is one the CLI will install from the next release
    const folder = path.resolve(__dirname, '../../skill');
    const own = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name !== 'README.md').map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)));
    expect(own.sort()).toEqual(expect.arrayContaining(['SKILL.md', 'references/commands.md', 'references/rules.md']));
    expect(skillFileSetProblem(own.map((name) => file(name, fs.statSync(path.join(folder, name)).size)))).toBeNull();
  });
});

describe('reading latest.json', () => {
  it('rejects a staging pointer on a production base', async () => {
    channel.routes.set('/latest.json', envelope(latestDocument('8.1.0', 1, { channel: 'staging' }), channel.key));
    const { base, keys } = openChannel(runEnv());
    await expect(fetchLatest(base, keys)).rejects.toMatchObject({ code: 'channel' });
  });

  it('stops believing a pointer after it expires', async () => {
    channel.routes.set('/latest.json', envelope(latestDocument('8.1.0', 1, { expires: '2026-01-01' }), channel.key));
    const { base, keys } = openChannel(runEnv());
    await expect(fetchLatest(base, keys, new Date('2026-11-20'))).rejects.toMatchObject({ code: 'expired' });
  });

  it('names a 404 and an unreachable host', async () => {
    const { base, keys } = openChannel(runEnv());
    await expect(fetchLatest(base, keys)).rejects.toMatchObject({ code: 'not-found' });
    const dead = openChannel(runEnv({ SEOMATOR_UPDATE_BASE: 'http://127.0.0.1:9' }));
    await expect(fetchLatest(dead.base, dead.keys)).rejects.toMatchObject({ code: 'offline' });
  });
});

describe('refresh and the serial high-water mark', () => {
  it('records the pointer and clears the last error', async () => {
    channel.publish('8.1.0', { serial: 5 });
    const live = openChannel(runEnv());
    const result = await refresh(live);
    expect(result.pointer?.version).toBe('8.1.0');
    expect(readCache(live.namespace)).toMatchObject({ serial: 5, latest: { version: '8.1.0' }, lastError: null });
  });

  it('ignores a replayed older pointer, and says so', async () => {
    const live = openChannel(runEnv());
    channel.publish('8.2.0', { serial: 7 });
    await refresh(live);
    channel.publish('8.1.0', { serial: 6 });
    const result = await refresh(live);
    expect(result.error?.code).toBe('stale');
    expect(readCache(live.namespace).latest?.version).toBe('8.2.0');
  });

  it('accepts a rollback: a newer serial pointing at an older version', async () => {
    const live = openChannel(runEnv());
    channel.publish('8.2.0', { serial: 7 });
    await refresh(live);
    channel.publish('8.1.0', { serial: 8 });
    await refresh(live);
    expect(readCache(live.namespace).latest?.version).toBe('8.1.0');
  });

  it('records a bad signature as the last error', async () => {
    channel.routes.set('/latest.json', envelope(latestDocument('8.1.0', 1), makeKey()));
    const live = openChannel(runEnv());
    expect((await refresh(live)).error?.code).toBe('signature');
    expect(readCache(live.namespace).lastError?.code).toBe('signature');
  });

  it('keeps a staging or test-key run out of the production cache', () => {
    const prod = resolveUpdateBase({});
    const staging = resolveUpdateBase({ SEOMATOR_UPDATE_BASE: 'https://downloads.seomator.com/staging' });
    expect(cacheNamespace(prod, false)).not.toBe(cacheNamespace(staging, false));
    expect(cacheNamespace(prod, false)).not.toBe(cacheNamespace(prod, true));
  });
});

describe('the background refresh', () => {
  function fakeSpawn() {
    const calls: string[][] = [];
    const spawnFn = ((_cmd: string, args: string[]) => {
      calls.push(args);
      const child = new EventEmitter() as EventEmitter & { unref(): void };
      child.unref = () => {};
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    return { calls, spawnFn };
  }

  it('starts one refresh for several runs at once', () => {
    const { calls, spawnFn } = fakeSpawn();
    const env = runEnv();
    expect(startBackgroundRefresh(env, Date.now(), spawnFn, '/x/cli.js')).toBe(true);
    expect(startBackgroundRefresh(env, Date.now(), spawnFn, '/x/cli.js')).toBe(false);
    expect(calls).toEqual([['/x/cli.js', 'self', '__refresh-update-cache']]);
  });

  it('does not start one when the cache is less than a day old', () => {
    const { calls, spawnFn } = fakeSpawn();
    const live = openChannel(runEnv());
    writeCache(live.namespace, { attemptedAt: new Date().toISOString() });
    expect(startBackgroundRefresh(runEnv(), Date.now(), spawnFn, '/x/cli.js')).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('never runs under CI or an opt-out', () => {
    const { calls, spawnFn } = fakeSpawn();
    for (const extra of [{ CI: 'true' }, { SEOMATOR_NO_UPDATE_CHECK: '1' }, { NO_UPDATE_NOTIFIER: 'yes' }, { DO_NOT_TRACK: '1' }, { SEOMATOR_REPLAY: 'playback' }]) {
      expect(startBackgroundRefresh(runEnv(extra), Date.now(), spawnFn, '/x/cli.js')).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it('treats 0 and false as unset', () => {
    expect(checkDisabled(runEnv({ SEOMATOR_NO_UPDATE_CHECK: '0', CI: 'false' }))).toBeNull();
  });

  it('honours update.check = false in the global settings', () => {
    fs.writeFileSync(path.join(world.seomatorHome, 'settings.json'), JSON.stringify({ update: { check: false } }));
    expect(checkDisabled(runEnv())).toBe('setting');
  });

  it('takes over a claim left by a refresh that died', () => {
    const live = openChannel(runEnv());
    expect(takeClaim(live.namespace, Date.now())).toBe(true);
    expect(takeClaim(live.namespace, Date.now())).toBe(false);
    const claim = path.join(world.seomatorHome, 'update-check', `${live.namespace}.claim`);
    const old = new Date(Date.now() - CLAIM_TTL_MS - 1000);
    fs.utimesSync(claim, old, old);
    expect(takeClaim(live.namespace, Date.now())).toBe(true);
  });

  it('skips the refresh when the home folder cannot be written', () => {
    const blocked = path.join(world.root, 'file-not-folder');
    fs.writeFileSync(blocked, 'x');
    const { calls, spawnFn } = fakeSpawn();
    process.env['SEOMATOR_HOME'] = blocked;
    expect(startBackgroundRefresh(runEnv({ SEOMATOR_HOME: blocked }), Date.now(), spawnFn, '/x/cli.js')).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('the notice', () => {
  const now = new Date('2026-11-20T10:00:00Z');
  const where = () => ({ home: world.home, cwd: world.cwd });
  const latest = (version: string, withdrawn: string[] = []) => ({ latest: { version, released: '2026-11-20', withdrawn } });

  it('names the new version and the command, per install kind', () => {
    expect(noticeFor(latest('8.1.0'), { current: '8.0.1', kind: 'installed', command: 'audit', now, where: where() })?.line)
      .toBe('SEOmator 8.1.0 is out (you have 8.0.1). Run: seomator self update');
    expect(noticeFor(latest('8.1.0'), { current: '8.0.1', kind: 'npx', command: 'serve', now, where: where() })?.line)
      .toBe('SEOmator 8.1.0 is out (you have 8.0.1). Run: npx -y @seomator/seo-audit@latest serve');
    expect(noticeFor(latest('8.1.0'), { current: '8.0.1', kind: 'source', command: 'audit', now, where: where() })?.line)
      .toContain('Download: https://downloads.seomator.com/index.html');
  });

  it('says nothing when current or ahead', () => {
    expect(noticeFor(latest('8.0.1'), { current: '8.0.1', kind: 'installed', command: 'audit', now, where: where() })).toBeNull();
    expect(noticeFor(latest('8.0.1'), { current: '8.1.0', kind: 'installed', command: 'audit', now, where: where() })).toBeNull();
  });

  it('puts a withdrawn version first', () => {
    expect(noticeFor(latest('8.0.1', ['8.1.0']), { current: '8.1.0', kind: 'installed', command: 'audit', now, where: where() })?.line)
      .toBe('SEOmator 8.1.0 was withdrawn. Run: npm i -g @seomator/seo-audit@8.0.1 then seomator skill update');
  });

  it('notices a skill the CLI left behind, from its marker', () => {
    const dir = path.join(world.home, '.claude', 'skills', 'seo-audit');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.seomator-skill.json'), JSON.stringify({ version: '8.0.0', files: {} }));
    expect(noticeFor({}, { current: '8.0.1', kind: 'installed', command: 'audit', now, where: where() })?.line)
      .toBe('Your seo-audit skill is 8.0.0; SEOmator is 8.0.1. Run: seomator skill update');
  });

  it('discloses the check once, then says an update at most once a day', () => {
    const lines: string[] = [];
    const write = (line: string) => lines.push(line);
    emitNotice('audit', runEnv(), now, write, where());
    expect(lines).toEqual([DISCLOSURE]);

    const live = openChannel(runEnv());
    writeCache(live.namespace, { ...readCache(live.namespace), latest: { version: '99.0.0', released: '2026-11-20', withdrawn: [] } });
    emitNotice('audit', runEnv(), now, write, where());
    emitNotice('audit', runEnv(), new Date(now.getTime() + 60_000), write, where());
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^SEOmator 99\.0\.0 is out/);

    emitNotice('audit', runEnv(), new Date(now.getTime() + 25 * 3600_000), write, where());
    expect(lines).toHaveLength(3);
  });

  it('is silent when the check is off', () => {
    const lines: string[] = [];
    emitNotice('audit', runEnv({ CI: '1' }), now, (line) => lines.push(line), where());
    expect(lines).toEqual([]);
  });
});

describe('status', () => {
  it('reads where this version stands', () => {
    const cache = { checkedAt: 'x', latest: { version: '8.1.0', released: 'x', withdrawn: [] } };
    expect(statusFrom(cache, '8.0.1', false).status).toBe('available');
    expect(statusFrom(cache, '8.1.0', false).status).toBe('current');
    expect(statusFrom(cache, '8.2.0', false).status).toBe('ahead');
    expect(statusFrom(cache, '8.0.1', true).status).toBe('disabled');
    expect(statusFrom({ lastError: { code: 'offline', detail: 'x', at: 'x' } }, '8.0.1', false).status).toBe('error');
    expect(statusFrom({}, '8.0.1', false).status).toBe('unchecked');
  });
});

describe('install kind', () => {
  it('reads npx, other managers and projects from the path, either slash', () => {
    expect(pathKind('/Users/a/.npm/_npx/abc/node_modules/@seomator/seo-audit')).toBe('npx');
    expect(pathKind('C:\\Users\\a\\AppData\\Local\\npm-cache\\_npx\\abc\\node_modules\\@seomator\\seo-audit')).toBe('npx');
    expect(otherGlobalManager('/Users/a/Library/pnpm/global/5/node_modules/@seomator/seo-audit')?.name).toBe('pnpm');
    expect(otherGlobalManager('/Users/a/.volta/tools/image/packages/@seomator/seo-audit')?.name).toBe('Volta');
    expect(detectInstallKind('/work/site/node_modules/@seomator/seo-audit', '/usr/local/lib/node_modules')).toBe('project');
    expect(detectInstallKind(null, null)).toBe('unknown');
  });

  it('calls this checkout a source checkout', () => {
    expect(pathKind()).toBe('source');
  });
});

vi.setConfig({ testTimeout: 15000 });
