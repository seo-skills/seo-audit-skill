/** A URL that leads to a sign-in form: what is wrong with the form is found, alone and in a crawl, and nothing asks it for a title */
import { afterAll, beforeAll, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { allResults } from '../testing/test-results.js';
import { Auditor } from './auditor.js';

const TEXT = `<p>${'Words of a page that anybody can read today. '.repeat(40)}</p>`;
const FORM = '<form method="get" action="/s"><input type="email" name="email"><input type="password" name="password"><button>Go</button></form>';
let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const send = (body: string, status = 200) => void res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }).end(body);
    if (req.url === '/') return void res.writeHead(302, { location: '/login' }).end();
    if (req.url === '/login') return send(`<!doctype html><html><head></head><body>${FORM}${TEXT}<a href="/help">Help</a></body></html>`);
    if (req.url === '/help') return send(`<!doctype html><html lang="en"><head><title>Help page of the shop</title></head><body><h1>Help</h1>${TEXT}<a href="/">Home</a></body></html>`);
    send('<!doctype html><title>Not found</title>', 404);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => void server.close());

const auditor = () => new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, includePassed: true });

it.each([
  ['alone', () => auditor().audit(base)],
  ['in a crawl', () => auditor().auditWithCrawl(base, 10, 2)],
])('%s', async (_how, audit) => {
  const result = await audit();
  const of = (ruleId: string) => allResults(result).filter((one) => one.ruleId === ruleId && one.details?.['pageUrl'] !== `${base}help`).map(({ status }) => status);
  expect(of('technical-form-get-method')).toEqual(['warn']);
  expect(of('a11y-form-labels')).toEqual(['fail']);
  expect(of('core-title-present')).toEqual(['not-measured']);
  // The ceiling for a page without a title reads the same decision
  expect(result.scoreCap?.caps ?? []).toEqual([]);
  expect(result.overallScore).toBeGreaterThan(69);
});
