/**
 * A finding's details, small enough for a list of fifty findings, and the
 * same cut for the rows of a comparison. What is cut
 * is named with its full size, so a short list never passes for the whole one.
 */

/** Items per list and characters per text: the first that fits is used, the last in any case */
const SIZES = [
  { items: 3, characters: 200 },
  { items: 1, characters: 120 },
];
const ROOM = 600;

type Short = { details?: Record<string, unknown>; cut?: Record<string, string> };

/** `whole` keeps everything; the page itself is left out, since the answer names it beside the details */
export function shortened(details: Record<string, unknown> | undefined, page: string | undefined, whole: boolean): Short {
  const own = Object.fromEntries(Object.entries(details ?? {}).filter(([key, value]) => !(key === 'pageUrl' && value === page)));
  if (Object.keys(own).length === 0) return {};
  if (whole) return { details: own };
  let result: Short = {};
  for (const size of SIZES) {
    result = cutTo(own, size);
    if (JSON.stringify(result.details).length <= ROOM) break;
  }
  return result;
}

/** Every list and text cut to one size; `cut` names each that was, by its path */
export function cutTo(details: Record<string, unknown>, { items, characters }: { items: number; characters: number }): Short {
  const cut: Record<string, string> = {};
  const short = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') {
      // Half an address leads nowhere
      if (value.length <= characters || /^https?:\/\/\S+$/.test(value)) return value;
      cut[path] = `${characters} of ${value.length} characters`;
      return `${value.slice(0, characters)}…`;
    }
    if (Array.isArray(value)) {
      if (value.length > items) cut[path] = `${items} of ${value.length}`;
      return value.slice(0, items).map((item, i) => short(item, `${path}[${i}]`));
    }
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, short(item, path ? `${path}.${key}` : key)]));
  };
  const kept = short(details, '') as Record<string, unknown>;
  return { details: kept, ...(Object.keys(cut).length > 0 && { cut }) };
}
