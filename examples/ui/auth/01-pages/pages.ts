/**
 * Which sign-in pages show, checked.
 *
 * ```bash
 * bun auth/01-pages/pages.ts
 * ```
 *
 * The sign-in pages show a page only when the better-auth instance serves
 * what it needs: they read `describeAuth()`'s answer, never guess. The
 * package guide states every page's condition in its table "Which pages
 * show" (`packages/ui/guides/auth.md`), and this example **parses that
 * table and checks it**, three ways:
 *
 * - **The pages.** Every row names a page the UI routes, and every page it
 *   routes has a row.
 * - **The instance.** Each described condition is true on an instance with
 *   what the row names, and false on one without it, as `describeAuth()`
 *   reads them.
 * - **The code.** The page's own source reads that condition (and the
 *   option that hides it); a page shown "always" has no "Page not found".
 *
 * Then negative controls: the same checks on a drifted copy of the table
 * each report the drift.
 */
import type { AuthUiDescription } from "@bunnery/auth/ui";
import type { BetterAuthOptions } from "better-auth";
import { join } from "node:path";
import { describeAuth } from "@bunnery/auth/ui";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  emailOTP,
  magicLink,
  organization,
  twoFactor,
} from "better-auth/plugins";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("Which sign-in pages show");

/** One row of the guide's table. */
interface Row {
  /** The page's path under the pages' base path. */
  readonly page: string;
  /** The `describeAuth()` field the page reads, or `null` for "always". */
  readonly described: string | null;
  /** The `authUi()` `pages` option that hides it, or `null`. */
  readonly hiddenBy: string | null;
}

const UI = join(import.meta.dir, "../../../../packages/ui");
const GUIDE = join(UI, "guides/auth.md");

