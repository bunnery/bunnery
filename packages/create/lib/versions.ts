/**
 * The versions a new app's `package.json` names for packages outside
 * bunnery. Each `@bunnery/*` package gets this package's own version, as
 * `^<version>`, since bunnery releases every package together.
 *
 * Each range is one the bunnery packages' peer ranges accept, and the one
 * the scaffold's tests install.
 */
export const THIRD_PARTY = {
  /** Bun's types, for `bun run typecheck`; the app needs Bun 1.5.0 or later. */
  "@types/bun": "^1.5.0",
  /** The auth module's sign-in and sessions; @bunnery/auth's peer range is `>=1.7.8 <2`. */
  "better-auth": "^1.7.27",
  /** The schemas of the routes and the settings. */
  zod: "^4.6.1",
  /** NestJS, on the `nest` base: the decorators and the application. */
  "@nestjs/common": "^12.4.2",
  /** NestJS's core, on the `nest` base: the module system and the factory. */
  "@nestjs/core": "^12.4.2",
  /** The decorator metadata NestJS reads, on the `nest` base. */
  "reflect-metadata": "^0.2.2",
  /** The observables NestJS is built on, on the `nest` base. */
  rxjs: "^7.8.1",
} as const satisfies Record<string, string>;

/** A package outside bunnery that an app can depend on. */
export type ThirdPartyName = keyof typeof THIRD_PARTY;

/** The Bun a new app needs: `bun lint` and `bun fmt` arrived in 1.4.4, and 1.5.0 is the floor bunnery is developed on. */
export const APP_BUN_FLOOR = ">=1.5.0";
