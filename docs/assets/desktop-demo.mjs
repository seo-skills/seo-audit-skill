// The README's desktop app demo: drives the built Electron app with Playwright,
// pictures each step, and joins the pictures into docs/assets/desktop-app.gif.
// Playwright's own video recording hangs the window on Electron 42.
//
// From the repository root, with ffmpeg on PATH:
//
//   npm run rebuild:electron && npm run electron:build
//   export SEOMATOR_HOME=$(mktemp -d)
//   seomator audit https://quotes.toscrape.com            # needs `npm run rebuild:cli`
//   seomator audit https://books.toscrape.com --crawl -m 30 #   first, then electron again
//   node docs/assets/desktop-demo.mjs
//
// The tour opens the books.toscrape.com crawl, so that audit must be stored.
// A window opens on screen while it records: Electron has no headless mode.
// Run `npm run rebuild:cli` afterwards to use the CLI and tests again.
import { _electron as electron, chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

if (!process.env.SEOMATOR_HOME) throw new Error('Set SEOMATOR_HOME to a home with the demo audits');
const ROOT = process.cwd();
const WORK = mkdtempSync(join(tmpdir(), 'seomator-demo-'));
const SIZE = { width: 1280, height: 800 };

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
// A profile of its own: not the window size and theme of the app you use
const app = await electron.launch({ args: [ROOT, `--user-data-dir=${join(WORK, 'profile')}`], cwd: ROOT, env });
const page = await app.firstWindow();

// Each step is one picture and how long the GIF rests on it, in milliseconds
const steps = [];
async function show(ms) {
  const file = join(WORK, `${String(steps.length).padStart(3, '0')}.png`);
  await page.waitForTimeout(400);
  await page.screenshot({ path: file });
  steps.push({ file, ms });
}
const jump = (dy) => page.evaluate((y) => window.scrollBy({ top: y, behavior: 'instant' }), dy);
const toTop = () => page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));

await app.evaluate(({ BrowserWindow }, size) => {
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.closeDevTools();
  win.setContentSize(size.width, size.height);
  win.center();
}, SIZE);
await page.waitForSelector('table tbody tr', { timeout: 30000 });
await show(2600);

// A crawl's report: the score, then the fix queue
await page.locator('table tbody tr', { hasText: 'books.toscrape.com' }).first().click();
await page.getByText('Fix queue').first().waitFor({ timeout: 30000 });
await show(3400);
await jump(380);
await show(2000);

// The points strip, then one column of it filtering the queue
await page.getByText('Where the points went').first().scrollIntoViewIfNeeded();
await jump(-120);
await show(1900);
await page.locator('[aria-label^="Security:"]').first().click();
await page.getByText('Fix queue').first().scrollIntoViewIfNeeded();
await show(2600);

// The audit's other views: every page, the folders the issues are in, similar pages
for (const [view, ms] of [['Pages', 2600], ['By folder', 2400], ['Duplicates', 2400]]) {
  await toTop();
  await page.getByRole('link', { name: view, exact: true }).first().click();
  await page.waitForTimeout(600);
  await show(ms);
}

// A new audit from the run form, handed over to its report when it ends
await toTop();
await page.getByText('New audit', { exact: true }).first().click();
const url = page.locator('input[type="url"], input[type="text"]').first();
await url.waitFor({ timeout: 15000 });
await show(900);
for (const part of ['ex', 'ampl', 'e.co', 'm']) {
  await url.pressSequentially(part);
  await show(part === 'm' ? 900 : 160);
}
await page.getByRole('button', { name: /Run audit/i }).first().click();
await page.waitForURL(/audits\//, { timeout: 180000 });
await show(3800);

await app.close();
// ffmpeg's concat list repeats the last picture, or its duration is ignored
const list = join(WORK, 'steps.txt');
writeFileSync(list, [...steps.map(({ file, ms }) => `file '${file}'\nduration ${ms / 1000}`), `file '${steps.at(-1).file}'`].join('\n'));

// macOS draws the traffic lights over the app's inset title bar, outside the
// page the pictures show, so they are put back as an overlay
const browser = await chromium.launch({ channel: 'chrome' });
const tab = await browser.newPage({ viewport: SIZE });
const dot = (left, fill, edge) =>
  `<div style="position:absolute;left:${left}px;top:19px;width:12px;height:12px;border-radius:50%;background:${fill};box-shadow:inset 0 0 0 .5px ${edge}"></div>`;
await tab.setContent(`<body style="margin:0;background:transparent">${dot(14, '#FF5F57', '#E0443E')}${dot(34, '#FEBC2E', '#DEA123')}${dot(54, '#28C840', '#1AAB29')}</body>`);
const lights = join(WORK, 'lights.png');
await tab.screenshot({ path: lights, omitBackground: true });
await browser.close();

// 10 fps at 960px, a 1px border so the white app does not melt into a white
// README, and a palette from whole frames so the small traffic lights keep
// their colours
execFileSync('ffmpeg', [
  '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', lights,
  '-filter_complex',
  '[0]scale=1280:800:flags=lanczos[s];[s][1]overlay=0:0,fps=10,scale=960:-1:flags=lanczos,pad=iw+2:ih+2:1:1:color=0xd0d7de,split[a][b];' +
    '[a]palettegen=max_colors=160:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
  '-loop', '0', '-y', join(ROOT, 'docs/assets/desktop-app.gif'),
]);
console.log('wrote docs/assets/desktop-app.gif');
