import type { AuthSession } from "@kingsleyweb/bun-auth";
import type { createAuth } from "../auth";

/** The signed-in person, typed from your better-auth setup. */
type Auth = ReturnType<typeof createAuth>;

export type AppUser = AuthSession<Auth>["user"];
