/**
 * The sign-in pages' mount (`./mount.tsx`) and host-React embed
 * (`./embed.ts`): the options checked, the configuration (given, or read
 * from `authUi()`'s `config.json`), and one app tree
 * ({@link authAppRender}) that the kit's `mountUi` renders for the mount and
 * its `EmbeddedUi` for the embed, so the two cannot drift. Leaving the pages
 * (signed in, signed out) goes to the host's `onSignedIn`/`onSignedOut` when
 * it gave them, else to a page load.
 */
import type { MountSetup } from "../kit/mount";
import type { CaptchaWidgets } from "./captcha/gate";
import type { AuthMountOptions } from "../../lib/auth/mount.ts";
import type { MountedUi, MountElement } from "../../lib/kit/browser/mount.ts";
import { mountUi } from "../kit/mount";
import { LOCALE_LOADERS } from "./locales.gen";
import { MountedPages } from "./MountedPages";
import { authClient, checkAuthOptions } from "./mountOptions";

/** The pages' tree for a host's options: what the mount and the embed both render. */
export function authAppRender(
  options: AuthMountOptions,
  basePath: string,
  widgets?: CaptchaWidgets,
): MountSetup["render"] {
  return ({ fetch, history, shell }) => {
    const client = authClient(fetch, options.credentials);
    return {
      node: (
        <MountedPages
          options={options}
          basePath={basePath}
          shell={shell}
          client={client}
          widgets={widgets}
          history={history}
        />
      ),
    };
  };
}

/** {@link mountAuthUi}'s body. */
export function mountAuthApp(
  element: MountElement,
  options: AuthMountOptions,
  widgets?: CaptchaWidgets,
): MountedUi {
  const basePath = checkAuthOptions(options, "mountAuthUi");
  return mountUi({
    ui: "auth",
    locales: LOCALE_LOADERS,
    english: () => import("../../lib/auth/english.gen.json"),
    element,
    basePath,
    options,
    render: authAppRender(options, basePath, widgets),
  });
}
