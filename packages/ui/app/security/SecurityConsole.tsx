/**
 * `@bunnery/ui/security/embed`'s component (bunnery/bunnery#1225): the
 * security UI rendered by a host's own React 19 app. The same core as the
 * mount (`mountApp.tsx`'s {@link securityAppRender}, the kit's
 * `EmbeddedUi`), rendered in a `<div data-bun-ui="security">` where the host
 * places it, which `mount.css` styles. No stylesheet is imported here: the
 * host links `mount.css`.
 */
import type { SecurityConsoleProps } from "../../lib/security/embed.ts";
import type { SecurityMountInternals } from "./mountApp";
import { useState } from "react";
import { EmbeddedUi } from "../kit/embed";
import { SECURITY_SECTION_LABELS } from "./layout/sectionLabel";
import { checkHostQueryClient } from "../kit/hostQueryClient";
import { checkSecurityOptions, securityAppRender } from "./mountApp";

/** {@link SecurityConsole} with the tests' internals. */
export function SecurityConsoleWith({
  internals,
  ...props
}: SecurityConsoleProps & {
  /** What tests pass beside a host's props. */
  internals?: SecurityMountInternals;
}) {
  // Checked once, when it first renders, as the mount checks: the options
  // read at mount are read only then.
  const [setup] = useState(() => {
    const basePath = checkSecurityOptions(props, "SecurityConsole");
    checkHostQueryClient(props.queryClient, "SecurityConsole");
    return {
      basePath,
      render: securityAppRender(
        props,
        internals,
        "SecurityConsole",
        props.queryClient,
      ),
    };
  });
  return (
    <EmbeddedUi
      ui="security"
      name="SecurityConsole"
      basePath={setup.basePath}
      options={props}
      unauthorizedStatuses={props.unauthorized?.statuses}
      sectionLabels={SECURITY_SECTION_LABELS}
      english={() => import("../../lib/security/english.gen.json")}
      render={setup.render}
    />
  );
}

/** See `lib/security/embed.ts`. */
export function SecurityConsole(props: SecurityConsoleProps) {
  return <SecurityConsoleWith {...props} />;
}
