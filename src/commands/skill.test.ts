import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runSkillInstall, runSkillUpdate, shellQuote } from './skill.js';
import { getVersion } from '../version.js';
import { swapCrashPoint, swapInSkill, recoverSwap } from '../update/skill-install.js';
import { SKILL_FILES, startChannel, tempWorld, type TestChannel } from '../update/test-channel.js';

const saved = { ...process.env };
const version = getVersion();
let world: ReturnType<typeof tempWorld>;
let channel: TestChannel;
let out: string[];
let err: string[];

beforeEach(async () => {
  world = tempWorld();
  channel = await startChannel();
  channel.publish(version);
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

const where = () => ({ home: world.home, cwd: world.cwd });
const userDir = () => path.join(world.home, '.claude', 'skills', 'seo-audit');
const agentsDir = () => path.join(world.home, '.agents', 'skills', 'seo-audit');
const json = () => JSON.parse(out.join('\n'));
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), 'utf8');

/** A copy as a git clone would leave it */
function gitCopy(dir: string, dirty = false): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'old skill');
  fs.writeFileSync(path.join(dir, 'README.md'), 'repo readme');
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
  git('init', '-q');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  if (dirty) fs.writeFileSync(path.join(dir, 'SKILL.md'), 'edited skill');
}

describe('skill install', () => {
  it("installs this version's skill with a marker, and says what to do next", async () => {
    await runSkillInstall({}, where());
    expect(read(userDir(), 'SKILL.md')).toBe(SKILL_FILES['SKILL.md']);
    expect(read(userDir(), 'references/rules.md')).toBe(SKILL_FILES['references/rules.md']);
    expect(JSON.parse(read(userDir(), '.seomator-skill.json')).version).toBe(version);
    expect(out.join('\n')).toContain(`Installed the seo-audit skill ${version} in ${userDir()}. Start a new agent session to load it.`);
    expect(process.exitCode).toBe(0);
  });

  it('asks for its own version, never latest', async () => {
    await runSkillInstall({ json: true }, where());
    expect(channel.requests).toContain(`/releases/${version}/release.json`);
    expect(channel.requests).not.toContain('/latest.json');
    expect(json()).toMatchObject({ ok: true, version, skills: [{ path: userDir(), outcome: 'installed' }] });
  });

  it('writes nothing when a file does not match its hash', async () => {
    channel.routes.set(`/releases/${version}/skill/SKILL.md`, 'tampered');
    await runSkillInstall({ json: true }, where());
    expect(json()).toMatchObject({ error: true, code: 'skill-verify-failed', exitCode: 2 });
    expect(fs.existsSync(userDir())).toBe(false);
    expect(process.exitCode).toBe(2);
  });

  it('says plainly when no skill is published for this version', async () => {
    channel.routes.clear();
    await runSkillInstall({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-not-published' });
    expect(json().message).toContain('Nothing was installed');
    expect(fs.existsSync(userDir())).toBe(false);
  });

  it('says the installed copy keeps working when there is one', async () => {
    await runSkillInstall({ json: true }, where());
    out.length = 0;
    channel.routes.clear();
    await runSkillInstall({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-not-published' });
    expect(json().message).toContain('Your installed skill keeps working');
  });

  it('refuses a signature from a key it does not trust', async () => {
    process.env['SEOMATOR_UPDATE_TEST_PUBKEY'] = (await import('../update/test-channel.js')).makeKey().spkiBase64;
    await runSkillInstall({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-verify-failed' });
    expect(fs.existsSync(userDir())).toBe(false);
  });

  it('will not create a second copy beside an existing one', async () => {
    gitCopy(agentsDir());
    await runSkillInstall({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-exists-elsewhere', details: { existing: agentsDir() } });
    expect(fs.existsSync(userDir())).toBe(false);
  });

  it('leaves a git checkout alone, naming the exact command to replace it', async () => {
    gitCopy(agentsDir());
    await runSkillInstall({ dir: agentsDir(), json: true }, where());
    const result = json();
    expect(result).toMatchObject({ code: 'skill-migration-required', exitCode: 2 });
    expect(result.details.skills[0].command).toBe(`seomator skill install --dir ${shellQuote(agentsDir())} --replace`);
    expect(read(agentsDir(), 'SKILL.md')).toBe('old skill');
  });

  it('--replace moves the checkout to a backup outside the skills folders', async () => {
    gitCopy(agentsDir());
    await runSkillInstall({ dir: agentsDir(), replace: true, json: true }, where());
    const [result] = json().skills;
    expect(result.outcome).toBe('updated');
    expect(result.backup.startsWith(path.join(world.seomatorHome, 'skill-backups'))).toBe(true);
    expect(fs.existsSync(path.join(result.backup, '.git'))).toBe(true);
    expect(fs.existsSync(path.join(agentsDir(), '.git'))).toBe(false);
    expect(fs.readdirSync(path.dirname(agentsDir()))).toEqual(['seo-audit']);
  });

  it('never runs git in a checkout, so a hostile repo config cannot execute', async () => {
    const project = path.join(world.cwd, '.claude', 'skills', 'seo-audit');
    gitCopy(project);
    const marker = path.join(world.root, 'fsmonitor-ran');
    execFileSync('git', ['-C', project, 'config', 'core.fsmonitor', `touch ${marker}`]);
    await runSkillUpdate({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-migration-required' });
    out = [];
    await runSkillInstall({ dir: project, replace: true, json: true }, where());
    expect(json().skills[0].outcome).toBe('updated');
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('--replace keeps uncommitted changes, whole, in the backup', async () => {
    gitCopy(agentsDir(), true);
    await runSkillInstall({ dir: agentsDir(), replace: true, json: true }, where());
    const [result] = json().skills;
    expect(read(result.backup, 'SKILL.md')).toBe('edited skill');
    expect(read(agentsDir(), 'SKILL.md')).toBe(SKILL_FILES['SKILL.md']);
  });

  it('does not follow a symlink or read an oversized file in a copy', async () => {
    fs.mkdirSync(userDir(), { recursive: true });
    fs.writeFileSync(path.join(userDir(), 'SKILL.md'), 'mine');
    fs.symlinkSync('/dev/zero', path.join(userDir(), 'zero'));
    await runSkillUpdate({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-migration-required' });

    fs.rmSync(path.join(userDir(), 'zero'));
    fs.writeFileSync(path.join(userDir(), 'huge.md'), Buffer.alloc(2 * 1024 * 1024));
    out = [];
    await runSkillUpdate({ json: true }, where());
    expect(json()).toMatchObject({ code: 'skill-migration-required' });
  });

  it('rejects --project with --dir before doing anything', async () => {
    await runSkillInstall({ project: true, dir: '/tmp/x', json: true }, where());
    expect(json()).toMatchObject({ code: 'usage', exitCode: 2 });
    expect(channel.requests).toEqual([]);
  });
});

describe('skill update', () => {
  it('says nothing is installed, listing where it looked', async () => {
    await runSkillUpdate({ json: true }, where());
    const result = json();
    expect(result).toMatchObject({ code: 'skill-not-installed', exitCode: 2 });
    expect(result.details.searched).toContain(userDir());
  });

  it('updates a copy it installed, and reports a current one as current', async () => {
    await runSkillInstall({}, where());
    out = [];
    await runSkillUpdate({ json: true }, where());
    expect(json()).toMatchObject({ ok: true, skills: [{ outcome: 'current' }] });

    const marker = JSON.parse(read(userDir(), '.seomator-skill.json'));
    fs.writeFileSync(path.join(userDir(), '.seomator-skill.json'), JSON.stringify({ ...marker, version: '8.0.0' }));
    out = [];
    await runSkillUpdate({ json: true }, where());
    expect(json()).toMatchObject({ ok: true, skills: [{ outcome: 'updated', from: '8.0.0' }] });
  });

  it('refuses a copy with local edits, naming the files', async () => {
    await runSkillInstall({}, where());
    fs.appendFileSync(path.join(userDir(), 'SKILL.md'), '\nmy note');
    fs.writeFileSync(path.join(userDir(), 'extra.md'), 'mine');
    out = [];
    await runSkillUpdate({ json: true }, where());
    const result = json();
    expect(result).toMatchObject({ code: 'skill-modified' });
    expect(result.message).toContain('SKILL.md (changed)');
    expect(result.message).toContain('extra.md (added)');
    expect(read(userDir(), 'extra.md')).toBe('mine');
  });

  it('updates a symlinked copy once, and keeps the link', async () => {
    fs.mkdirSync(path.dirname(agentsDir()), { recursive: true });
    await runSkillInstall({ dir: agentsDir() }, where());
    fs.mkdirSync(path.dirname(userDir()), { recursive: true });
    fs.symlinkSync(agentsDir(), userDir());
    const marker = JSON.parse(read(agentsDir(), '.seomator-skill.json'));
    fs.writeFileSync(path.join(agentsDir(), '.seomator-skill.json'), JSON.stringify({ ...marker, version: '8.0.0' }));
    out = [];
    await runSkillUpdate({ json: true }, where());
    const { skills } = json();
    expect(skills).toHaveLength(1);
    expect(skills[0].outcome).toBe('updated');
    expect(fs.lstatSync(userDir()).isSymbolicLink()).toBe(true);
  });

  it('finds a copy installed with --dir, and forgets one that vanished', async () => {
    const custom = path.join(world.root, 'custom', 'seo-audit');
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    await runSkillInstall({ dir: custom }, where());
    out = [];
    await runSkillUpdate({ json: true }, where());
    expect(json().skills.map((s: { path: string }) => s.path)).toContain(custom);

    fs.rmSync(custom, { recursive: true });
    await runSkillInstall({}, where());
    out = [];
    await runSkillUpdate({ json: true }, where());
    expect(json().notes).toEqual([`Forgot ${custom}: it no longer exists.`]);
  });
});

describe('the swap survives a crash at any step', () => {
  const files = new Map(Object.entries(SKILL_FILES).map(([p, body]) => [p, Buffer.from(body)]));
  const marker = { version: '9.9.9', files: {} };

  for (const step of ['staged', 'old-moved', 'committed'] as const) {
    it(`after ${step}, the next run leaves exactly one skill folder`, () => {
      const target = path.join(world.root, 'skills', 'seo-audit');
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, 'SKILL.md'), 'old');
      swapCrashPoint.after = step;
      try {
        expect(() => swapInSkill(target, files, marker)).toThrow();
      } finally {
        swapCrashPoint.after = undefined;
      }
      recoverSwap(target);
      expect(fs.readdirSync(path.dirname(target))).toEqual(['seo-audit']);
      expect(read(target, 'SKILL.md')).toBe(step === 'committed' ? SKILL_FILES['SKILL.md'] : 'old');
    });
  }
});
