/**
 * Who answers the desktop app's Find command.
 *
 * The viewer draws only the rows near the screen and folds the rest, so the
 * app's find bar cannot see them all. While focus is in the viewer, Find,
 * Find Next and Find Previous are its own search's.
 */

export type FindCommand = 'find' | 'find-next' | 'find-previous';

/** Answers true when it took the command */
type Taker = (command: FindCommand) => boolean;

const takers = new Set<Taker>();

export function onFind(taker: Taker): () => void {
  takers.add(taker);
  return () => void takers.delete(taker);
}

export const takeFind = (command: FindCommand): boolean => [...takers].some((take) => take(command));
