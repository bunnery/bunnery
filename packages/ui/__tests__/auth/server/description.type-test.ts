/**
 * `describeAuth()`'s result is assignable to the description the pages read
 * (`AuthUiConfig["description"]`): the two shapes are written in two
 * packages, and this holds them together. Checked by `bun run check`.
 */
import type { AuthUiDescription } from "@bunnery/auth/ui";
import type { AuthUiConfig } from "../../../lib/auth/browser";

type PageDescription = AuthUiConfig["description"];

declare const described: AuthUiDescription;
export const read: PageDescription = described;
declare const page: PageDescription;
export const back: AuthUiDescription = page;

// Negative control: a description of another version is not one the pages read.
declare const newer: Omit<AuthUiDescription, "version"> & { version: 2 };
// @ts-expect-error -- version 2 is not the pages' version
export const refused: PageDescription = newer;
