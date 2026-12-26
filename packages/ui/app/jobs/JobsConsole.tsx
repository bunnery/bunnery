/**
 * `@bunnery/ui/jobs/embed`'s component (bunnery/bunnery#1225): the jobs UI
 * rendered by a host's own React 19 app. The same core as the mount
 * (`mountApp.tsx`'s {@link jobsAppRender}, the kit's `EmbeddedUi`), rendered
 * in a `<div data-bun-ui="jobs">` where the host places it, which
 * `mount.css` styles. No stylesheet is imported here: the host links
 * `mount.css`.
 */
import type { JobsConsoleProps } from "../../lib/jobs/embed.ts";
import type { JobsMountInternals } from "./mountApp";
import { useState } from "react";
import { EmbeddedUi } from "../kit/embed";
import { JOBS_SECTION_LABELS } from "./layout/sectionLabel";
import { checkHostQueryClient } from "../kit/hostQueryClient";
import { checkJobsOptions, jobsAppRender } from "./mountApp";

/** {@link JobsConsole} with the tests' internals. */
export function JobsConsoleWith({
  internals,
  ...props
}: JobsConsoleProps & {
  /** What tests pass beside a host's props. */
  internals?: JobsMountInternals;
}) {
  // Checked once, when it first renders, as the mount checks: the options
  // read at mount are read only then.
  const [setup] = useState(() => {
    const basePath = checkJobsOptions(props, "JobsConsole");
    checkHostQueryClient(props.queryClient, "JobsConsole");
    return {
      basePath,
      render: jobsAppRender(props, internals, "JobsConsole", props.queryClient),
    };
  });
  return (
    <EmbeddedUi
      ui="jobs"
      name="JobsConsole"
      basePath={setup.basePath}
      options={props}
      unauthorizedStatuses={props.unauthorized?.statuses}
      sectionLabels={JOBS_SECTION_LABELS}
      english={() => import("../../lib/jobs/english.gen.json")}
      render={setup.render}
    />
  );
}

/** See `lib/jobs/embed.ts`. */
export function JobsConsole(props: JobsConsoleProps) {
  return <JobsConsoleWith {...props} />;
}
