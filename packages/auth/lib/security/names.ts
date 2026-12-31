/**
 * Users by id, in one query of better-auth's own adapter: what
 * `authOperatorNames` and `authorizeSecurityApi`'s `operatorNames` name
 * operators from.
 */
import { isArray, isObject } from "@bunnery/common/lib/utils/native";

/** The query `namesOfUsers` sends to better-auth's adapter. */
interface UsersQuery {
  /** better-auth's user model. */
  readonly model: "user";
  /** `id in ids`. */
  readonly where: { field: "id"; operator: "in"; value: string[] }[];
  /** As many rows as ids. */
  readonly limit: number;
}

/**
 * The display names of the users `ids` names, by id, from one
 * `findMany` (`id in ids`) of better-auth's resolved context's adapter:
 * `nameOf` each row, an empty or missing name left out, as is an id with no
 * user. No query for no ids.
 */
export async function namesOfUsers<TContext>(
  context: Promise<TContext>,
  ids: readonly string[],
  nameOf: (user: object) => string | undefined,
): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  if (ids.length === 0) return names;
  const resolved = await context;
  const adapter =
    isObject(resolved) && "adapter" in resolved ? resolved.adapter : undefined;
  const findMany =
    isObject(adapter) && "findMany" in adapter ? adapter.findMany : undefined;
  if (typeof findMany !== "function") {
    throw new TypeError(
      "operatorNames: better-auth's adapter has no findMany, so users cannot be looked up",
    );
  }
  const query: UsersQuery = {
    model: "user",
    where: [{ field: "id", operator: "in", value: [...ids] }],
    limit: ids.length,
  };
  const rows = readRows(await Reflect.apply(findMany, adapter, [query]));
  const asked = new Set(ids);
  for (const user of rows) {
    const id = "id" in user ? user.id : undefined;
    if (typeof id !== "string" || !asked.has(id)) continue;
    const name = nameOf(user);
    if (typeof name === "string" && name !== "") names[id] = name;
  }
  return names;
}

/** The rows `findMany` answered: each that is an object, none when it is not a list. */
function readRows(value: unknown): object[] {
  return isArray(value) ? value.filter((row) => isObject(row)) : [];
}
