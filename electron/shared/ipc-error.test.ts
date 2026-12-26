import { describe, expect, it } from 'vitest';
import { handlerError } from './ipc-error.js';

describe('an error from the main process', () => {
  it("is shown in the handler's words, without the channel", () => {
    const wrapped = new Error("Error invoking remote method 'db:export-audit': Error: ENOENT: no such file or directory, open '/x/y.html'");
    expect(handlerError(wrapped).message).toBe("ENOENT: no such file or directory, open '/x/y.html'");
    expect(handlerError(new Error("Error invoking remote method 'db:list-pages': PageQueryError: \"x\" is not a filter.")).message).toBe('"x" is not a filter.');
    expect(handlerError(new Error('plain')).message).toBe('plain');
  });
});
