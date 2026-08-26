/**
 * 18+ enforcement — CLAUDE.md rule 10.
 *
 * Pure and shared so the API, the tests and any future admin tooling all agree
 * on what "18" means. Never disabled, including in dev.
 */

export const MINIMUM_AGE = 18;

/** Whole years between `dob` and `now`, in the local civil calendar. */
export function ageInYears(dob: string, now: Date = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return Number.NaN;

  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const born = new Date(Date.UTC(y, mo - 1, d));
  // Reject calendar-invalid dates such as 2000-02-31, which Date rolls over.
  if (born.getUTCMonth() !== mo - 1 || born.getUTCDate() !== d) return Number.NaN;

  let age = now.getUTCFullYear() - y;
  const beforeBirthday =
    now.getUTCMonth() < mo - 1 ||
    (now.getUTCMonth() === mo - 1 && now.getUTCDate() < d);
  if (beforeBirthday) age -= 1;
  return age;
}

/** False for anything unparseable — an unreadable date is never old enough. */
export function isAdult(dob: string, now: Date = new Date()): boolean {
  const age = ageInYears(dob, now);
  return Number.isFinite(age) && age >= MINIMUM_AGE;
}
