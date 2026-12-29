/**
 * The sign-in pages inside a mount or the embed, once their configuration
 * is known: read from `configUrl` first, under a skeleton, with a retry
 * when it fails.
 */
import type { AuthUiConfig } from "../../lib/auth/browser/config.ts";
import type { AuthMountOptions } from "../../lib/auth/mount.ts";
import type { MountSetup } from "../kit/mount";
import type { AuthApiOptions } from "./api/client";
import type { CaptchaWidgets } from "./captcha/gate";
import { useMemo } from "react";
import { Button } from "../kit/components/Button";
import { useText } from "../kit/i18n/context";
import { createAuthApi } from "./api/client";
import { createCaptchaGate } from "./captcha/gate";
import { App } from "./App";
import { PageLoading } from "./frame/PageLoading";
import { loadAuthConfig, mountedConfig, mountLeave } from "./mountOptions";
import { frameText } from "./text/frame";
import { useCall } from "./useCall";

/** Props of {@link MountedPages}. */
export interface MountedPagesProps {
  /** The host's options. */
  options: AuthMountOptions;
  /** Where the pages route. */
  basePath: string;
  /** The shell to draw. */
  shell: AuthUiConfig["shell"];
  /** The mount's transport. */
  client: AuthApiOptions;
  /** Where the CAPTCHA widgets come from; unset, none is drawn. */
  widgets?: CaptchaWidgets;
  /** The router's history. */
  history: Parameters<MountSetup["render"]>[0]["history"];
}

/** The pages once the configuration is known: read from `configUrl` first (a skeleton, then a retry if it fails). */
export function MountedPages({
  options,
  basePath,
  shell,
  client,
  widgets,
  history,
}: MountedPagesProps) {
  const t = useText(frameText);
  const served = useCall(
    async (signal) => loadAuthConfig(options, client, signal),
    { immediate: [] },
  );
  const ready = served.state.status === "done" ? served.state.data : null;
  const value = useMemo(() => {
    if (ready === null) return null;
    const config = mountedConfig(ready, options, basePath, shell);
    const captcha = createCaptchaGate(config, widgets, client.fetch);
    return {
      config,
      api: createAuthApi(config, { ...client, fetch: captcha.fetch }),
      captcha,
      leave: mountLeave(options),
      ...(client.fetch === undefined ? {} : { fetch: client.fetch }),
    };
  }, [ready, options, basePath, shell, client, widgets]);

  if (served.state.status === "failed") {
    return (
      <div className="auth-page">
        <main className="auth-main">
          <section className="auth-card">
            <h1 className="auth-title">{t("configFailedTitle")}</h1>
            <p className="auth-intro">{t("configFailedBody")}</p>
            <Button
              variant="primary"
              className="auth-submit"
              onClick={() => void served.run()}
            >
              {t("tryAgain")}
            </Button>
          </section>
        </main>
      </div>
    );
  }
  if (value === null) {
    return (
      <div className="auth-page">
        <main className="auth-main">
          <PageLoading />
        </main>
      </div>
    );
  }
  return (
    <App
      value={value}
      history={history}
      embedded
    />
  );
}
