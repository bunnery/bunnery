import type { Database } from "../db/db.interface";
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { bunSqlAdapter } from "@bunnery/auth/sql";
import { Inject, Injectable } from "@nestjs/common";
import { betterAuth } from "better-auth";
import { DatabaseService } from "../db/db.service";
import { env } from "../env";
import { passwordHashing } from "../passwords";

/** Where better-auth answers: `/api/auth/sign-up/email`, `/api/auth/sign-in/email`, `/api/auth/sign-out`, … */
export const AUTH_PATH = "/api/auth";

/**
 * better-auth, set up for this app: e-mail and password sign-in, the
 * passwords hashed with `Bun.password` (argon2id, `src/passwords.ts`), and the users, sessions
 * and accounts kept in the app's database, whose tables are created and
 * kept in step on start.
 */
export function createAuth(db: Database) {
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: AUTH_PATH,
    database: bunSqlAdapter({ sql: db.sql, syncSchema: true }),
    emailAndPassword: { enabled: true, password: passwordHashing() },
    // An internal error (the database down) reaches the app's error
    // handlers, instead of an empty 500 printed to the console.
    onAPIError: { throw: true },
    // The client's address is the one @bunnery/common resolved (TRUST_PROXY),
    // never an X-Forwarded-For header any client can send.
    advanced: { ipAddress: { ipAddressHeaders: [DEFAULT_CLIENT_IP_HEADER] } },
    // bunnery:auth-options
  });
}

/**
 * The app's better-auth instance, made over the app's database. AuthModule
 * mounts it, and the security policy reads the sign-ins it serves.
 */
@Injectable()
export class AppAuthService {
  /** The better-auth instance. */
  readonly auth: ReturnType<typeof createAuth>;

  constructor(@Inject(DatabaseService) db: DatabaseService) {
    this.auth = createAuth(db);
  }
}
