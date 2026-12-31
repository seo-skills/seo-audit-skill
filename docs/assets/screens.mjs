// The README's pictures of the dashboard, of audits of an invented shop
// (demo-site.mjs), so no real site is in them and nothing leaves the computer.
//
//   npm run build
//   node docs/assets/screens.mjs --check    # open every screen, take no picture
//   node docs/assets/screens.mjs            # write docs/assets/screen-<name>.png
//
// Needs openssl, and Chrome or Playwright's Chromium. It has a SEOMATOR_HOME of
// its own; your audits are not read. A screen that lacks what it is there to
// show stops the run: change its line below when the interface changes.
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { startDemoSite } from './demo-site.mjs';

const HOST = 'shop.test';
const check = process.argv.includes('--check');
const assets = dirname(fileURLToPath(import.meta.url));
const cli = join(assets, '..', '..', 'dist', 'cli.js');
const home = mkdtempSync(join(tmpdir(), 'seomator-screens-'));

const site = await startDemoSite(HOST);
const options = { cwd: home, env: { ...process.env, ...site.env, SEOMATOR_HOME: home }, maxBuffer: 1 << 26 };
const seomator = (...args) => promisify(execFile)(process.execPath, [cli, ...args], options);
let server;
let browser;
try {
  // Two versions of the shop, audited twice each: a history, and a change to compare
  for (const version of [1, 1, 2, 2]) {
    site.setVersion(version);
    await seomator('audit', `https://${HOST}`, '--crawl', '-m', '50', '--fail-under', '0');
  }

  server = spawn(process.execPath, [cli, 'serve', '--no-open', '--port', '0'], { ...options, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ready, failed) => {
    server.stdout.on('data', (text) => String(text).includes('Ctrl-C') && ready());
    server.on('exit', () => failed(new Error('seomator serve stopped')));
  });
  const { port, token } = JSON.parse(readFileSync(join(home, 'serve.json'), 'utf8'));
  const base = `http://127.0.0.1:${port}`;
  // Newest first. The third crawl is the first of the new version
  const audits = await (await fetch(`${base}/api/audits`, { headers: { 'X-SEOmator-Token': token } })).json();
  const [, changed, before] = audits.map(({ auditId }) => auditId);

  browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: 'light' });
  // Name, address, what must be on it, and what to click before the picture
  const screens = [
    ['history', '/', HOST],
    ['report', `/audits/${changed}`, 'Where the points went'],
    ['overview', `/audits/${changed}/overview`, 'At a glance'],
    ['links', `/audits/${changed}/links?check=broken`, '/spring-sale'],
    ['files', `/audits/${changed}/files`, '/img/team.png'],
    ['page', `/audits/${changed}/pages`, '/shop/speckled-mug', '/shop/speckled-mug'],
    ['compare', `/compare/${changed}/${before}`, 'Issues that moved'],
  ];
  for (const [name, path, text, click] of screens) {
    await page.goto(base + path);
    await page.getByText(text).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
    if (click) {
      await page.getByText(click).filter({ visible: true }).first().click();
      await page.getByRole('dialog').or(page.getByRole('complementary')).first().waitFor({ timeout: 20_000 });
    }
    await page.waitForTimeout(600); // the panel slides in
    if (!check) await page.screenshot({ path: join(assets, `screen-${name}.png`) });
    console.log(`${check ? 'opened' : 'wrote'} ${name}`);
  }
} finally {
  await browser?.close();
  server?.removeAllListeners('exit').kill();
  site.close();
}
