#!/usr/bin/env node
/**
 * Publish a release to downloads.seomator.com (Cloudflare R2).
 *
 *   npm run release:assets -- preflight
 *   npm run release:assets -- prepare [--version <v>] [--no-npm-check] [--no-source] [--staging]
 *   npm run release:assets -- promote <v> [--withdraw <v>]... [--staging]
 *   npm run release:assets -- index --version <v> --out <dir>
 *   npm run release:assets -- desktop --dmg release/SEOmator-<v>-mac.dmg [--version <v>]
 *
 * `prepare` builds one release folder, `releases/<v>/`, from the git tag
 * `v<v>` (never the working tree) and uploads it: the skill files, the
 * CHANGELOG section, the source archive, the published npm tarball, then the
 * signed `release.json`, then `.complete`. A folder is immutable once
 * `.complete` exists; a run that stopped halfway resumes, and a file that
 * already exists with different bytes is refused.
 *
 * `promote` is the only thing that writes the root `latest.json`: it takes a
 * lock, signs a pointer with the next serial, carries the withdrawn list
 * forward, and re-points the stable aliases and the downloads page. Rollback
 * is `promote <previous>`. Announcing is a separate step on purpose, so a
 * historical backfill (`prepare --version 8.0.1`) never moves anyone.
 *
 * `desktop` publishes the notarized Mac app: `desktop/SEOmator-<v>-mac.dmg`,
 * which never changes, a copy at `desktop/SEOmator-mac.dmg`, the address that
 * always serves the newest, and `desktop/mac.json` describing it; the
 * downloads page gains a Mac section. It refuses a disk image whose app
 * Gatekeeper does not accept as notarized, or whose version is not <v>.
 *
 * `--dry-run --out <dir>` writes everything to a folder instead of R2 and
 * needs only a signing key (`--key <pem>`), which is how the tests prove the
 * CLI reads exactly what this writes.
 *
 * Secrets come from ~/.config/seomator-release.env (or --secrets), a 0600
 * file outside the repo, and are passed only to the `aws` child. They are
 * never printed, dry run included.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = '@seomator/seo-audit';
const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const DEFAULT_BASE = 'https://downloads.seomator.com';
const DEFAULT_BUCKET = 'seomator-downloads';
const EXPIRY_DAYS = 180;
const DMG_TYPE = 'application/x-apple-diskimage';
const CACHE = {
  immutable: 'public, max-age=31536000, immutable',
  pointer: 'no-cache',
  alias: 'public, max-age=300',
};

// =============================================================================
// Arguments, secrets, output
// =============================================================================

function parseArgs(argv) {
  const args = { _: [], withdraw: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      args._.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if (['dry-run', 'no-npm-check', 'no-source', 'staging', 'allow-unpinned', 'allow-unnotarized'].includes(name)) {
      args[name] = true;
    } else if (['version', 'out', 'key', 'secrets', 'ref', 'withdraw', 'base', 'dmg'].includes(name)) {
      const value = argv[++i];
      if (value === undefined) fail(`--${name} needs a value`);
      if (name === 'withdraw') args.withdraw.push(value);
      else args[name] = value;
    } else {
      fail(`Unknown option --${name}`);
    }
  }
  return args;
}

function fail(message) {
  console.error(`release-assets: ${message}`);
  process.exit(1);
}

function say(message) {
  console.log(message);
}

/** KEY=value lines; comments and blank lines ignored; quotes stripped */
function loadEnvFile(file) {
  const values = {};
  if (!fs.existsSync(file)) return values;
  const mode = fs.statSync(file).mode & 0o077;
  if (mode !== 0) say(`warning: ${file} is readable by other users; chmod 600 it`);
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

function secrets(args) {
  const file = args.secrets ?? path.join(os.homedir(), '.config', 'seomator-release.env');
  return { ...loadEnvFile(file), ...pick(process.env, ['SEOMATOR_RELEASE_KEY', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ZONE_ID']) };
}

function pick(source, names) {
  return Object.fromEntries(names.filter((name) => source[name]).map((name) => [name, source[name]]));
}

// =============================================================================
// Hashing and signing
// =============================================================================

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function loadSigningKey(file) {
  if (!file) fail('No signing key. Set SEOMATOR_RELEASE_KEY to the path of the Ed25519 private key (PEM), or pass --key.');
  let key;
  try {
    key = createPrivateKey(fs.readFileSync(file));
  } catch (error) {
    fail(`Could not read the signing key at ${file}: ${error.message}`);
  }
  if (key.asymmetricKeyType !== 'ed25519') fail(`The signing key at ${file} is ${key.asymmetricKeyType}, not ed25519`);
  const spki = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return { key, spki, keyId: sha256(spki).slice(0, 16) };
}

/** The key ids pinned in src/update/keys.ts, read without a TypeScript build */
function pinnedKeys() {
  const source = fs.readFileSync(path.join(root, 'src/update/keys.ts'), 'utf8');
  const keys = [];
  for (const match of source.matchAll(/id:\s*'([0-9a-f]{16})',\s*spki:\s*'([A-Za-z0-9+/=]+)'/g)) {
    keys.push({ id: match[1], spki: match[2] });
  }
  return keys;
}

function envelope(document, signer) {
  const payload = Buffer.from(JSON.stringify(document));
  return JSON.stringify({ payload: payload.toString('base64'), sig: sign(null, payload, signer.key).toString('base64'), keyId: signer.keyId }) + '\n';
}

/** Open an envelope signed by `signer` (when given) or any pinned key */
function openEnvelope(raw, signer) {
  const parsed = JSON.parse(Buffer.from(raw).toString('utf8'));
  const candidates = [...(signer ? [{ id: signer.keyId, spki: signer.spki.toString('base64') }] : []), ...pinnedKeys()];
  const match = candidates.find((candidate) => candidate.id === parsed.keyId);
  if (!match) throw new Error(`signed by unknown key ${parsed.keyId}`);
  const publicKey = createPublicKey({ key: Buffer.from(match.spki, 'base64'), format: 'der', type: 'spki' });
  const payload = Buffer.from(parsed.payload, 'base64');
  if (!verify(null, payload, publicKey, Buffer.from(parsed.sig, 'base64'))) throw new Error('signature does not match');
  return JSON.parse(payload.toString('utf8'));
}

// =============================================================================
// Building a release from its git tag
// =============================================================================

function git(args, encoding = 'utf8') {
  return execFileSync('git', args, { cwd: root, encoding, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function refExists(ref) {
  return spawnSync('git', ['rev-parse', '-q', '--verify', `${ref}^{commit}`], { cwd: root }).status === 0;
}

/** This version's CHANGELOG section, read from the tag */
function changelogSection(ref, version) {
  const text = git(['show', `${ref}:CHANGELOG.md`]);
  const start = text.search(new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm'));
  if (start === -1) fail(`CHANGELOG.md at ${ref} has no "## [${version}]" section`);
  const rest = text.slice(start);
  const next = rest.slice(3).search(/^## \[/m);
  return (next === -1 ? rest : rest.slice(0, next + 3)).trim() + '\n';
}

function npmPack(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-pack-'));
  const out = execFileSync('npm', ['pack', `${PACKAGE}@${version}`, '--pack-destination', dir, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const file = JSON.parse(out)[0].filename;
  const body = fs.readFileSync(path.join(dir, file));
  fs.rmSync(dir, { recursive: true, force: true });
  return body;
}

/**
 * Every object of one release folder, and its manifest.
 *
 * The skill is SKILL.md plus everything under references/: what an agent
 * loads. skill/README.md is a note for people browsing the repo, not part of it.
 */
function buildRelease(version, ref, options) {
  const prefix = options.staging ? 'staging/' : '';
  const folder = `${prefix}releases/${version}`;
  const objects = [];
  const skillFiles = [];

  const listed = git(['ls-tree', '-r', '--name-only', ref, '--', 'skill/']).split('\n').filter(Boolean);
  for (const file of listed) {
    const relative = file.slice('skill/'.length);
    if (relative !== 'SKILL.md' && !relative.startsWith('references/')) continue;
    const body = git(['show', `${ref}:${file}`], 'buffer');
    skillFiles.push({ path: relative, sha256: sha256(body), bytes: body.length });
    objects.push({ key: `${folder}/skill/${relative}`, body, type: relative.endsWith('.md') ? 'text/markdown; charset=utf-8' : 'application/octet-stream' });
  }
  if (!skillFiles.some((file) => file.path === 'SKILL.md')) fail(`${ref} has no skill/SKILL.md`);

  const manifest = { schema: 1, version, skill: { name: 'seo-audit', files: skillFiles } };

  objects.push({ key: `${folder}/notes.md`, body: Buffer.from(changelogSection(ref, version)), type: 'text/markdown; charset=utf-8' });

  if (!options['no-source']) {
    const body = git(['archive', '--format=tar.gz', `--prefix=seomator-${version}/`, ref], 'buffer');
    manifest.source = { sha256: sha256(body) };
    objects.push({ key: `${folder}/seomator-${version}-source.tar.gz`, body, type: 'application/gzip' });
  }
  if (!options['no-npm-check']) {
    const body = npmPack(version);
    manifest.tarball = { sha256: sha256(body) };
    objects.push({ key: `${folder}/seomator-seo-audit-${version}.tgz`, body, type: 'application/gzip' });
  }
  for (const object of objects) object.sha256 = sha256(object.body);
  return { folder, manifest, objects };
}

// =============================================================================
// The downloads page
// =============================================================================

/** The design tokens as CSS, loaded the way scripts/gen-tokens.mjs loads them */
async function tokenCss() {
  const source = fs.readFileSync(path.join(root, 'src/design/tokens.ts'), 'utf8');
  const js = source
    .replace(/^export interface[\s\S]*?^}/gm, '')
    .replace(/: readonly \w+\[\]/g, '')
    .replace(/ as const/g, '')
    .replace(/^function declarations\(tokens: Record<string, string>, indent = '  '\): string \{/m, 'function declarations(tokens, indent = "  ") {')
    .replace(/export function toCss\(\): string \{/, 'export function toCss() {');
  const module = await import(`data:text/javascript,${encodeURIComponent(js)}`);
  return module.toCss();
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function command(text, label) {
  return `<div class="cmd"><pre><code>${escapeHtml(text)}</code></pre><button type="button" class="copy" aria-label="Copy: ${escapeHtml(label)}" data-copy="${escapeHtml(text)}">Copy</button></div>`;
}

/**
 * The page people land on when the repo is gone: what to run, by outcome.
 *
 * Regenerated by every promote from the signed manifest, so it never names a
 * file that is not there. Unavailable items are plain text, not dead links.
 */
async function renderIndex(base, manifest, { signed = true, desktop = null } = {}) {
  const version = manifest.version;
  const folder = `${base}/releases/${version}`;
  const logo = fs.readFileSync(path.join(root, 'electron/resources/brand/seomator-logo.svg'), 'utf8').replace(/<svg /, '<svg class="logo logo-light" role="img" aria-label="SEOmator" ');
  const logoDark = fs.readFileSync(path.join(root, 'electron/resources/brand/seomator-logo-white.svg'), 'utf8').replace(/<svg /, '<svg class="logo logo-dark" role="img" aria-label="SEOmator" ');
  const skillSnippet = [
    'd="$HOME/.claude/skills/seo-audit"',
    'if [ -e "$d" ]; then echo "$d already exists. Move it aside first."; else',
    '  mkdir -p "$d/references" &&',
    ...manifest.skill.files.map((file, i, all) => `  curl -fsSL -o "$d/${file.path}" ${folder}/skill/${file.path}${i < all.length - 1 ? ' &&' : ''}`),
    'fi',
  ].join('\n');
  const mcp = JSON.stringify({ mcpServers: { 'seomator-audit': { command: 'npx', args: ['-y', `${PACKAGE}@latest`, 'mcp'] } } }, null, 2);
  const hasSkillCommand = !/^([0-7]\.|8\.0\.)/.test(version);
  const download = (label, file, available) =>
    available ? `<li><a href="${folder}/${file}">${escapeHtml(label)}</a></li>` : `<li>${escapeHtml(label)}: not on this site yet</li>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SEOmator downloads</title>
<meta name="description" content="Install and update SEOmator, the SEO audit CLI, dashboard and agent skill.">
<style>
${await tokenCss()}
*{box-sizing:border-box}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:400 1rem/1.6 Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:1rem;margin-bottom:2rem}
.logo{height:28px;width:auto}
.logo-dark{display:none}
@media (prefers-color-scheme:dark){.logo-light{display:none}.logo-dark{display:block}}
nav a{color:var(--color-text-secondary);margin-left:1rem}
h1{font-size:2rem;font-weight:600;letter-spacing:-0.02em;margin:0 0 .25rem}
h2{font-size:1.25rem;font-weight:600;margin:2.5rem 0 .5rem}
p,li{color:var(--color-text-secondary)}
a{color:var(--color-text)}
a:focus-visible,button:focus-visible{outline:2px solid var(--color-ink);outline-offset:2px}
.cmd{display:flex;align-items:stretch;gap:.5rem;margin:.75rem 0;border:1px solid var(--color-border);border-radius:8px;background:var(--color-bg-elevated)}
.cmd pre{flex:1;margin:0;padding:.75rem 1rem;overflow-x:auto;font:400 .875rem/1.5 "Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
.copy{min-width:44px;min-height:44px;padding:0 1rem;border:0;border-left:1px solid var(--color-border);border-radius:0 8px 8px 0;background:transparent;color:var(--color-text-secondary);font:inherit;cursor:pointer}
.copy:hover{background:var(--color-bg-hover);color:var(--color-text)}
.hash{font:400 .8rem/1.4 ui-monospace,Menlo,monospace;word-break:break-all;color:var(--color-text-muted)}
.download{display:inline-flex;align-items:center;min-height:44px;padding:0 1.25rem;border-radius:8px;background:var(--color-accent);color:var(--color-on-accent);font-weight:600;text-decoration:none}
.download:hover{background:var(--color-accent-hover)}
footer{margin-top:3rem;border-top:1px solid var(--color-border);padding-top:1rem;font-size:.875rem}
</style>
</head>
<body>
<main>
<header>
<a href="https://seomator.com/">${logo}${logoDark}</a>
<nav><a href="https://seomator.com/">seomator.com</a><a href="https://www.npmjs.com/package/${PACKAGE}">npm</a></nav>
</header>
<h1>SEOmator ${escapeHtml(version)}</h1>
<p>The SEO audit CLI${desktop ? ', the Mac app' : ''}, its local dashboard and its agent skill. Released ${escapeHtml(manifest.released ?? '')}.</p>
${desktop ? `
<h2>Desktop app for Mac</h2>
<p>SEOmator ${escapeHtml(desktop.version)} for macOS ${escapeHtml(desktop.minimumSystemVersion ?? '12')} or later, on Apple Silicon and Intel. Signed and notarized by Apple. ${Math.round(desktop.bytes / 1048576)} MB.</p>
<p><a class="download" href="${base}/desktop/SEOmator-mac.dmg">Download for Mac</a></p>
<p>Open the disk image and drag SEOmator to Applications. To update, download it again. <a href="${base}/desktop/${escapeHtml(desktop.file)}">This exact version</a> stays at its own address.</p>
<p class="hash">sha256 ${escapeHtml(desktop.sha256)}</p>
` : ''}
<h2>Use the dashboard</h2>
<p>Runs on your machine and opens in your browser. Needs Node.js 20.18.1 or later.</p>
${command(`npx -y ${PACKAGE}@latest serve`, 'start the dashboard')}

<h2>Install the CLI</h2>
${command(`npm install -g ${PACKAGE}`, 'install the CLI')}
<p>Check it with <code>seomator --version</code>, which prints ${escapeHtml(version)}. Update later with <code>seomator self update</code>.</p>

<h2>Connect an agent</h2>
${hasSkillCommand
    ? `<p>Install the skill for Claude Code (it matches the CLI you have):</p>${command('seomator skill install', 'install the skill')}`
    : ''}
<p>${hasSkillCommand ? 'Or copy' : 'Copy'} the skill by hand (macOS and Linux; it stops if a skill is already there):</p>
${command(skillSnippet, 'install the skill by hand')}
<p>For an MCP client, add the server to its config:</p>
${command(mcp, 'MCP config')}

<h2>Source and downloads</h2>
<ul>
${manifest.skill.files.map((file) => `<li><a href="${folder}/skill/${escapeHtml(file.path)}">skill/${escapeHtml(file.path)}</a><br><span class="hash">sha256 ${file.sha256}</span></li>`).join('\n')}
${download(`Source archive ${version} (for building; no git history)`, `seomator-${version}-source.tar.gz`, Boolean(manifest.source))}
${download(`Copy of the npm package ${version} (.tgz)`, `seomator-seo-audit-${version}.tgz`, Boolean(manifest.tarball))}
<li><a href="${folder}/notes.md">Release notes</a></li>
</ul>
<footer><p>${signed ? 'Every release folder is signed; the CLI checks the signature before it installs anything.' : 'Check a download against the sha256 listed above.'} <a href="https://seomator.com/">seomator.com</a></p></footer>
</main>
<script>
document.addEventListener('click', function (event) {
  var button = event.target.closest('button[data-copy]');
  if (!button || !navigator.clipboard) return;
  navigator.clipboard.writeText(button.getAttribute('data-copy')).then(function () {
    button.textContent = 'Copied';
    setTimeout(function () { button.textContent = 'Copy'; }, 1500);
  });
});
</script>
</body>
</html>
`;
}

// =============================================================================
// Where objects go: a folder (dry run) or R2
// =============================================================================

function folderStore(out) {
  const file = (key) => path.join(out, ...key.split('/'));
  return {
    describe: `folder ${out}`,
    head(key) {
      try {
        return { sha256: sha256(fs.readFileSync(file(key))) };
      } catch {
        return null;
      }
    },
    get(key) {
      try {
        return fs.readFileSync(file(key));
      } catch {
        return null;
      }
    },
    put(object) {
      fs.mkdirSync(path.dirname(file(object.key)), { recursive: true });
      fs.writeFileSync(file(object.key), object.body);
    },
    copy(from, to) {
      // Headers are R2's business; a folder only needs the bytes
      fs.mkdirSync(path.dirname(file(to)), { recursive: true });
      fs.copyFileSync(file(from), file(to));
    },
    lock() {
      return () => {};
    },
  };
}

function r2Store(env) {
  const missing = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter((name) => !env[name]);
  if (missing.length) fail(`Missing ${missing.join(', ')}. Put them in ~/.config/seomator-release.env (chmod 600) or pass --secrets.`);
  const bucket = env.R2_BUCKET || DEFAULT_BUCKET;
  const endpoint = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const childEnv = { ...process.env, AWS_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION: 'auto' };
  const aws = (args, input) => spawnSync('aws', [...args, '--endpoint-url', endpoint], { env: childEnv, input, maxBuffer: 512 * 1024 * 1024 });

  return {
    describe: `R2 bucket ${bucket}`,
    head(key) {
      const result = aws(['s3api', 'head-object', '--bucket', bucket, '--key', key, '--output', 'json']);
      if (result.status !== 0) {
        if (/Not Found|404/.test(result.stderr.toString())) return null;
        fail(`Could not check ${key}: ${result.stderr.toString().trim()}`);
      }
      return { sha256: JSON.parse(result.stdout.toString()).Metadata?.sha256 ?? null };
    },
    get(key) {
      const result = aws(['s3', 'cp', `s3://${bucket}/${key}`, '-']);
      return result.status === 0 ? result.stdout : null;
    },
    put(object) {
      const temp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-up-')), 'body');
      fs.writeFileSync(temp, object.body);
      const result = aws(['s3', 'cp', temp, `s3://${bucket}/${object.key}`, '--cache-control', object.cache, '--content-type', object.type, '--metadata', `sha256=${object.sha256}`, '--only-show-errors']);
      fs.rmSync(path.dirname(temp), { recursive: true, force: true });
      if (result.status !== 0) fail(`Upload of ${object.key} failed: ${result.stderr.toString().trim()}`);
    },
    copy(from, to, cache, type, disposition) {
      const result = aws(['s3', 'cp', `s3://${bucket}/${from}`, `s3://${bucket}/${to}`, '--cache-control', cache, '--metadata-directive', 'REPLACE', '--content-type', type, ...(disposition ? ['--content-disposition', disposition] : []), '--only-show-errors']);
      if (result.status !== 0) fail(`Copy of ${from} to ${to} failed: ${result.stderr.toString().trim()}`);
    },
    /** A conditional write: of two promotes at once, one gets the lock */
    lock(key) {
      const result = aws(['s3api', 'put-object', '--bucket', bucket, '--key', key, '--body', '/dev/null', '--if-none-match', '*']);
      if (result.status !== 0) {
        fail(`Another promote holds ${key}. If none is running, delete it: aws s3 rm s3://${bucket}/${key} --endpoint-url ${endpoint}`);
      }
      return () => aws(['s3', 'rm', `s3://${bucket}/${key}`, '--only-show-errors']);
    },
  };
}

async function purge(env, urls) {
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ZONE_ID) {
    say('No CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID: skipping the cache purge.');
    return;
  }
  const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CLOUDFLARE_ZONE_ID}/purge_cache`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ files: urls }),
  });
  say(response.ok ? `Purged ${urls.length} ${urls.length === 1 ? 'URL' : 'URLs'} from the Cloudflare cache.` : `warning: the cache purge answered HTTP ${response.status}`);
}

// =============================================================================
// Commands
// =============================================================================

function resolveVersion(args) {
  const version = args.version ?? args._[1] ?? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (!VERSION_RE.test(version)) fail(`Not a version: ${version}`);
  return version;
}

function signerFor(args, env) {
  const signer = loadSigningKey(args.key ?? env.SEOMATOR_RELEASE_KEY);
  const pinned = pinnedKeys().map((key) => key.id);
  if (!pinned.includes(signer.keyId)) {
    const message = `The signing key ${signer.keyId} is not pinned in src/update/keys.ts (pinned: ${pinned.join(', ') || 'none'}). No released CLI would trust it.`;
    if (!args['dry-run'] || !args['allow-unpinned']) fail(message);
    say(`note: ${message}`);
  }
  return signer;
}

function storeFor(args, env) {
  if (args['dry-run']) {
    if (!args.out) fail('--dry-run needs --out <dir>');
    return folderStore(path.resolve(args.out));
  }
  return r2Store(env);
}

/** Upload one object unless it is already there with the same bytes */
function putOnce(store, object) {
  const existing = store.head(object.key);
  if (existing?.sha256 === object.sha256) {
    say(`  same   ${object.key}`);
    return;
  }
  if (existing) fail(`${object.key} already exists with different content. Release folders are immutable; publish a new version instead.`);
  store.put(object);
  say(`  put    ${object.key} (${object.body.length} bytes)`);
}

async function prepare(args) {
  const env = secrets(args);
  const version = resolveVersion(args);
  const ref = args.ref ?? `v${version}`;
  if (!refExists(ref)) fail(`${ref} is not a tag or commit here. Tag the release first (git tag v${version}).`);
  if (!args['no-npm-check']) {
    const published = spawnSync('npm', ['view', `${PACKAGE}@${version}`, 'version'], { encoding: 'utf8' }).stdout.trim();
    if (published !== version) fail(`npm does not serve ${PACKAGE}@${version} yet. Publish first, or pass --no-npm-check for a backfill.`);
  }
  const signer = signerFor(args, env);
  const store = storeFor(args, env);
  const { folder, manifest, objects } = buildRelease(version, ref, args);
  say(`Preparing ${folder}/ from ${ref} into ${store.describe}`);

  if (store.head(`${folder}/.complete`)) {
    say(`${folder}/ is already complete. Nothing to do.`);
    return;
  }

  // A run that stopped after writing release.json resumes against it: git
  // archive output differs across git versions, so its hashes are the record.
  let releaseBody = store.get(`${folder}/release.json`);
  let record = manifest;
  if (releaseBody) {
    record = openEnvelope(releaseBody, signer);
    say('  resuming against the existing release.json');
    const recorded = new Map([
      ...record.skill.files.map((file) => [`${folder}/skill/${file.path}`, file.sha256]),
      ...(record.source ? [[`${folder}/seomator-${version}-source.tar.gz`, record.source.sha256]] : []),
      ...(record.tarball ? [[`${folder}/seomator-seo-audit-${version}.tgz`, record.tarball.sha256]] : []),
    ]);
    for (const object of objects) {
      const expected = recorded.get(object.key);
      if (expected && expected !== object.sha256 && !store.head(object.key)) {
        fail(`${object.key} is missing and this machine builds different bytes than release.json records. Rebuild with the git version the release was made with, or publish a new version.`);
      }
    }
  } else {
    releaseBody = Buffer.from(envelope(manifest, signer));
  }

  for (const object of objects) putOnce(store, { ...object, cache: CACHE.immutable });
  putOnce(store, { key: `${folder}/release.json`, body: releaseBody, sha256: sha256(releaseBody), type: 'application/json', cache: CACHE.immutable });
  const complete = Buffer.from(`${new Date().toISOString()}\n`);
  store.put({ key: `${folder}/.complete`, body: complete, sha256: sha256(complete), type: 'text/plain', cache: CACHE.immutable });
  say(`  put    ${folder}/.complete`);

  if (!args['dry-run']) await verifyPublic(args.base ?? DEFAULT_BASE, args.staging, version, signer);
  say(`Done. Announce it with: npm run release:assets -- promote ${version}${args.staging ? ' --staging' : ''}`);
}

/** Read the public URLs back, as a client would, before anything is announced */
async function verifyPublic(base, staging, version, signer) {
  const prefix = `${base}${staging ? '/staging' : ''}/releases/${version}`;
  try {
    const response = await fetch(`${prefix}/release.json`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`release.json answered HTTP ${response.status}`);
    const record = openEnvelope(Buffer.from(await response.arrayBuffer()), signer);
    for (const file of record.skill.files) {
      const body = Buffer.from(await (await fetch(`${prefix}/skill/${file.path}`, { cache: 'no-store' })).arrayBuffer());
      if (sha256(body) !== file.sha256) throw new Error(`${file.path} does not match its hash`);
    }
    say(`Verified ${prefix}/ from the public URL.`);
  } catch (error) {
    fail(`The public copy of releases/${version} did not verify: ${error.message}. Nothing was announced; fix it and run prepare again.`);
  }
}

async function promote(args) {
  const env = secrets(args);
  const version = args._[1] ?? args.version;
  if (!version || !VERSION_RE.test(version)) fail('Usage: promote <version> [--withdraw <version>]...');
  for (const withdrawn of args.withdraw) if (!VERSION_RE.test(withdrawn)) fail(`Not a version: ${withdrawn}`);
  if (args.withdraw.includes(version)) fail(`Cannot promote ${version} and withdraw it in one step`);
  const signer = signerFor(args, env);
  const store = storeFor(args, env);
  const prefix = args.staging ? 'staging/' : '';
  const folder = `${prefix}releases/${version}`;
  const base = args.base ?? DEFAULT_BASE;

  if (!store.head(`${folder}/.complete`)) fail(`${folder}/ is not complete. Run prepare first.`);
  const record = openEnvelope(store.get(`${folder}/release.json`), signer);

  const unlock = store.lock(`${prefix}promote.lock`);
  try {
    const previousBody = store.get(`${prefix}latest.json`);
    const previous = previousBody ? openEnvelope(previousBody, signer) : null;
    const withdrawn = [...new Set([...(previous?.withdrawn ?? []), ...args.withdraw])].sort();
    if (withdrawn.includes(version)) fail(`${version} is on the withdrawn list; promote another version`);

    const today = new Date();
    const expires = new Date(today.getTime() + EXPIRY_DAYS * 86400_000);
    const pointer = {
      schema: 1,
      channel: args.staging ? 'staging' : 'production',
      serial: (previous?.serial ?? 0) + 1,
      version,
      released: today.toISOString().slice(0, 10),
      expires: expires.toISOString().slice(0, 10),
      withdrawn,
    };
    const body = Buffer.from(envelope(pointer, signer));
    store.put({ key: `${prefix}latest.json`, body, sha256: sha256(body), type: 'application/json', cache: CACHE.pointer });
    say(`  put    ${prefix}latest.json (serial ${pointer.serial} → ${version}${withdrawn.length ? `, withdrawn: ${withdrawn.join(', ')}` : ''})`);

    if (record.source) {
      store.copy(`${folder}/seomator-${version}-source.tar.gz`, `${prefix}source/seomator-latest-source.tar.gz`, CACHE.alias, 'application/gzip');
      say(`  copy   ${prefix}source/seomator-latest-source.tar.gz`);
    }
    const page = Buffer.from(await renderIndex(`${base}${args.staging ? '/staging' : ''}`, { ...record, released: pointer.released }, { desktop: readDesktopInfo(store, prefix) }));
    store.put({ key: `${prefix}index.html`, body: page, sha256: sha256(page), type: 'text/html; charset=utf-8', cache: CACHE.alias });
    say(`  put    ${prefix}index.html`);
  } finally {
    unlock();
  }

  if (!args['dry-run']) {
    const site = `${base}${args.staging ? '/staging' : ''}`;
    await purge(env, [`${site}/latest.json`, `${site}/index.html`, `${site}/`, `${site}/source/seomator-latest-source.tar.gz`]);
  }
  say(`Promoted ${version}. Check: SEOMATOR_UPDATE_BASE=${base}${args.staging ? '/staging' : ''} seomator self update --check`);
}

/** What `desktop` last published, so a later promote keeps the Mac section */
function readDesktopInfo(store, prefix) {
  const body = store.get(`${prefix}desktop/mac.json`);
  if (!body) return null;
  try {
    return JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Mount the disk image read-only and ask Gatekeeper about the app inside.
 *
 * Returns the app's minimum macOS version. Refuses an app that is not
 * notarized or not the version being published, so an unsigned or stale
 * build can never become the download everyone gets.
 */
function checkDiskImage(dmg, version) {
  if (process.platform !== 'darwin') fail('Checking a disk image needs macOS (hdiutil, spctl).');
  const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-dmg-'));
  const attach = spawnSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg], { encoding: 'utf8' });
  if (attach.status !== 0) {
    fs.rmSync(mount, { recursive: true, force: true });
    fail(`${dmg} is not a disk image macOS can open: ${attach.stderr.trim()}`);
  }
  let problem = null;
  let minimumSystemVersion = null;
  try {
    const app = path.join(mount, 'SEOmator.app');
    const plist = path.join(app, 'Contents', 'Info.plist');
    const read = (key) => spawnSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' }).stdout.trim();
    const appVersion = read('CFBundleShortVersionString');
    minimumSystemVersion = read('LSMinimumSystemVersion') || null;
    const assess = spawnSync('spctl', ['--assess', '--type', 'execute', '-vv', app], { encoding: 'utf8' });
    const verdict = `${assess.stdout}${assess.stderr}`.trim();
    if (appVersion !== version) problem = `The app in ${path.basename(dmg)} is version ${appVersion || 'unknown'}, not ${version}.`;
    else if (assess.status !== 0 || !/source=Notarized Developer ID/.test(verdict)) {
      problem = `Gatekeeper does not accept the app in ${path.basename(dmg)} as notarized:\n${verdict}\nBuild it with the notarization credentials (docs/ELECTRON-APP.md).`;
    }
  } finally {
    spawnSync('hdiutil', ['detach', mount, '-quiet']);
    fs.rmSync(mount, { recursive: true, force: true });
  }
  if (problem) fail(problem);
  return minimumSystemVersion;
}

/** Publish the notarized Mac app and add it to the downloads page */
async function desktop(args) {
  const env = secrets(args);
  if (!args.dmg || !fs.existsSync(args.dmg)) fail('Usage: desktop --dmg <path to SEOmator-<v>-mac.dmg> [--version <v>]');
  const version = resolveVersion(args);
  let minimumSystemVersion = null;
  if (args['dry-run'] && args['allow-unnotarized']) say('note: the disk image was not checked (--allow-unnotarized)');
  else minimumSystemVersion = checkDiskImage(path.resolve(args.dmg), version);

  const store = storeFor(args, env);
  const prefix = args.staging ? 'staging/' : '';
  const site = `${args.base ?? DEFAULT_BASE}${args.staging ? '/staging' : ''}`;
  const pointerBody = store.get(`${prefix}latest.json`);
  if (!pointerBody) fail('No latest.json yet: promote a release first, then publish the desktop app.');
  // Trust what the pinned keys signed; a key passed explicitly too, as promote does
  const signer = args.key || env.SEOMATOR_RELEASE_KEY ? signerFor(args, env) : null;
  const pointer = openEnvelope(pointerBody, signer);
  const record = openEnvelope(store.get(`${prefix}releases/${pointer.version}/release.json`), signer);

  const body = fs.readFileSync(args.dmg);
  const file = `SEOmator-${version}-mac.dmg`;
  const info = { schema: 1, version, file, bytes: body.length, sha256: sha256(body), minimumSystemVersion };
  say(`Publishing ${file} (${Math.round(body.length / 1048576)} MB) into ${store.describe}`);
  putOnce(store, { key: `${prefix}desktop/${file}`, body, sha256: info.sha256, type: DMG_TYPE, cache: CACHE.immutable });
  store.copy(`${prefix}desktop/${file}`, `${prefix}desktop/SEOmator-mac.dmg`, CACHE.alias, DMG_TYPE, `attachment; filename="${file}"`);
  say(`  copy   ${prefix}desktop/SEOmator-mac.dmg`);
  const infoBody = Buffer.from(JSON.stringify(info, null, 2) + '\n');
  store.put({ key: `${prefix}desktop/mac.json`, body: infoBody, sha256: sha256(infoBody), type: 'application/json', cache: CACHE.pointer });
  say(`  put    ${prefix}desktop/mac.json`);
  const page = Buffer.from(await renderIndex(site, { ...record, released: pointer.released }, { desktop: info }));
  store.put({ key: `${prefix}index.html`, body: page, sha256: sha256(page), type: 'text/html; charset=utf-8', cache: CACHE.alias });
  say(`  put    ${prefix}index.html`);
  if (!args['dry-run']) await purge(env, [`${site}/desktop/SEOmator-mac.dmg`, `${site}/desktop/mac.json`, `${site}/index.html`, `${site}/`]);
  say(`Done. Everyone's download link: ${site}/desktop/SEOmator-mac.dmg`);
}

/** Phase 0 and backfills: the downloads page for one version, from its tag */
async function index(args) {
  const version = resolveVersion(args);
  const ref = args.ref ?? `v${version}`;
  if (!refExists(ref)) fail(`${ref} is not a tag or commit here`);
  if (!args.out) fail('index needs --out <dir>');
  const { manifest, objects } = buildRelease(version, ref, { ...args, 'no-source': true, 'no-npm-check': true });
  const store = folderStore(path.resolve(args.out));
  // The skill files and the notes: everything the page links to
  for (const object of objects.filter((o) => o.key.includes('/skill/') || o.key.endsWith('/notes.md'))) store.put(object);
  const page = await renderIndex(args.base ?? DEFAULT_BASE, { ...manifest, released: new Date().toISOString().slice(0, 10) }, { signed: false });
  store.put({ key: 'index.html', body: Buffer.from(page) });
  say(`Wrote index.html, releases/${version}/skill/ and notes.md to ${path.resolve(args.out)}`);
}

function preflight(args) {
  const env = secrets(args);
  const problems = [];
  const version = resolveVersion(args);
  if (!refExists(`v${version}`)) problems.push(`tag v${version} does not exist`);
  if (spawnSync('aws', ['--version']).status !== 0) problems.push('aws is not on PATH (brew install awscli)');
  for (const name of ['SEOMATOR_RELEASE_KEY', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']) {
    if (!env[name]) problems.push(`${name} is not set`);
  }
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ZONE_ID) problems.push('CLOUDFLARE_API_TOKEN / CLOUDFLARE_ZONE_ID not set: promote cannot purge the cache (optional)');
  if (env.SEOMATOR_RELEASE_KEY) {
    try {
      const signer = loadSigningKey(env.SEOMATOR_RELEASE_KEY);
      if (!pinnedKeys().some((key) => key.id === signer.keyId)) problems.push(`signing key ${signer.keyId} is not pinned in src/update/keys.ts`);
    } catch (error) {
      problems.push(error.message);
    }
  }
  if (problems.length === 0) {
    say(`Ready to release ${version}.`);
    return;
  }
  for (const problem of problems) say(`  - ${problem}`);
  process.exit(problems.every((p) => p.includes('(optional)')) ? 0 : 1);
}

const args = parseArgs(process.argv.slice(2));
const commands = { prepare, promote, index, preflight, desktop };
const run = commands[args._[0]];
if (!run) fail('Usage: release-assets prepare|promote|index|preflight|desktop [options]. See the comment at the top of scripts/release-assets.mjs.');
await run(args);
