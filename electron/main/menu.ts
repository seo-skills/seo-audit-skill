/**
 * The application menu.
 *
 * Electron's default one is a developer's: it has no New Audit, no Find, no
 * Back, and its Help leads to electronjs.org. What the window has to carry out
 * goes to it as a command; the rest are the system's own roles, all that the
 * default menu has on that platform. macOS adds Writing Tools, AutoFill,
 * Dictation and Emoji to the Edit menu by itself.
 *
 * Pure: `index.ts` gives it the platform and what to do, so the template can be
 * tested without Electron running.
 */

import type { MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from '../shared/ipc-types.js';

const REPOSITORY = 'https://github.com/seo-skills/seo-audit-skill';

export const HELP_LINKS: ReadonlyArray<{ label: string; url: string }> = [
  { label: 'SEOmator Documentation', url: `${REPOSITORY}/blob/main/docs/README.md` },
  { label: 'What Each Check Means', url: `${REPOSITORY}/blob/main/docs/SEO-AUDIT-RULES.md` },
  { label: 'What’s New', url: `${REPOSITORY}/blob/main/CHANGELOG.md` },
  { label: 'Report a Problem', url: `${REPOSITORY}/issues` },
];

interface MenuActions {
  mac: boolean;
  command: (command: MenuCommand) => void;
  openLink: (url: string) => void;
}

/** What macOS offers in any text field, in the default menu's own order */
const MAC_TEXT_MENUS: MenuItemConstructorOptions[] = [
  { type: 'separator' },
  {
    label: 'Substitutions',
    submenu: [{ role: 'showSubstitutions' }, { type: 'separator' }, { role: 'toggleSmartQuotes' }, { role: 'toggleSmartDashes' }, { role: 'toggleTextReplacement' }],
  },
  { label: 'Speech', submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
];

export function menuTemplate({ mac, command, openLink }: MenuActions): MenuItemConstructorOptions[] {
  const item = (label: string, accelerator: string, what: MenuCommand): MenuItemConstructorOptions => ({ label, accelerator, click: () => command(what) });
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  return [
    ...(mac ? [{ role: 'appMenu' } satisfies MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [item('New Audit', 'CmdOrCtrl+N', 'new-audit'), separator, { role: mac ? 'close' : 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        separator,
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        // The default menu has this one on macOS only; it stays everywhere
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
        separator,
        item('Find…', 'CmdOrCtrl+F', 'find'),
        item('Find Next', 'CmdOrCtrl+G', 'find-next'),
        item('Find Previous', 'CmdOrCtrl+Shift+G', 'find-previous'),
        ...(mac ? MAC_TEXT_MENUS : []),
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        separator,
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        separator,
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Go',
      submenu: [
        item('Back', mac ? 'Cmd+[' : 'Alt+Left', 'back'),
        item('Forward', mac ? 'Cmd+]' : 'Alt+Right', 'forward'),
        separator,
        item('History', 'CmdOrCtrl+Shift+H', 'history'),
      ],
    },
    { role: 'windowMenu' },
    { role: 'help', submenu: HELP_LINKS.map(({ label, url }) => ({ label, click: () => openLink(url) })) },
  ];
}
