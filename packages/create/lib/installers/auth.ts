/** The `auth` module: sign-up, sign-in and sessions with better-auth, on @bunnery/auth. */
import type { Installer, InstallerPart } from "../installer";

/** The setting that signs and encrypts better-auth's cookies and tokens. */
export const BETTER_AUTH_SECRET = "BETTER_AUTH_SECRET";

/** The setting that says where the app is reached. */
export const BETTER_AUTH_URL = "BETTER_AUTH_URL";

/** Where the app is reached when {@link BETTER_AUTH_URL} is unset. */
export const DEFAULT_AUTH_URL = "http://127.0.0.1:3000";

/** How a secret for {@link BETTER_AUTH_SECRET} is made. */
export const MAKE_SECRET = "openssl rand -base64 48";

/** The hint the settings' check gives when the secret is missing or wrong. */
const HOW = `make one with \`${MAKE_SECRET}\``;

/** The settings' and the tests' lines, the same on every base. */
const SETTINGS = {
  // Written as `bun fmt` writes them, so the app's format check passes.
  env: [
    `${BETTER_AUTH_SECRET}: z`,
    `  .string({ error: "is not set; ${HOW}" })`,
    "  .min(",
    "    32,",
    `    "must be at least 32 characters; ${HOW}",`,
    "  )",
    "  .refine((value) => !/change-me|placeholder|^x+$/i.test(value), {",
    "    message:",
    `      "is still the example's placeholder; ${HOW}",`,
    "  }),",
    `${BETTER_AUTH_URL}: z.url().default("${DEFAULT_AUTH_URL}"),`,
  ],
  "test-imports": ['import { hashPasswordsForTests } from "../src/passwords";'],
  "test-env": [
    "// The tests' passwords are hashed at the lowest cost, so their sign-ins are fast.",
    "hashPasswordsForTests();",
    "// A secret made for this run: better-auth signs the tests' sessions with it.",
    `Bun.env.${BETTER_AUTH_SECRET} = crypto.randomUUID() + crypto.randomUUID();`,
  ],
} as const;

/** What the module adds on every base: its dependencies, settings, package line and setup step. */
const SHARED = {
  dependencies: ["@bunnery/auth", "better-auth"],
  env: {
    title: "Auth",
    keys: [
      {
        name: BETTER_AUTH_SECRET,
        description: `Signs and encrypts better-auth's session cookies and tokens (src/auth.ts). The app refuses to start without it, or with the example's placeholder.\nMake one with \`${MAKE_SECRET}\`; changing it signs every user out.`,
        requirement: { kind: "required" },
        values: "a random string of 32 characters or more",
        example: "change-me-to-a-long-random-string",
        secret: true,
      },
      {
        name: BETTER_AUTH_URL,
        description:
          "The address the app is reached at, which better-auth puts in its links and trusts as the origin of sign-in requests (src/auth.ts).",
        requirement: { kind: "optional", default: DEFAULT_AUTH_URL },
        values: "a URL, without a path",
        example: "https://app.example.com",
      },
    ],
  },
  packages: [
    "**@bunnery/auth**: sign-up, sign-in and sessions with better-auth, its users kept in the app's database and their passwords hashed with `Bun.password` (https://bunnery.kingsleyweb.net/auth/).",
  ],
  setup: [
    `Put a secret in .env as ${BETTER_AUTH_SECRET} (make one with \`${MAKE_SECRET}\`); copy .env.example to .env first if there is no .env.`,
  ],
} satisfies Partial<InstallerPart>;

/** On a @bunnery/common app: `src/auth.ts`, made before security and installed after it. */
const onCommon: InstallerPart = {
  ...SHARED,
  templates: ["modules/auth"],
  snippets: {
    imports: ['import { createAuth, installAuth } from "./auth";'],
    // Made before security, which marks its sign-in routes.
    open: ["const auth = createAuth(db);"],
    install: ["installAuth(app, auth);"],
    ...SETTINGS,
  },
  layout: [
    "`src/auth.ts`: better-auth's options (`createAuth()`), its routes under `/api/auth`, and `GET /me`, which needs a session.",
    "`src/passwords.ts`: how passwords are hashed (argon2id, at `Bun.password`'s costs; at the lowest in the tests).",
  ],
  rules: [
    "**A route that needs a signed-in user** takes `requireSession(auth)` ahead of its handler, which reads the user with `getAuthSession<Auth>(req)`; without a session it answers `401`.",
    "**better-auth's options live in `createAuth()`** in `src/auth.ts`. A plugin that adds tables or columns is synced into the database on the next start.",
  ],
};

/** On a NestJS app: @bunnery/nest's `AuthModule` over the app's database, in `AppAuthModule`. */
const onNest: InstallerPart = {
  ...SHARED,
  templates: ["modules-nest/auth"],
  snippets: {
    imports: ['import { AppAuthModule } from "./auth/auth.module";'],
    install: ["AppAuthModule,"],
    ...SETTINGS,
  },
  layout: [
    "`src/auth/`: `AppAuthModule`, better-auth on @bunnery/nest's `AuthModule` under `/api/auth` (its options in `createAuth()`, `auth.service.ts`), and `GET /me`, which needs a session.",
    "`src/passwords.ts`: how passwords are hashed (argon2id, at `Bun.password`'s costs; at the lowest in the tests).",
  ],
  rules: [
    "**A route that needs a signed-in user** takes `@UseGuards(AuthGuard)` from @bunnery/nest's `./auth`, and reads the user with `@CurrentUser()`; without a session the guard answers `401`, with the Problem Details body @bunnery/auth's `requireSession()` answers (`refusals: \"problem\"` in `src/auth/auth.module.ts`).",
    "**better-auth's options live in `createAuth()`** in `src/auth/auth.service.ts`. A plugin that adds tables or columns is synced into the database on the next start.",
  ],
};

/** @bunnery/auth: better-auth on the app's database, `/api/auth/*` and `GET /me`. */
// Each base has its own part; the shared one is `SHARED`.
export const authModule: Installer = (selection) =>
  selection.base === "nest" ? onNest : onCommon;