/** The rows under `### Which pages show`. */
async function table(): Promise<Row[]> {
  const lines = (await Bun.file(GUIDE).text()).split("\n");
  const at = lines.findIndex((line) => line.trim() === "### Which pages show");
  if (at === -1) throw new Error(`${GUIDE} has no "Which pages show" section`);
  const start = lines.findIndex(
    (line, index) => index > at && line.startsWith("|"),
  );
  /** A cell's one backticked name, or `null` for "—". */
  const code = (cell: string) =>
    cell === "—" ? null : (/^`([^`]+)`$/.exec(cell)?.[1] ?? `?${cell}`);
  const rows: Row[] = [];
  // The header and the |---| separator are skipped; the first non-row ends it.
  for (let index = start + 2; lines[index]?.startsWith("|"); index++) {
    const cells = lines[index]!.split("|").map((cell) => cell.trim());
    rows.push({
      page: code(cells[1]!) ?? "",
      described: code(cells[3]!),
      hiddenBy: code(cells[4]!),
    });
  }
  return rows;
}

/** The page each path renders: its source, under `app/auth/`. */
const SOURCES: Readonly<Record<string, string>> = {
  "/sign-in": "pages/SignIn.tsx",
  "/sign-up": "pages/SignUp.tsx",
  "/check-email": "pages/CheckEmail.tsx",
  "/forgot-password": "pages/ForgotPassword.tsx",
  "/reset-password": "pages/ResetPassword.tsx",
  "/verify-email": "pages/VerifyEmail.tsx",
  "/sign-out": "pages/SignOut.tsx",
  "/two-factor": "pages/TwoFactor.tsx",
  "/sign-in/link": "pages/MagicLink.tsx",
  "/sign-in/code": "pages/EmailCode.tsx",
  "/account": "account/Profile.tsx",
  "/account/security": "account/Security.tsx",
  "/account/sessions": "account/Sessions.tsx",
  "/account/organizations": "account/Organizations.tsx",
  "/accept-invitation/:id": "account/Invitation.tsx",
  "/account/two-factor": "pages/TwoFactorSetup.tsx",
  "/confirm": "pages/Confirm.tsx",
  "/error": "pages/Problem.tsx",
};

/** The base options every instance shares: e-mail and password, a memory database. */
function options(): BetterAuthOptions {
  return {
    baseURL: "http://localhost:3000",
    secret: "examples-only-secret-change-me-0123456789",
    database: memoryAdapter({ user: [], session: [], account: [] }),
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
  };
}

/** What `describeAuth()` reads from an instance made with `options`. */
async function described(made: BetterAuthOptions): Promise<AuthUiDescription> {
  return describeAuth(betterAuth(made), { warn: false });
}

/** For each described condition: an instance with what the row names, and one without. */
const INSTANCES: Readonly<
  Record<string, { with: BetterAuthOptions; without: BetterAuthOptions }>
> = {
  "signUp.enabled": {
    with: options(),
    without: {
      ...options(),
      emailAndPassword: { enabled: true, disableSignUp: true },
    },
  },
  "password.reset": {
    with: {
      ...options(),
      emailAndPassword: { enabled: true, sendResetPassword: async () => {} },
    },
    without: options(),
  },
  "twoFactor.enabled": {
    with: { ...options(), plugins: [twoFactor()] },
    without: options(),
  },
  "signIn.magicLink": {
    with: {
      ...options(),
      plugins: [magicLink({ sendMagicLink: async () => {} })],
    },
    without: options(),
  },
  "signIn.emailCode": {
    with: {
      ...options(),
      plugins: [emailOTP({ sendVerificationOTP: async () => {} })],
    },
    without: options(),
  },
  "organization.enabled": {
    with: { ...options(), plugins: [organization()] },
    without: options(),
  },
};

/** The value at a dotted `path` of a description. */
function at(description: AuthUiDescription, path: string): unknown {
  let value: unknown = description;
  for (const key of path.split(".")) {
    value =
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
  }
  return value;
}

/** The paths the UI routes, read from `app/auth/routes.tsx` (the redirect at `/` aside). */
async function routedPages(): Promise<string[]> {
  const source = await Bun.file(join(UI, "app/auth/routes.tsx")).text();
  return [...source.matchAll(/path: "([^"]+)"/g)]
    .map((match) => match[1]!)
    .filter((path) => path !== "/");
}

/** Every problem the table has against the pages, the instances and the code. */
async function problems(
  rows: readonly Row[],
  instances = INSTANCES,
): Promise<string[]> {
  const found: string[] = [];
  const routed = await routedPages();
  for (const page of routed) {
    if (!rows.some((row) => row.page === page))
      found.push(`${page}: routed, but no row`);
  }
  for (const row of rows) {
    if (!routed.includes(row.page)) {
      found.push(`${row.page}: a row for a page the UI does not route`);
      continue;
    }
    const file = SOURCES[row.page];
    if (file === undefined) {
      found.push(`${row.page}: no source named in SOURCES`);
      continue;
    }
    const source = await Bun.file(join(UI, "app/auth", file)).text();
    if (row.described === null) {
      if (source.includes("<NotFound"))
        found.push(
          `${row.page}: shown "always", but can answer Page not found`,
        );
    } else {
      if (!source.includes(`description.${row.described}`))
        found.push(`${row.page}: its code does not read ${row.described}`);
      const pair = instances[row.described];
      if (pair === undefined) {
        found.push(`${row.page}: no instances for ${row.described}`);
      } else {
        const yes = at(await described(pair.with), row.described);
        const no = at(await described(pair.without), row.described);
        if (yes !== true)
          found.push(`${row.page}: ${row.described} is ${String(yes)} with it`);
        if (no !== false)
          found.push(
            `${row.page}: ${row.described} is ${String(no)} without it`,
          );
      }
    }
    if (
      row.hiddenBy !== null &&
      !source.includes(`config.${row.hiddenBy}`) &&
      !source.includes(`pages.${row.hiddenBy.replace(/^pages\./, "")}`)
    ) {
      found.push(`${row.page}: its code does not read ${row.hiddenBy}`);
    }
  }
  return found;
}

/* ------------------------------------------------------------------ */
step("The guide's table against the pages, the instances and the code");
const rows = await table();
show(`${rows.length} rows`);
check("the table has rows", rows.length > 0);
const now = await problems(rows);
for (const problem of now) show(problem);
checkEqual("no drift", now, []);

/* ------------------------------------------------------------------ */
step("Negative controls: the same checks catch each kind of drift");
const link = rows.find((row) => row.page === "/sign-in/link")!;
const signUp = rows.find((row) => row.page === "/sign-up")!;
const drifted: readonly (readonly [string, readonly Row[]])[] = [
  [
    "a row for a page that does not exist",
    [...rows, { page: "/sign-in/phone", described: null, hiddenBy: null }],
  ],
  ["a routed page with no row", rows.filter((row) => row !== link)],
  [
    "a condition the page does not read",
    rows.map((row) =>
      row === link ? { ...row, described: "signIn.emailCode" } : row,
    ),
  ],
  [
    "a conditional page called always",
    rows.map((row) => (row === link ? { ...row, described: null } : row)),
  ],
  [
    "a hiding option the page does not read",
    rows.map((row) =>
      row === signUp ? { ...row, hiddenBy: "pages.signIn" } : row,
    ),
  ],
];
for (const [what, table] of drifted) {
  const caught = await problems(table);
  show(what, caught);
  check(`caught: ${what}`, caught.length > 0);
}
// The instance check alone: a "with" instance missing the plugin.
const unplugged = await problems(rows, {
  ...INSTANCES,
  "signIn.magicLink": { with: options(), without: options() },
});
show("an instance without what the row names", unplugged);
check(
  "caught: an instance without what the row names",
  unplugged.some((problem) =>
    problem.includes("signIn.magicLink is false with it"),
  ),
);

summary();
