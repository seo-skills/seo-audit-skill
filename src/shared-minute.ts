/** Two audits of one minute read the same in a list that shows hours and minutes: these are the ones that need their seconds. */

type Time = string | Date;

const timeOf = (time: Time): number => new Date(time).getTime();
const minuteOf = (time: number): number => Math.floor(time / 60_000);

/** Whether another of the times shown together falls in the same minute as `time`; `time` may be among them */
export function sharesMinute(time: Time, shown: ReadonlyArray<Time | null | undefined>): boolean {
  const own = timeOf(time);
  return shown.some((other) => {
    if (!other) return false;
    const at = timeOf(other);
    return at !== own && minuteOf(at) === minuteOf(own);
  });
}
