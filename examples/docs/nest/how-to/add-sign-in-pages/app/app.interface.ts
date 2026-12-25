import type { AuthSession } from "@bunnery/auth";
import type { AppAuth } from "../auth";

/** The signed-in person, typed from your better-auth setup. */
export type AppUser = AuthSession<AppAuth>["user"];
