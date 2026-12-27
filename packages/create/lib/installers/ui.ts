/** The `ui` module: the admin consoles, on @bunnery/ui, with the sign-in pages that open them. */
import type { Installer, InstallerPart } from "../installer";
import type { Selection } from "../selection";
import { clientScripts } from "./common";

/** The generator's source in an app with the consoles: `src/documents.ts`, which leaves the admin routes out. */
const GENERATE_WITHOUT_ADMIN =
  "BUN_OPTIONS=--preload=./test/setup.ts bun-client generate --module src/documents.ts --export documents";

/** The setting naming the consoles' operators. */
export const SECURITY_OWNERS = "SECURITY_OWNERS";

/** On a @bunnery/common app: `src/admin.ts`, and a file per console, installed in `createApp()`. */
function onCommon(selection: Selection): InstallerPart {
  const security = selection.core.includes("security");
  const jobs = selection.modules.includes("jobs");
  const landing = security ? "ADMIN_PATHS.security" : "ADMIN_PATHS.jobs";
  return {
    templates: [
      "modules/ui",
      ...(security ? ["modules/ui-security"] : []),
      ...(jobs ? ["modules/ui-jobs"] : []),
    ],
    dependencies: ["@bunnery/ui"],
    scripts: clientScripts(GENERATE_WITHOUT_ADMIN),
    snippets: {
      imports: [
        'import { ADMIN_PATHS, installSignIn } from "./admin";',
        ...(security
          ? ['import { installSecurityConsole } from "./securityConsole";']
          : []),
        ...(jobs
          ? ['import { installJobsConsole } from "./jobsConsole";']
          : []),
      ],
      install: [
        `const signIn = installSignIn(app, auth, ${landing});`,
        ...(security ? ["installSecurityConsole(app, auth, signIn);"] : []),
        ...(jobs ? ["installJobsConsole(app, auth, jobs, signIn);"] : []),
      ],
      env: [`${SECURITY_OWNERS}: list.optional(),`],
    },
    env: {
      title: "Admin",
      keys: [
        {
          name: SECURITY_OWNERS,
          description: `The users who may use the admin consoles (src/admin.ts)${security ? ": they own the security console, and can give other users a role in it" : ""}. Anyone else signed in is refused.\nUnset, nobody may: every console call is answered 403. Sign up at /auth/sign-up, read your id from GET /me, put it here and restart.`,
          requirement: {
            kind: "optional-off",
            unset: "nobody may use the consoles",
          },
          values: "better-auth user ids, comma-separated",
          example: "Jx2kQ8vN3pR7sT1wY5zA9bC4dE6fG0hK",
        },
      ],
    },
    packages: [
      `**@bunnery/ui**: ${[
        ...(security ? ["the security console at `/admin/security`"] : []),
        ...(jobs ? ["the jobs console at `/admin/jobs`"] : []),
      ].join(
        " and ",
      )}, and the sign-in pages at \`/auth\` that open them (https://bunnery.kingsleyweb.net/ui/).`,
    ],
    layout: [
      "`src/admin.ts`: the admin pages' paths, the sign-in pages at `/auth`, and who may use the consoles (`SECURITY_OWNERS`).",
      "`src/documents.ts`: the routes `bun run gen:client` reads, all but the admin ones.",
      ...(security
        ? [
            "`src/securityConsole.ts`: the security console at `/admin/security`, over @bunnery/security's control plane at `/admin/security-api` (kept in memory: it starts empty on every start).",
          ]
        : []),
      ...(jobs
        ? [
            "`src/jobsConsole.ts`: the jobs console at `/admin/jobs`, over @bunnery/jobs' management API at `/admin/jobs-api`.",
          ]
        : []),
    ],
    rules: [
      "**The consoles are for the `SECURITY_OWNERS` users only**: keep that check on every console API; a console's page may be served to anyone signed in, since its API decides what they see.",
      ...(security
        ? [
            "**The security control plane lives in memory**, with keys made at start: to keep what is set up in it, give it `sqliteStore()` from `@bunnery/security/store` and two Ed25519 keys from the environment.",
          ]
        : []),
    ],
    nextSteps: [
      `Open http://127.0.0.1:3000/auth/sign-up, sign up, read your id from /me, and put it in .env as ${SECURITY_OWNERS} to open ${security ? "/admin/security" : "/admin/jobs"}.`,
    ],
  };
}

/** On a NestJS app: `src/admin/` and a module folder per console, which `AppModule` imports after auth. */
function onNest(selection: Selection): InstallerPart {
  const security = selection.core.includes("security");
  const jobs = selection.modules.includes("jobs");
  const landing = security ? "ADMIN_PATHS.security" : "ADMIN_PATHS.jobs";
  const common = onCommon(selection);
  return {
    ...common,
    templates: [
      "modules-nest/ui",
      ...(security ? ["modules-nest/ui-security"] : []),
      // With the jobs console, the jobs module publishes its events, which
      // the console shows live: its `src/jobs/jobs.module.ts` replaces the
      // jobs module's.
      ...(jobs ? ["modules-nest/ui-jobs"] : []),
    ],
    snippets: {
      imports: [
        'import { AdminModule } from "./admin/admin.module";',
        'import { ADMIN_PATHS } from "./admin/admin.service";',
        ...(security
          ? [
              'import { SecurityConsoleModule } from "./security-console/security-console.module";',
            ]
          : []),
        ...(jobs
          ? [
              'import { JobsConsoleModule } from "./jobs-console/jobs-console.module";',
            ]
          : []),
      ],
      install: [
        `AdminModule.forRoot(${landing}),`,
        ...(security ? ["SecurityConsoleModule,"] : []),
        ...(jobs ? ["JobsConsoleModule,"] : []),
      ],
      env: common.snippets?.env ?? [],
    },
    layout: [
      "`src/admin/`: `AdminModule` (global): the admin pages' paths (`ADMIN_PATHS`), the sign-in pages at `/auth` (`installSignIn`, which `AdminService` calls as the app starts), and who may use the consoles (`operatorOf`, `SECURITY_OWNERS`).",
      "`src/documents.ts`: the routes `bun run gen:client` reads, all but the admin ones.",
      ...(security
        ? [
            "`src/security-console/`: `SecurityConsoleModule`: the security console at `/admin/security`, over @bunnery/security's control plane at `/admin/security-api` (kept in memory: it starts empty on every start), put on the app by `SecurityConsoleService`.",
          ]
        : []),
      ...(jobs
        ? [
            "`src/jobs-console/`: `JobsConsoleModule`: @bunnery/jobs' management API at `/admin/jobs-api` (@bunnery/nest's `BunJobsApiModule`) and the jobs console at `/admin/jobs`, put on the app by `JobsConsoleService`.",
          ]
        : []),
    ],
    rules: [
      "**The consoles are for the `SECURITY_OWNERS` users only**: keep that check (`operatorOf`) on every console API; a console's page may be served to anyone signed in, since its API decides what they see. The consoles' routes are mounted on the app's router, below Nest's pipeline: Nest's guards, pipes and filters do not run for them.",
      ...(security
        ? [
            "**The security control plane lives in memory**, with keys made at start: to keep what is set up in it, give it `sqliteStore()` from `@bunnery/security/store` and two Ed25519 keys from the environment (`src/security-console/security-console.service.ts`).",
          ]
        : []),
    ],
  };
}

/** @bunnery/ui: the sign-in pages at `/auth`, the security console (with security) and the jobs console (with jobs). */
export const uiModule: Installer = (selection) =>
  selection.base === "nest" ? onNest(selection) : onCommon(selection);
