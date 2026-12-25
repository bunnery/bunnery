/**
 * Every served UI takes the options of `UiServerOptions` with exactly its
 * types: a UI that declares one of them itself, with another type (wider or
 * narrower), fails here. A new served UI goes in the list. Checked by
 * `bun run check`, not `bun test`.
 */
import type { DocsUiMessageKey } from "../../../lib/docs/browser/messages.gen";
import type { DocsUiOptions } from "../../../lib/docs/types";
import type { JobsUiMessageKey } from "../../../lib/jobs/browser/messages.gen";
import type { SecurityUiMessageKey } from "../../../lib/security/browser/messages.gen";
import type { JobsUiBaseOptions } from "../../../lib/jobs/types";
import type { UiServerOptions } from "../../../lib/kit/serverOptions";
import type { SecurityUiBaseOptions } from "../../../lib/security/types";

/** `true` when `A` and `B` are the same type. */
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/** Per shared option, `true` when `Options` has it with the shared type (messages keyed by `Key`). */
type EachOption<Options, Key extends string> = {
  [K in keyof UiServerOptions<Key>]-?: K extends keyof Options
    ? Equal<Options[K], UiServerOptions<Key>[K]>
    : false;
}[keyof UiServerOptions<Key>];

/** `true` when `Options` has every shared option, each with the shared type; else `false`. */
type SharesEveryOption<Options, Key extends string> =
  false extends EachOption<Options, Key> ? false : true;

/** The UIs: each must be `true`. */
export const served: [
  SharesEveryOption<JobsUiBaseOptions, JobsUiMessageKey>,
  SharesEveryOption<SecurityUiBaseOptions, SecurityUiMessageKey>,
  SharesEveryOption<DocsUiOptions, DocsUiMessageKey>,
] = [true, true, true];

/** A UI whose `title` is narrower than the shared one. */
interface NarrowTitle extends Omit<JobsUiBaseOptions, "title"> {
  title?: "Jobs";
}
/** A UI whose `csrfHeader` drops `false`. */
interface NoCsrfFalse extends Omit<SecurityUiBaseOptions, "csrfHeader"> {
  csrfHeader?: string;
}
/** A UI without `brand`. */
type NoBrand = Omit<DocsUiOptions, "brand">;

// Negative controls: each is refused.
// @ts-expect-error a narrower `title` is not the shared option
export const narrow: SharesEveryOption<NarrowTitle, JobsUiMessageKey> = true;
// @ts-expect-error a `csrfHeader` without `false` is not the shared option
export const noFalse: SharesEveryOption<NoCsrfFalse, SecurityUiMessageKey> =
  true;
// @ts-expect-error a UI missing a shared option
export const missing: SharesEveryOption<NoBrand, DocsUiMessageKey> = true;
