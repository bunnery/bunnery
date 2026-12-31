/**
 * Reads of better-auth's own objects that its declarations do not describe
 * (its resolved context, its in-process API, its plugins' options), each
 * checked as it is read: a value of another kind reads as absent.
 */

/** Whether `value` is an object (not `null`). */
export function isObjectValue(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** `value` when it is an object, else `undefined`. */
export function readObject(value: unknown): object | undefined {
  return typeof value === "object" && value !== null ? value : undefined;
}

/** The object `record` holds at `key`, or `undefined`. */
export function readMember(
  record: object | undefined,
  key: string,
): object | undefined {
  return record === undefined
    ? undefined
    : readObject(Reflect.get(record, key));
}

/** `value` when it is a string, else `undefined`. */
export function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** The string `record` holds at `key`, or `undefined`. */
export function readStringAt(
  record: object | undefined,
  key: string,
): string | undefined {
  return record === undefined
    ? undefined
    : readString(Reflect.get(record, key));
}

/** `value` when it is a boolean, else `undefined`. */
export function readBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** The boolean `record` holds at `key`, or `undefined`. */
export function readFlag(
  record: object | undefined,
  key: string,
): boolean | undefined {
  return record === undefined
    ? undefined
    : readBoolean(Reflect.get(record, key));
}

/** The objects in `value` when it is a list (none otherwise). */
export function readObjects(value: unknown): object[] {
  const objects: object[] = [];
  if (!Array.isArray(value)) return objects;
  for (const item of value) {
    const object = readObject(item);
    if (object !== undefined) objects.push(object);
  }
  return objects;
}

/** Whether `target` has a method `name`. */
export function hasMethod(target: object | undefined, name: string): boolean {
  return (
    target !== undefined && typeof Reflect.get(target, name) === "function"
  );
}

/**
 * Calls `target[name](...args)` and reads what it resolves to with `read`.
 *
 * @throws TypeError when `target` has no such method, naming `where`.
 */
export async function callMethod<TAnswer>(
  where: string,
  target: object | undefined,
  name: string,
  args: readonly (string | object)[],
  read: (answer: unknown) => TAnswer,
): Promise<TAnswer> {
  if (target === undefined) {
    throw new TypeError(`${where}: better-auth has no ${name}() here`);
  }
  return readCall(where, Reflect.get(target, name), target, name, args, read);
}

/** Calls `method` on `target` and reads its answer; refuses a `method` that is no function. */
async function readCall<TAnswer>(
  where: string,
  method: unknown,
  target: object,
  name: string,
  args: readonly (string | object)[],
  read: (answer: unknown) => TAnswer,
): Promise<TAnswer> {
  if (typeof method !== "function") {
    throw new TypeError(`${where}: better-auth has no ${name}() here`);
  }
  return read(await Reflect.apply(method, target, args));
}

/** The strings in the list `record` holds at `key` (none when it holds no list). */
export function readStringsAt(
  record: object | undefined,
  key: string,
): string[] {
  return record === undefined ? [] : readStrings(Reflect.get(record, key));
}

/** The strings in `value` when it is a list (none otherwise). */
export function readStrings(value: unknown): string[] {
  const strings: string[] = [];
  if (!Array.isArray(value)) return strings;
  for (const item of value) {
    if (typeof item === "string") strings.push(item);
  }
  return strings;
}

/**
 * Calls `target[name](...args)`, which answers at once, and reads its answer
 * with `read`.
 *
 * @throws TypeError when `target` has no such method, naming `where`.
 */
export function callMethodSync<TAnswer>(
  where: string,
  target: object | undefined,
  name: string,
  args: readonly (string | object)[],
  read: (answer: unknown) => TAnswer,
): TAnswer {
  if (target === undefined) {
    throw new TypeError(`${where}: better-auth has no ${name}() here`);
  }
  return readCallSync(
    where,
    Reflect.get(target, name),
    target,
    name,
    args,
    read,
  );
}

/** Calls `method` on `target` and reads its answer; refuses a `method` that is no function. */
function readCallSync<TAnswer>(
  where: string,
  method: unknown,
  target: object,
  name: string,
  args: readonly (string | object)[],
  read: (answer: unknown) => TAnswer,
): TAnswer {
  if (typeof method !== "function") {
    throw new TypeError(`${where}: better-auth has no ${name}() here`);
  }
  return read(Reflect.apply(method, target, args));
}
