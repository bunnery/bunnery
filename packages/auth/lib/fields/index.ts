/**
 * `@bunnery/auth/fields`: the app's own user fields declared once, for
 * better-auth and the sign-in pages alike. `authFields({...})` returns
 * better-auth's `additionalFields` (each with a validator enforcing every
 * rule), a plugin that names every wrong field of a sign-up or profile save
 * and checks `unique` ones, and the fields' description. Bun only.
 */
export { authFields } from "./declare";
export type { AuthFieldDeclaration, AuthFields } from "./declare";
