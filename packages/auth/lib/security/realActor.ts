/**
 * The admin acting through an impersonation session: what `authOperator`
 * and `authorizeSecurityApi`'s `authenticate` both record as the operator's
 * `realActor`, so the two paths name the same person.
 */

/** The fields of a better-auth user that naming reads. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type alias fits a `nameOf` that takes `Readonly<Record<string, …>>` (implicit index signature); an interface does not
type UserFields = {
  /** The user's id. */
  readonly id?: string;
  /** The user's name. */
  readonly name?: string | null;
  /** The user's e-mail address. */
  readonly email?: string | null;
};

/** What is read of better-auth's resolved context: the user lookup. */
interface UserLookup {
  /** better-auth's internal adapter. */
  readonly internalAdapter: {
    /** A user by id, or `null`. */
    readonly findUserById: (id: string) => Promise<object | null>;
  };
}

/** The real actor @bunnery/security records beside the operator. */
export interface RealActor {
  /** The impersonating admin's user id. */
  readonly id: string;
  /** Their display name. */
  readonly name?: string;
}

/** Whether better-auth's resolved context can look a user up by id. */
function isUserLookup(context: object): context is UserLookup {
  if (!("internalAdapter" in context)) return false;
  const adapter = context.internalAdapter;
  return (
    typeof adapter === "object" &&
    adapter !== null &&
    "findUserById" in adapter &&
    typeof adapter.findUserById === "function"
  );
}

/** Whether a field is text, `null`, or not there. */
function isOptionalText(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

/** Whether a row found by id has the user fields naming reads, of their types. */
function isUserFields(row: object): row is UserFields {
  return (
    (!("id" in row) || typeof row.id === "string") &&
    (!("name" in row) || isOptionalText(row.name)) &&
    (!("email" in row) || isOptionalText(row.email))
  );
}

/**
 * The admin a session's `impersonatedBy` names (the admin plugin's
 * `impersonate-user`), with their display name by `nameOf` (left out when
 * the user is not found or has none), or `undefined` on an ordinary
 * session, which costs no lookup.
 */
export async function realActorOf(
  context: Promise<object>,
  impersonatedBy: string | undefined,
  nameOf: (user: UserFields) => string | undefined,
): Promise<RealActor | undefined> {
  if (impersonatedBy === undefined || impersonatedBy === "") {
    return undefined;
  }
  const resolved = await context;
  const admin = isUserLookup(resolved)
    ? await resolved.internalAdapter.findUserById(impersonatedBy)
    : null;
  const name =
    admin !== null && isUserFields(admin) ? nameOf(admin) : undefined;
  return {
    id: impersonatedBy,
    ...(typeof name === "string" && name !== "" ? { name } : {}),
  };
}
