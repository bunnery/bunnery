/**
 * `@bunnery/ui/auth/embed`'s component: the sign-in pages rendered by a
 * host's own React 19 app. The same core as the mount (`mountApp.tsx`'s
 * {@link authAppRender}, the kit's `EmbeddedUi`), in a
 * `<div data-bun-ui="auth">` where the host places it, which `mount.css`
 * styles. No stylesheet is imported here: the host links `mount.css`.
 */
import type { AuthUiProps } from "../../lib/auth/embed.ts";
import { useState } from "react";
import { EmbeddedUi } from "../kit/embed";
import { LOCALE_LOADERS } from "./locales.gen";
import { widgetsFrom } from "./captcha/fromModule";
import { authAppRender } from "./mountApp";
import { checkAuthOptions } from "./mountOptions";

/** See `lib/auth/embed.ts`. */
export function AuthUi(props: AuthUiProps) {
  // Checked once, when it first renders, as the mount checks: the options
  // read at mount are read only then.
  const [setup] = useState(() => {
    const basePath = checkAuthOptions(props, "AuthUi");
    return {
      basePath,
      render: authAppRender(props, basePath, widgetsFrom(props.captcha)),
    };
  });
  return (
    <EmbeddedUi
      ui="auth"
      name="AuthUi"
      basePath={setup.basePath}
      options={props}
      locales={LOCALE_LOADERS}
      english={() => import("../../lib/auth/english.gen.json")}
      render={setup.render}
    />
  );
}
