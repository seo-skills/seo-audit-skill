/**
 * The release script and the CLI must agree on every byte of the channel.
 *
 * This runs `scripts/release-assets.mjs` for real (dry run, into a folder),
 * serves that folder over HTTP, and reads it back through the CLI's own
 * manifest code with the throwaway key that signed it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { fetchLatest, fetchRelease, fetchSkillFiles, keyIdOf } from './manifest.js';
import { openChannel } from './check.js';

const repo = path.resolve(__dirname, '../..');
const script = path.join(repo, 'scripts/release-assets.mjs');
const version = '8.0.1';
const hasTag = spawnSync('git', ['rev-parse', '-q', '--verify', `v${version}^{commit}`], { cwd: repo }).status === 0;

let out: string;
let keyFile: string;
let spki: string;
let server: Server;
let base: string;

function release(...args: string[]): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [script, ...args, '--dry-run', '--allow-unpinned', '--out', out, '--key', keyFile, '--secrets', path.join(out, 'none.env')], {
    cwd: repo,
    encoding: 'utf8',
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeAll(async () => {
  if (!hasTag) return;
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-release-'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  keyFile = path.join(out, 'key.pem');
  fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

  server = createServer((req, res) => {
    const file = path.join(out, ...decodeURIComponent((req.url ?? '/').split('?')[0]).split('/').filter(Boolean));
    if (!file.startsWith(out) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end(fs.readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  if (!hasTag) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(out, { recursive: true, force: true });
});

describe.skipIf(!hasTag)('release-assets → CLI round trip', () => {
  const env = () => ({ SEOMATOR_UPDATE_BASE: base, SEOMATOR_UPDATE_TEST_PUBKEY: spki });

  it('prepare writes a signed release the CLI verifies, with the tag\'s exact skill bytes', async () => {
    const run = release('prepare', '--version', version, '--no-npm-check');
    expect(run.status, run.output).toBe(0);
    expect(fs.existsSync(path.join(out, 'releases', version, '.complete'))).toBe(true);

    const { base: channelBase, keys } = openChannel(env());
    const record = await fetchRelease(channelBase, keys, version);
    expect(record.source?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const files = await fetchSkillFiles(channelBase, record);
    // The files of the tag, whatever they are: a new reference is shipped without this list being told
    const tagged = execFileSync('git', ['ls-tree', '-r', '--name-only', `v${version}`, 'skill/'], { cwd: repo, encoding: 'utf8' }).trim().split('\n').map((file) => file.slice('skill/'.length));
    // README.md is for people who browse the repository
    const expected = tagged.filter((file) => file !== 'README.md');
    expect(expected).toEqual(expect.arrayContaining(['SKILL.md', 'references/rules.md']));
    expect([...files.keys()].sort()).toEqual(expected.sort());
    for (const file of expected) {
      const bytes = execFileSync('git', ['show', `v${version}:skill/${file}`], { cwd: repo });
      expect(Buffer.from(files.get(file) as Uint8Array).equals(bytes), file).toBe(true);
    }
  });

  it('never prints the signing key', () => {
    const run = release('prepare', '--version', version, '--no-npm-check');
    expect(run.output).toContain('already complete');
    expect(run.output).not.toContain(fs.readFileSync(keyFile, 'utf8').split('\n')[1]);
  });

  it('promote writes the only pointer, raising the serial each time', async () => {
    expect(release('promote', version).status).toBe(0);
    const { base: channelBase, keys } = openChannel(env());
    const first = await fetchLatest(channelBase, keys);
    expect(first).toMatchObject({ schema: 1, channel: 'production', serial: 1, version, withdrawn: [] });

    expect(release('promote', version, '--withdraw', '8.0.0').status).toBe(0);
    expect(release('promote', version).status).toBe(0);
    const third = await fetchLatest(channelBase, keys);
    expect(third.serial).toBe(3);
    expect(third.withdrawn).toEqual(['8.0.0']);
  });

  it('writes the downloads page from the signed manifest', () => {
    const page = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    const record = execFileSync('git', ['show', `v${version}:skill/SKILL.md`], { cwd: repo });
    expect(page).toContain(`npx -y @seomator/seo-audit@latest serve`);
    expect(page).toContain(require('node:crypto').createHash('sha256').update(record).digest('hex'));
    expect(page).not.toContain('github.com');
  });

  it('publishes a Mac disk image under its own name and the latest name, and the page links it', () => {
    const dmg = path.join(out, 'SEOmator-8.0.1-mac.dmg');
    fs.writeFileSync(dmg, Buffer.from('stand-in for a disk image'));
    const run = release('desktop', '--dmg', dmg, '--version', version, '--allow-unnotarized');
    expect(run.status, run.output).toBe(0);
    const versioned = fs.readFileSync(path.join(out, 'desktop', `SEOmator-${version}-mac.dmg`));
    expect(fs.readFileSync(path.join(out, 'desktop', 'SEOmator-mac.dmg')).equals(versioned)).toBe(true);
    const info = JSON.parse(fs.readFileSync(path.join(out, 'desktop', 'mac.json'), 'utf8'));
    expect(info).toMatchObject({ schema: 1, version, file: `SEOmator-${version}-mac.dmg`, bytes: versioned.length });
    const page = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    expect(page).toContain('/desktop/SEOmator-mac.dmg');
    expect(page).toContain(info.sha256);
  });

  it('keeps the Mac section when a release is promoted later', () => {
    expect(release('promote', version).status).toBe(0);
    expect(fs.readFileSync(path.join(out, 'index.html'), 'utf8')).toContain('Download for Mac');
  });

  it.runIf(process.platform === 'darwin')('refuses a file that is not a notarized disk image', () => {
    const run = release('desktop', '--dmg', path.join(out, 'SEOmator-8.0.1-mac.dmg'), '--version', version);
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('is not a disk image macOS can open');
  });

  it('refuses to change a published file', () => {
    fs.rmSync(path.join(out, 'releases', version, '.complete'));
    fs.writeFileSync(path.join(out, 'releases', version, 'notes.md'), 'changed');
    const run = release('prepare', '--version', version, '--no-npm-check');
    expect(run.status).not.toBe(0);
    expect(run.output).toContain('already exists with different content');
  });

  it('refuses a key that no released CLI pins, outside a dry run', () => {
    const result = spawnSync(process.execPath, [script, 'promote', version, '--key', keyFile, '--secrets', path.join(out, 'none.env')], { cwd: repo, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`${keyIdOf(Buffer.from(spki, 'base64'))} is not pinned`);
  });
});
