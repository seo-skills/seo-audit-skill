/** The desktop app's menu has the app's own commands, and Help that is about this app. */
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuTemplate } from './menu.js';

const build = (mac = true) => {
  const command = vi.fn();
  const openLink = vi.fn();
  const template = menuTemplate({ mac, command, openLink });
  const all = template.flatMap((menu) => (Array.isArray(menu.submenu) ? menu.submenu : [])) as MenuItemConstructorOptions[];
  const press = (label: string) => (all.find((item) => item.label === label)?.click as unknown as () => void)();
  return { template, all, press, command, openLink };
};

describe('application menu', () => {
  it('sends the window what only the window can do', () => {
    const { press, command, all } = build();
    for (const label of ['New Audit', 'Find…', 'Back', 'Forward']) press(label);
    expect(command.mock.calls.map(([what]) => what)).toEqual(['new-audit', 'find', 'back', 'forward']);
    expect(all.find((item) => item.label === 'New Audit')?.accelerator).toBe('CmdOrCtrl+N');
    expect(all.find((item) => item.label === 'Find…')?.accelerator).toBe('CmdOrCtrl+F');
  });

  it('keeps the system’s own Edit commands, which text fields need', () => {
    expect(build().all.map((item) => item.role)).toEqual(expect.arrayContaining(['undo', 'cut', 'copy', 'paste', 'selectAll', 'close']));
  });

  it('leads Help to SEOmator and nowhere else', () => {
    const { template, press, openLink } = build();
    const help = template.find((menu) => menu.role === 'help')!.submenu as MenuItemConstructorOptions[];
    for (const { label } of help) press(label!);
    expect(openLink).toHaveBeenCalledTimes(help.length);
    for (const [url] of openLink.mock.calls) expect(url).toMatch(/^https:\/\/github\.com\/seo-skills\/seo-audit-skill\//);
  });

  it('has no macOS application menu elsewhere, and a way to quit instead', () => {
    const { template, all } = build(false);
    expect(template.some((menu) => menu.role === 'appMenu')).toBe(false);
    expect(all.some((item) => item.role === 'quit')).toBe(true);
  });
});
