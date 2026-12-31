/**
 * For tests: the whole app in a document, over the dashboard's real routes and
 * a real database. The test file asks for the document itself, on its first
 * line: `// @vitest-environment jsdom`.
 *
 * jsdom lays nothing out, so what depends on sizes is given some here: a
 * window of 1280 by 800, a document of `page.height`, and boxes 600px high.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, vi } from 'vitest';
import { createReadRoutes, type ApiDependencies } from '../src/dashboard/api.js';
import { createHtmlRoutes } from '../src/dashboard/html-api.js';
import { createLinkRoutes } from '../src/dashboard/links-api.js';
import { createPageRoutes } from '../src/dashboard/pages-api.js';
import { createServer, type Route } from '../src/dashboard/server.js';
import { createSiteReportRoutes } from '../src/dashboard/site-reports-api.js';
import { createSiteViewRoutes } from '../src/dashboard/site-views-api.js';
import type { AuditsDatabase } from '../src/storage/audits-db/index.js';
import { App } from './App.js';

/** What the layout would say; a test may change it */
export const page = { height: 5000, narrow: false };
/** Addresses whose reads fail, for as long as a test wants them to */
export const failing: { path: RegExp | null } = { path: null };

let root: Root | null = null;

/** What the next run would read, where a test is not about that */
const noProject = () => ({ file: null, settings: [], warnings: [], problem: null });

