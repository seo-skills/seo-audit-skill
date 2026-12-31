/**
 * Where a slice of a list starts. A cursor that cannot be read, or that is past
 * the end, is refused: the first slice again, or an empty one, would read as
 * the answer.
 */
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';

/** @throws {PageQueryError} For a cursor no answer has given */
export function cursorOffset(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  if (!/^\d{1,15}$/.test(cursor)) throw new PageQueryError(`"${cursor.slice(0, 40)}" is not a cursor.`, 'Pass the cursor of the answer before, as it is, or leave it out for the first ones.');
  return Number(cursor);
}

/** @throws {PageQueryError} For an offset past the end of the list */
export function withinList(name: string, offset: number, total: number): void {
  if (offset > 0 && offset >= total) throw new PageQueryError(`${name} ${offset} is past the end: the list has ${total}.`, 'Its first ones come without it.');
}
