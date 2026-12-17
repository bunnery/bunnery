import type { BusboyConfig } from "busboy";

/** busboy's limits, as its own types have them. */
type BusboyLimits = NonNullable<BusboyConfig["limits"]>;

/** busboy's default for `limits.fieldSize`: 1 MiB. */
const DEFAULT_FIELD_SIZE = 1024 * 1024;

/** `limit` and one more; a limit that is no finite number is left to busboy. */
function oneMore<T>(limit: T): T | number {
  return typeof limit === "number" && Number.isFinite(limit)
    ? limit + 1
    : limit;
}

/**
 * The limits to give busboy for what an app set, which is the most it allows.
 *
 * busboy reports `fileSize`, `fieldSize` and `parts` as soon as they are
 * reached, so a file of exactly the limit would be refused. It is given one
 * more of each, as multer gives it since 2.5. Its other limits already count as
 * the app means them.
 */
export function busboyLimits<T extends BusboyLimits>(
  limits: T | undefined,
): T & BusboyLimits {
  const given = { ...limits } as T & BusboyLimits;
  given.fieldSize = oneMore(
    typeof given.fieldSize === "number" ? given.fieldSize : DEFAULT_FIELD_SIZE,
  );
  if (given.fileSize !== undefined) given.fileSize = oneMore(given.fileSize);
  if (given.parts !== undefined) given.parts = oneMore(given.parts);
  return given;
}
