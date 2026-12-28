/**
 * The link list and `links-broken-internal` say the same of a mail address
 * Cloudflare hid: no broken link while the page's script restores it, a broken
 * one on a page without that script.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';

const MAIL = '/cdn-cgi/l/email-protection';
const SCRIPT = '<script src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"></script>';
const PAGES: Record<string, string> = {
  '/with/': `<a href="${MAIL}#f1">Mail</a>${SCRIPT}<a href="/with/a">A</a>`,
  '/with/a': `<a href="${MAIL}#f2">Mail</a>${SCRIPT}`,
  '/without/': `<a href="${MAIL}#f1">Mail</a>${SCRIPT}<a href="/without/a">A</a>`,
  '/without/a': `<a href="${MAIL}#f2">Mail</a>`,
};

let server: http.Server;
let at: string;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const body = PAGES[req.url ?? ''];
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="en"><head><title>${req.url}</title></head><body>${body ?? ''}</body></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server?.close());

async function crawl(path: string) {
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, includePassed: true, keepLinks: true, categories: ['links'] });
  const result = await auditor.auditWithCrawl(at + path, 5, 1);
  const rows = result.categoryResults.flatMap((category) => category.results).filter(({ ruleId }) => ruleId === 'links-broken-internal');
  return { rows, target: auditor.getPageLinks()?.targets.find(({ url }) => url === at + MAIL) };
}

describe('a mail address Cloudflare hid', () => {
  it('is no broken link in the list or the rule', async () => {
    const { rows, target } = await crawl('/with/');
    expect(rows.map(({ status }) => status)).toEqual(['pass', 'pass']);
    expect(target).toMatchObject({ internal: true, check: 'not-checked', status: null, reason: 'a mail address Cloudflare hides, restored by a script on the page' });
  }, 30_000);

  it('is a broken link in both where a page lacks the script that restores it', async () => {
    const { rows, target } = await crawl('/without/');
    expect(rows.map(({ status }) => status).sort()).toEqual(['fail', 'pass']);
    expect(target).toMatchObject({ check: 'broken', status: 404 });
  }, 30_000);
});
