/** Electron's own words in front of a handler's: "Error invoking remote method 'db:export-audit': Error: " */
const WRAPPER = /^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/;

/** An error from a main-process handler as the handler worded it, for a person to read */
export function handlerError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(message.replace(WRAPPER, ''));
}
