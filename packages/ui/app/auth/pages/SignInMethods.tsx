/**
 * The ways to sign in besides a password, under the sign-in form (or alone,
 * when the app has no password sign-in): another service ("Continue with
 * GitHub", better-auth's `/sign-in/social`, which serves generic OAuth's
 * providers too), a passkey (only where the browser has passkeys), and links
 * to the pages that e-mail a sign-in link or code. The way this browser last
 * signed in is marked "Last used".
 */
import type { JsonObject } from "@bunnery/contract";
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { Divider } from "../../kit/components/Divider";
import { ProviderButton } from "../../kit/components/ProviderButton";
import { providerText } from "../../kit/components/text";
import { useText } from "../../kit/i18n/context";
import {
  credentialToJSON,
  passkeysSupported,
  requestOptionsFromJSON,
} from "../../kit/webauthn";
import { isPublicKeyCredential } from "../form-helpers";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert } from "../form";
import { readLastMethod } from "../lastMethod";
import { Link } from "../router";
import { useRequest } from "../request";
import { methodsText } from "../text/passwordless";

/** Props of {@link SignInMethods}. */
export interface SignInMethodsProps {
  /** Whether a password form sits above, so a rule with "or" divides the two. */
  divided: boolean;
}

/** See the module comment. */
export function SignInMethods({ divided }: SignInMethodsProps) {
  const { config, api } = useAuth();
  const { signIn } = config.description;
  const flow = useFlow();
  const t = useText(methodsText);
  const [last] = useState(() => readLastMethod(signIn.lastMethodCookie));
  const [leaving, setLeaving] = useState<string | null>(null);
  const [passkeyFailed, setPasskeyFailed] = useState<
    "cancelled" | "unsupported" | null
  >(null);
  const passkey = signIn.passkey && passkeysSupported();

  const social = useRequest((signal, provider: string) =>
    api.post("/sign-in/social", {
      body: {
        provider,
        callbackURL: new URL(flow.target, location.origin).href,
        errorCallbackURL: flow.absolute("/error"),
        disableRedirect: true,
      },
      signal,
    }),
  );
  const options = useRequest((signal) =>
    api.get("/passkey/generate-authenticate-options", { signal }),
  );
  const verify = useRequest((signal, response: JsonObject) =>
    api.post("/passkey/verify-authentication", {
      body: { response },
      signal,
    }),
  );

  const choices =
    signIn.social.length > 0 || passkey || signIn.magicLink || signIn.emailCode;
  if (!choices) return null;

  const withPasskey = async () => {
    setPasskeyFailed(null);
    const json = await options.send();
    if (json === undefined) return;
    let credential: Credential | null;
    try {
      credential = await navigator.credentials.get({
        publicKey: requestOptionsFromJSON(json),
      });
    } catch (error) {
      setPasskeyFailed(
        error instanceof DOMException && error.name === "NotSupportedError"
          ? "unsupported"
          : "cancelled",
      );
      return;
    }
    if (credential === null || !isPublicKeyCredential(credential)) {
      setPasskeyFailed("cancelled");
      return;
    }
    const answer = await verify.send(credentialToJSON(credential));
    if (answer !== undefined) flow.leave(flow.target);
  };

  const busy = social.busy || options.busy || verify.busy || leaving !== null;

  return (
    <section
      className="auth-methods"
      aria-label={t("label")}
    >
      {divided && <Divider />}
      <FormAlert
        problem={social.problem ?? options.problem ?? verify.problem}
        message={
          passkeyFailed === null
            ? undefined
            : passkeyFailed === "unsupported"
              ? t("passkeyUnsupported")
              : t("passkeyCancelled")
        }
      />
      {leaving !== null && (
        <p
          className="visually-hidden"
          role="status"
        >
          {t("leaving", { provider: leaving })}
        </p>
      )}
      <div className="auth-actions">
        {signIn.social.map((provider) => (
          <ProviderButton
            key={provider.id}
            provider={provider.name}
            lastUsed={last === provider.id}
            busy={social.busy && leaving === provider.name}
            disabled={busy}
            onClick={async () => {
              setLeaving(provider.name);
              const answer = await social.send(provider.id);
              if (answer?.url === undefined) {
                setLeaving(null);
                return;
              }
              window.location.assign(answer.url);
            }}
          />
        ))}
        {passkey && (
          <Button
            className="auth-submit"
            disabled={busy}
            aria-busy={options.busy || verify.busy || undefined}
            onClick={() => void withPasskey()}
          >
            <span>{t("passkey")}</span>
            {last === "passkey" && <LastUsed />}
          </Button>
        )}
        {signIn.magicLink && (
          <Link
            to={flow.withReturn("/sign-in/link")}
            className="btn btn-secondary auth-submit"
          >
            <span>{t("magicLink")}</span>
            {last === "magic-link" && <LastUsed />}
          </Link>
        )}
        {signIn.emailCode && (
          <Link
            to={flow.withReturn("/sign-in/code")}
            className="btn btn-secondary auth-submit"
          >
            <span>{t("emailCode")}</span>
            {last === "email-otp" && <LastUsed />}
          </Link>
        )}
      </div>
    </section>
  );
}

/** The "Last used" badge, as the provider buttons draw it. */
function LastUsed() {
  const t = useText(providerText);
  return <span className="provider-button-last">{t("lastUsed")}</span>;
}
