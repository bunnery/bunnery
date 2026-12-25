/**
 * The step-up notice as the first load carries it: a few lines that load
 * the notice's own code ({@link StepUpNotice}, with the kit's `Dialog`)
 * once the app has drawn, so the first screen never waits for a dialog that
 * opens only when an action needs the operator to confirm it's them.
 *
 * Its code starts loading as the app mounts, so it is ready long before an
 * action can ask for a step-up; should that load fail (the network dropped),
 * it is tried again when a step-up prompt comes up. Until it has loaded,
 * nothing is drawn, as the notice itself draws nothing without a prompt.
 */
import type { StepUpNoticeProps } from "./StepUpNotice";
import type { ComponentType } from "react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { stepUpPrompt, watchStepUp } from "../stepUpState";

/** The notice, once its code has loaded. */
let loaded: ComponentType<StepUpNoticeProps> | undefined;
/** Its code loading, shared by every caller; cleared when the load fails, so the next call tries again. */
let loading: Promise<ComponentType<StepUpNoticeProps>> | undefined;

/** Loads the notice's code, once. */
function loadNotice(): Promise<ComponentType<StepUpNoticeProps>> {
  loading ??= import("./StepUpNotice").then(
    (module) => (loaded = module.StepUpNotice),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/** Whether a step-up prompt is up. */
function prompted(): boolean {
  return stepUpPrompt() !== null;
}

/** See the module's description; takes {@link StepUpNotice}'s props. */
export function StepUpNoticeOnDemand(props: StepUpNoticeProps) {
  const [Notice, setNotice] = useState(() => loaded);
  // Read so that a prompt coming up retries a load that failed.
  const waiting = useSyncExternalStore(watchStepUp, prompted, () => false);
  useEffect(() => {
    if (Notice !== undefined) return;
    let live = true;
    loadNotice().then(
      (component) => {
        if (live) setNotice(() => component);
      },
      () => {
        // Tried again with the next prompt.
      },
    );
    return () => {
      live = false;
    };
  }, [Notice, waiting]);
  return Notice === undefined ? null : <Notice {...props} />;
}
