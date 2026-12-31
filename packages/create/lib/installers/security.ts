/** The `security` core: @bunnery/security installed ahead of every route. */
import type { Installer, InstallerPart } from "../installer";
import type { Selection } from "../selection";

/** The package line, the same on every base. */
const PACKAGES = [
  "**@bunnery/security**: request defence, installed ahead of every route: a limit on sign-in attempts per address and the security headers on every answer (https://bunnery.kingsleyweb.net/security/).",
];

/** The options better-auth takes where @bunnery/security limits its sign-ins, which `where` holds. */
function authOptions(where: string): string[] {
  return [
    `// @bunnery/security limits the sign-ins (${where}), so better-auth's`,
    "// own limiter is off and an attempt is counted by one rule.",
    "rateLimit: { enabled: false },",
  ];
}

/** On a @bunnery/common app: `src/security.ts`, installed first in `createApp()`. */
function onCommon(selection: Selection): InstallerPart {
  // With auth, the policy limits better-auth's sign-in in place of the stub.
  const auth = selection.modules.includes("auth");
  return {
    templates: auth
      ? ["core/security", "core/security-auth"]
      : ["core/security"],
    dependencies: ["@bunnery/security"],
    snippets: {
      imports: ['import { installAppSecurity } from "./security";'],
      install: [
        auth
          ? "await installAppSecurity(app, auth);"
          : "await installAppSecurity(app);",
      ],
      "auth-options": auth ? authOptions("src/security.ts") : [],
    },
    packages: PACKAGES,
    layout: [
      auth
        ? "`src/security.ts`: the security policy and its install, which marks better-auth's sign-in routes as the ones it limits."
        : "`src/security.ts`: the security policy, its install, and the `POST /login` route it limits.",
    ],
    rules: [
      '**Security is installed first**, in `createApp()`, before any route: a route registered ahead of it is not defended. Give a sensitive route a profile (`securityProfile("login")`) and a limit in the policy.',
    ],
  };
}

/** On a NestJS app: @bunnery/nest's `SecurityModule`, in `AppSecurityModule`. */
function onNest(selection: Selection): InstallerPart {
  // With auth, the policy limits better-auth's sign-in in place of the stub.
  const auth = selection.modules.includes("auth");
  return {
    templates: [auth ? "core/security-auth-nest" : "core/security-nest"],
    dependencies: ["@bunnery/security"],
    snippets: {
      imports: [
        'import { AppSecurityModule } from "./security/security.module";',
      ],
      install: ["AppSecurityModule,"],
      "auth-options": auth ? authOptions("src/security/") : [],
    },
    packages: PACKAGES,
    layout: [
      auth
        ? "`src/security/`: `AppSecurityModule`, the security policy on @bunnery/nest's `SecurityModule`, and `SignInProfilesService`, which marks better-auth's sign-in routes as the ones it limits."
        : "`src/security/`: `AppSecurityModule`, the security policy on @bunnery/nest's `SecurityModule`, and the `POST /login` route it limits.",
    ],
    rules: [
      '**Security runs ahead of every route**: `SecurityModule` answers what it refuses before Nest\'s guards, and its guard is global. Give a sensitive route a profile (`@SecurityProfile("login")`) and a limit in the policy (`src/security/security.module.ts`).',
    ],
  };
}

/** @bunnery/security, in every app unless left out. */
export const securityCore: Installer = (selection) =>
  selection.base === "nest" ? onNest(selection) : onCommon(selection);
