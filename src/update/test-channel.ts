/**
 * Test helper: a release channel on 127.0.0.1, signed with a throwaway key.
 *
 * Only tests import this. It mirrors what `release-assets` publishes, so the
 * CLI is exercised against real envelopes over a real socket.
 */
import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { keyIdOf, sha256Hex } from './manifest.js';

export interface TestKey {
  privateKey: KeyObject;
  spkiBase64: string;
  keyId: string;
}

export function makeKey(): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { privateKey, spkiBase64: spki.toString('base64'), keyId: keyIdOf(spki) };
}

export function envelope(document: unknown, key: TestKey): string {
  const payload = Buffer.from(JSON.stringify(document));
  return JSON.stringify({ payload: payload.toString('base64'), sig: sign(null, payload, key.privateKey).toString('base64'), keyId: key.keyId });
}

export const SKILL_FILES: Record<string, string> = {
  'SKILL.md': '---\nname: seo-audit\n---\n# SEO audit\n',
  'references/rules.md': '# Rules\n',
};

export function releaseDocument(version: string, files: Record<string, string> = SKILL_FILES): Record<string, unknown> {
  return {
    schema: 1,
    version,
    skill: {
      name: 'seo-audit',
      files: Object.entries(files).map(([filePath, body]) => ({ path: filePath, sha256: sha256Hex(body), bytes: Buffer.byteLength(body) })),
    },
  };
}

export function latestDocument(version: string, serial: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { schema: 1, channel: 'production', serial, version, released: '2026-11-20', expires: '2099-01-01', withdrawn: [], ...extra };
}

export interface TestChannel {
  base: string;
  key: TestKey;
  /** path → body (a string) or a status code */
  routes: Map<string, string | number>;
  requests: string[];
  publish(version: string, latest?: { serial: number; extra?: Record<string, unknown> }, files?: Record<string, string>): void;
  env(): NodeJS.ProcessEnv;
  close(): Promise<void>;
}

export async function startChannel(): Promise<TestChannel> {
  const key = makeKey();
  const routes = new Map<string, string | number>();
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const route = routes.get(req.url ?? '');
    if (route === undefined || typeof route === 'number') {
      res.writeHead(typeof route === 'number' ? route : 404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(route);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  return {
    base,
    key,
    routes,
    requests,
    publish(version, latest, files = SKILL_FILES) {
      routes.set(`/releases/${version}/release.json`, envelope(releaseDocument(version, files), key));
      for (const [filePath, body] of Object.entries(files)) routes.set(`/releases/${version}/skill/${filePath}`, body);
      if (latest) routes.set('/latest.json', envelope(latestDocument(version, latest.serial, latest.extra), key));
    },
    env() {
      return { SEOMATOR_UPDATE_BASE: base, SEOMATOR_UPDATE_TEST_PUBKEY: key.spkiBase64 };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A fresh SEOMATOR_HOME, home and project folder for one test */
export function tempWorld(): { root: string; home: string; cwd: string; seomatorHome: string; cleanup(): void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-update-'));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'project');
  const seomatorHome = path.join(root, 'seomator-home');
  for (const dir of [home, cwd, seomatorHome]) fs.mkdirSync(dir, { recursive: true });
  return { root, home, cwd, seomatorHome, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
