/** The signed-in routes' types. */
import type { AuthSession } from "@bunnery/auth";
import type { ExampleAuth } from "../../helpers/auth";

/** The signed-in user, as `@CurrentUser()` hands it over. */
export type AppUser = AuthSession<ExampleAuth>["user"];

/** What `GET /me` answers. */
export interface MeAnswer {
  /** The user's e-mail address. */
  readonly email: string;
}

/** What `GET /me/admin` answers. */
export interface AdminAnswer {
  /** Always `true`: only an admin gets this far. */
  readonly admin: true;
}
