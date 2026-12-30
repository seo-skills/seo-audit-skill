/**
 * The seomator.toml the app's runs read.
 *
 * An app has no folder it was started in, so the person chooses the file, and
 * the app remembers its path in its own data directory. Without one a run
 * reads what the CLI would in the same place: the global settings.
 */

import { app, dialog, ipcMain } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { projectSettings, type ProjectSettingsDto } from '@core/dashboard/project-settings.js';
import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { IPC_CHANNELS } from '../shared/ipc-types.js';

const store = () => path.join(app.getPath('userData'), 'project-config.json');

export function chosenConfigFile(): string | undefined {
  try {
    const { configFile } = JSON.parse(fs.readFileSync(store(), 'utf8')) as { configFile?: unknown };
    return typeof configFile === 'string' ? configFile : undefined;
  } catch {
    // Nothing chosen yet
    return undefined;
  }
}

function choose(configFile: string | undefined): void {
  fs.writeFileSync(store(), JSON.stringify(configFile === undefined ? {} : { configFile }));
}

export function registerProjectHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.PROJECT_SETTINGS, (_event, auditId?: string): ProjectSettingsDto =>
    projectSettings(chosenConfigFile(), auditId ? AuditsDatabase.getInstance().getAudit(auditId) : null)
  );

  ipcMain.handle(IPC_CHANNELS.PROJECT_CHOOSE, async (): Promise<boolean> => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Choose a seomator.toml',
      properties: ['openFile', 'showHiddenFiles'],
      filters: [{ name: 'SEOmator configuration', extensions: ['toml'] }],
    });
    if (canceled || !filePaths[0]) return false;
    choose(filePaths[0]);
    return true;
  });

  ipcMain.handle(IPC_CHANNELS.PROJECT_CLEAR, (): void => choose(undefined));
}
