/** A CSV as a download: written a piece at a time, so a large one is never held whole */
import type { ServerResponse } from 'node:http';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../shared/csv.js';
import { ApiError } from './errors.js';

/** `?delimiter=`, a comma without it */
export function delimiterParam(query: URLSearchParams): CsvDelimiterName {
  const name = query.get('delimiter') || 'comma';
  if (!Object.hasOwn(CSV_DELIMITERS, name)) {
    throw new ApiError(400, 'invalid-option', `"${name}" is not a delimiter.`, { details: { option: 'delimiter', allowed: Object.keys(CSV_DELIMITERS), received: name } });
  }
  return name as CsvDelimiterName;
}

/** The reader took what was written, or went away */
function drained(res: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done).off('close', done);
      resolve();
    };
    res.on('drain', done).on('close', done);
  });
}

/** `first` is the first of `pieces`, already asked for: what is wrong with a query is still an error then, and not a broken file */
export async function sendCsv(res: ServerResponse, fileName: string, first: IteratorResult<string>, pieces: Iterator<string>): Promise<void> {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  try {
    for (let piece = first; !piece.done; piece = pieces.next()) {
      if (res.destroyed) return;
      // Wait for a slow reader rather than hold the whole file; and let other requests in between
      if (!res.write(piece.value)) await drained(res);
      else await new Promise((resume) => setImmediate(resume));
    }
    res.end();
  } catch (error) {
    // The headers are gone, so a cut connection is the only way left to say the file is not whole
    console.error('  The CSV export failed:', error);
    res.destroy();
  }
}
