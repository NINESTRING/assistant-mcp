/** Korea time, with no zone written: what the tools take and show. Korea has no daylight saving time. */
export const KST_LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const OFFSET_MS = 9 * 3600_000;

/** `2026-12-03T14:00` as Korea time. Throws a RangeError for anything else, or for a day that does not exist. */
export function parseKst(local: string): Date {
  const match = KST_LOCAL.exec(local);
  if (!match) throw new RangeError(`Write the time as YYYY-MM-DDTHH:mm in Korea time, not ${local}`);
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute) - OFFSET_MS);
  // Date.UTC rolls 2026-02-30 over to March: a day that does not exist does not read back the same.
  if (formatKst(at) !== local) throw new RangeError(`There is no such time as ${local}`);
  return at;
}

/** The Korea time of a moment, as `2026-12-03T14:00`. */
export function formatKst(at: Date): string {
  return new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 16);
}
