/**
 * The route profiles a `captcha` ban asks on (`Ban.profiles`): checked,
 * normalised (sorted, without repeats) and merged the same way by the
 * engine's ban table, its ban log and every store. No imports, so a store
 * and the engine share it.
 */

/** The most route profiles one ban names; a merge past it names none (every request). */
export const MAX_BAN_PROFILES = 16;

/** The longest route profile name a ban names. */
export const MAX_BAN_PROFILE_LENGTH = 200;

/** Whether `value` is one route profile's name: 1 to {@link MAX_BAN_PROFILE_LENGTH} characters. */
function isProfileName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= MAX_BAN_PROFILE_LENGTH
  );
}

/**
 * Whether `value` is a ban's `profiles` as a store or a peer may carry it:
 * an array of 1 to {@link MAX_BAN_PROFILES} names of 1 to
 * {@link MAX_BAN_PROFILE_LENGTH} characters.
 */
export function isBanProfiles(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_BAN_PROFILES &&
    value.every(isProfileName)
  );
}

/**
 * `profiles` sorted and without repeats, frozen; `undefined` for none, or
 * past {@link MAX_BAN_PROFILES} (every request: the side that asks more).
 */
export function normalBanProfiles(
  profiles: readonly string[] | undefined,
): readonly string[] | undefined {
  if (profiles === undefined || profiles.length === 0) return undefined;
  const sorted = [...new Set(profiles)].sort();
  return sorted.length > MAX_BAN_PROFILES ? undefined : Object.freeze(sorted);
}

/** Whether two records' profiles are the same (both absent, or the same sorted list). */
export function sameBanProfiles(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Two records' profiles merged: the union, sorted and without repeats,
 * while both name some; none (every request) when either names none or
 * the union passes {@link MAX_BAN_PROFILES}. The same in any order and any
 * grouping.
 */
export function mergeBanProfiles(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): readonly string[] | undefined {
  if (a === undefined || b === undefined) return undefined;
  if (sameBanProfiles(a, b)) return a;
  return normalBanProfiles([...a, ...b]);
}
