import type { AuthSession } from "@bunnery/auth";
import type { createAuth } from "./auth.service";

/** The app's better-auth instance, typed from its options. */
export type Auth = ReturnType<typeof createAuth>;

/** A signed-in user's session, as `@CurrentUser()` and `@Session()` read it. */
export type AppSession = AuthSession<Auth>;
