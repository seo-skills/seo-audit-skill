/** A CSV written to a file the person chooses */

import { dialog } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Let the windows draw between two pieces of a long export */
const breath = () => new Promise<void>((resume) => setImmediate(resume));

/** Resolves with the written path, or null when the person cancelled */
export async function saveCsv(fileName: string, pieces: Iterator<string>): Promise<string | null> {
  // Runs the query, so one that cannot be run is said before a file is asked for
  const first = pieces.next();
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: fileName });
  if (canceled || !filePath) return null;

  // Written beside the target and moved over it, so a failed export leaves the old file whole
  const partial = path.join(path.dirname(filePath), `.${path.basename(filePath)}.partial`);
  try {
    const file = await fs.promises.open(partial, 'w');
    try {
      for (let piece = first; !piece.done; piece = pieces.next()) {
        await file.write(piece.value);
        await breath();
      }
    } finally {
      await file.close();
    }
    await fs.promises.rename(partial, filePath);
  } catch (error) {
    await fs.promises.rm(partial, { force: true });
    throw error;
  }
  return filePath;
}
