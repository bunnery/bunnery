/** The `security` core: @bunnery/security installed ahead of every route. */
import type { Installer } from "../installer";

/** @bunnery/security, in every app unless left out. */
export const securityCore: Installer = () => ({
  templates: ["core/security"],
  dependencies: ["@bunnery/security"],
  snippets: {
    imports: ['import { installAppSecurity } from "./security";'],
    install: ["await installAppSecurity(app);"],
  },
  packages: [
    "**@bunnery/security**: request defence, installed ahead of every route: a limit on sign-in attempts per address and the security headers on every answer (https://bunnery.kingsleyweb.net/security/).",
  ],
  layout: [
    "`src/security.ts`: the security policy, its install, and the `POST /login` route it limits.",
  ],
  rules: [
    '**Security is installed first**, in `createApp()`, before any route: a route registered ahead of it is not defended. Give a sensitive route a profile (`securityProfile("login")`) and a limit in the policy.',
  ],
});
