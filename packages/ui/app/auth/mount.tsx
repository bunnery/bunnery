/**
 * `@bunnery/ui/auth/mount`: the sign-in pages as a function a host page
 * calls to show them in its own layout. Bundled on its own, React inside;
 * nothing runs at load. Its types are `lib/auth/mount.ts`'s.
 */
import type { AuthMountOptions } from "../../lib/auth/mount.ts";
import type { MountedUi, MountElement } from "../../lib/kit/browser/mount.ts";
import { BUILT_IN_WIDGETS } from "./captcha/builtIn";
import { mountAuthApp } from "./mountApp";

/** See `lib/auth/mount.ts`. */
export function mountAuthUi(
  element: MountElement,
  options: AuthMountOptions,
): MountedUi {
  return mountAuthApp(element, options, BUILT_IN_WIDGETS);
}