export function useApp(database: () => AuditsDatabase, projectSettings: ApiDependencies['projectSettings'] = noProject): void {
  let server: Server;
  beforeAll(async () => {
    const routes: Route[] = [];
    const db = database;
    routes.push(
      ...createReadRoutes({ db, capabilities: {} as never, startedAt: 0, invocation: 'npx', projectSettings, routes: () => routes }),
      ...createHtmlRoutes({ db }), ...createPageRoutes({ db }), ...createLinkRoutes({ db }), ...createSiteViewRoutes({ db }), ...createSiteReportRoutes({ db })
    );
    ({ server } = createServer({ routes, token: 'token' }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) =>
      failing.path?.test(path)
        ? Promise.resolve(new Response(JSON.stringify({ error: { code: 'internal', message: 'database is locked' } }), { status: 500 }))
        : real(base + path, { method: init.method, body: init.body, headers: { ...(init.headers as Record<string, string>), 'X-SEOmator-Token': 'token', connection: 'close' } })
    );

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // Newer versions of Node have a localStorage of their own, which is empty-handed without a file and hides the document's
    vi.stubGlobal('localStorage', (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal('CSS', { escape: (text: string) => text.replace(/[^\w-]/g, (char) => `\\${char}`) });
    window.matchMedia = ((query: string) => ({ matches: query.includes('max-width') && page.narrow, addEventListener() {}, removeEventListener() {} })) as never;
    window.innerWidth = 1280;
    window.innerHeight = 800;
    window.scrollTo = ((to: ScrollToOptions) => {
      const top = Math.min(to.top ?? 0, Math.max(0, page.height - window.innerHeight));
      if (top === window.scrollY) return;
      Object.defineProperty(window, 'scrollY', { value: top, configurable: true });
      window.dispatchEvent(new Event('scroll'));
    }) as never;
    // On the window itself Chrome calls the listeners of `popstate` in the order they were added, capture or not, and lets
    // what was promised happen between two of them: React has the next screen in place before a listener that was added
    // after the router's. jsdom calls the capturing ones first and all of them at once, which hid that a place was
    // measured on the wrong screen.
    const heard: EventListener[] = [];
    const listen = window.addEventListener.bind(window);
    const unlisten = window.removeEventListener.bind(window);
    window.addEventListener = ((kind: string, listener: EventListener, options?: AddEventListenerOptions | boolean) => {
      if (kind !== 'popstate') listen(kind, listener, options);
      else if (!heard.includes(listener)) heard.push(listener);
    }) as never;
    window.removeEventListener = ((kind: string, listener: EventListener, options?: EventListenerOptions | boolean) => {
      if (kind !== 'popstate') unlisten(kind, listener, options);
      else if (heard.includes(listener)) heard.splice(heard.indexOf(listener), 1);
    }) as never;
    listen('popstate', async (event) => {
      for (const listener of [...heard]) {
        if (!heard.includes(listener)) continue;
        // React looks at it to tell that this cannot wait
        Object.defineProperty(window, 'event', { value: event, configurable: true });
        listener(event);
        for (let i = 0; i < 10; i++) await Promise.resolve();
      }
      Object.defineProperty(window, 'event', { value: undefined, configurable: true });
    });
    Element.prototype.scrollIntoView = () => {};
    Element.prototype.scrollTo = () => {};
    Object.defineProperty(Element.prototype, 'scrollHeight', { get: () => page.height, configurable: true });
    Object.defineProperty(Element.prototype, 'clientHeight', { get: () => 600, configurable: true });
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  afterAll(async () => {
    close();
    vi.unstubAllGlobals();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });
}

export function close(): void {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
}

/** Opens the app anew at an address, as a reload does */
export async function open(address: string, /** What the screen before hands over */ state?: unknown): Promise<void> {
  close();
  window.history.pushState(state === undefined ? null : { usr: state }, '', address);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root!.render(createElement(App)));
}

/** Waits, with everything the app does meanwhile, until `look` finds something */
export async function until<T>(look: () => T, what = String(look)): Promise<NonNullable<T>> {
  for (let i = 0; i < 300; i++) {
    const found = look();
    if (found) return found;
    await act(() => new Promise((done) => setTimeout(done, 10)));
  }
  throw new Error(`Never came: ${what}\n${document.body.textContent?.replace(/\s+/g, ' ').slice(0, 600)}`);
}
/** Opens an export's menu, takes a format, and reads the file the browser would download */
export async function exported(label: string, format = 'CSV'): Promise<string> {
  await click(await until(() => control(label)));
  const item = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find((one) => one.dataset.label === format)!;
  if (item.disabled) throw new Error(`${label}: there is nothing to export`);
  // jsdom does not leave the document, and lets nobody see where it was sent
  const real = window;
  let to = '';
  const location = { set href(address: string) { to = address; } };
  vi.stubGlobal('window', new Proxy(real, { get: (target, name) => {
    if (name === 'location') return location;
    const value: unknown = Reflect.get(target, name);
    // Its methods want the window itself; its classes are left as they are
    return typeof value === 'function' && !Object.hasOwn(value, 'prototype') ? (value as () => void).bind(target) : value;
  } }));
  try {
    await click(item);
  } finally {
    vi.stubGlobal('window', real);
  }
  // The screen goes on reading meanwhile
  return act(async () => {
    const answer = await fetch(to);
    if (!answer.ok) throw new Error(`${to}: ${answer.status}`);
    return answer.text();
  });
}
/** The records of a CSV without quoted commas in the columns asked for */
export function csvColumn(file: string, name: string): string[] {
  const [head, ...rows] = file.replace(/^\uFEFF/, '').trimEnd().split('\r\n').map((line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(([, cell]) => cell!.replace(/^"|"$/g, '').replaceAll('""', '"')));
  const at = head!.indexOf(name);
  if (at < 0) throw new Error(`No column ${name} in ${head!.join(', ')}`);
  return rows.map((row) => row[at]!);
}
/** Types into a field as a person does; what searches while one types answers a moment later */
export const type = (field: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
/** Lets what was just done have its effects */
export const settle = (ms = 60) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

export const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
export const text = (selector: string) => $(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
/** A control by the words on it, or by its label */
export const control = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLElement>('a, button, [role^=menuitem]')].find((one) => one.getAttribute('aria-label') === name || one.textContent?.replace(/\s+/g, ' ').trim() === name);

/** A screen in the audit's menu, by its name; how many rows it has stands beside the name */
export const inMenu = (label: string) => [...document.querySelectorAll<HTMLElement>('[aria-label="Views of this audit"] .audit-menu-item')].find((one) => one.firstElementChild!.textContent === label);

const mouse = (kind: string, on: Element) => on.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true }));
/** What a browser does for a press, in its order. Safari gives a button or a link no focus, but what had it loses it. */
export const click = (target: HTMLElement, { safari = false } = {}) =>
  act(async () => {
    if (mouse('mousedown', target)) {
      const takes = target.closest<HTMLElement>(safari ? 'input, select, textarea, [tabindex]' : 'a[href], button:not(:disabled), input, select, textarea, summary, [tabindex]');
      if (takes) takes.focus();
      else (document.activeElement as HTMLElement | null)?.blur();
    }
    mouse('mouseup', target);
    target.click();
  });
/** Takes an option of a menu, as a person does */
export const choose = (field: HTMLSelectElement, value: string) =>
  act(async () => {
    if (![...field.options].some((one) => one.value === value)) throw new Error(`No option ${value} in ${[...field.options].map((one) => one.value).join(', ')}`);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
export const press = (key: string, on: Element = document.activeElement ?? document.body) => act(async () => void on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
/** The browser's own buttons. Not within `act`, which would keep what React does until every listener was called. */
const travel = async (go: () => void) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  try {
    await new Promise<void>((done) => {
      const once = () => {
        window.removeEventListener('popstate', once);
        setTimeout(done, 20);
      };
      window.addEventListener('popstate', once);
      go();
    });
  } finally {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  }
  await settle();
};
export const back = () => travel(() => window.history.back());
export const forward = () => travel(() => window.history.forward());
