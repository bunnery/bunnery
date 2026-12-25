/**
 * Users by id, in one query of better-auth's own adapter: what
 * `authOperatorNames` and `authorizeSecurityApi`'s `operatorNames` name
 * operators from.
 */

/** What is read of better-auth's resolved context: its database adapter. */
interface UserRows {
  /** better-auth's database adapter. */
  readonly adapter?: {
    /** Rows of a model matching `where`, at most `limit`. */
    readonly findMany?: (query: {
      model: string;
      where: { field: string; operator: "in"; value: string[] }[];
      limit: number;
    }) => Promise<readonly unknown[]>;
  };
}

/** A user row, as far as naming reads it. */
type UserRow = Readonly<Record<string, unknown>>;

/**
 * The display names of the users `ids` names, by id, from one
 * `findMany` (`id in ids`): `nameOf` each row, an empty or missing name
 * left out, as is an id with no user. No query for no ids.
 */
export async function namesOfUsers(
  context: Promise<unknown>,
  ids: readonly string[],
  nameOf: (user: UserRow) => string | undefined,
): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  if (ids.length === 0) return names;
  const { adapter } = (await context) as UserRows;
  if (typeof adapter?.findMany !== "function") {
    throw new TypeError(
      "operatorNames: better-auth's adapter has no findMany, so users cannot be looked up",
    );
  }
  const rows = await adapter.findMany({
    model: "user",
    where: [{ field: "id", operator: "in", value: [...ids] }],
    limit: ids.length,
  });
  const asked = new Set(ids);
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const user = row as UserRow;
    const id = user.id;
    if (typeof id !== "string" || !asked.has(id)) continue;
    const name = nameOf(user);
    if (typeof name === "string" && name !== "") names[id] = name;
  }
  return names;
}
