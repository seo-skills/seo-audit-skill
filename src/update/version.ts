/**
 * Version strings that arrive from the network.
 *
 * One of them ends up as an argument to `npm install`, so anything that is not
 * a plain `x.y.z` (with an optional prerelease tag) is rejected outright rather
 * than sanitised.
 */

const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

export function isValidVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && VERSION_PATTERN.test(value);
}

/**
 * Order two versions: negative when `a` is older, positive when newer.
 *
 * A prerelease sorts below its release (`8.1.0-rc.1` < `8.1.0`); two
 * prereleases of one release compare by their tag, identifier by identifier,
 * numbers numerically. Invalid input throws: callers validate first.
 */
export function compareVersions(a: string, b: string): number {
  if (!isValidVersion(a) || !isValidVersion(b)) {
    throw new Error(`Not a version: ${!isValidVersion(a) ? a : b}`);
  }
  const [coreA, preA] = splitVersion(a);
  const [coreB, preB] = splitVersion(b);

  for (let i = 0; i < 3; i++) {
    if (coreA[i] !== coreB[i]) return coreA[i] - coreB[i];
  }
  if (preA === preB) return 0;
  if (preA === undefined) return 1;
  if (preB === undefined) return -1;
  return comparePrerelease(preA, preB);
}

function splitVersion(version: string): [number[], string | undefined] {
  const dash = version.indexOf('-');
  const core = dash === -1 ? version : version.slice(0, dash);
  const pre = dash === -1 ? undefined : version.slice(dash + 1);
  return [core.split('.').map(Number), pre];
}

function comparePrerelease(a: string, b: string): number {
  const partsA = a.split('.');
  const partsB = b.split('.');
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const x = partsA[i];
    const y = partsB[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const numericX = /^\d+$/.test(x);
    const numericY = /^\d+$/.test(y);
    if (numericX && numericY) {
      if (Number(x) !== Number(y)) return Number(x) - Number(y);
    } else if (numericX !== numericY) {
      return numericX ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}
