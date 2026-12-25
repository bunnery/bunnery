/**
 * Sign in with a link sent by e-mail (better-auth's `magic-link` plugin):
 * the address, then the check-your-inbox page, worded alike whether or not
 * the address has an account. The link is better-auth's own; it signs the
 * person in and lands on where they were going, or on the error page when
 * it has expired.
 */
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { useText } from "../../kit/i18n/context";
import { useNavigate } from "../../kit/routing";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong, isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { useRequest, useWait } from "../request";
import { fieldText } from "../text/fields";
import { magicLinkText } from "../text/passwordless";
import { NotFound } from "./NotFound";

/** See the module comment. */
export function MagicLink() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const navigate = useNavigate();
  const t = useText(magicLinkText);
  const f = useText(fieldText);
  const [email, setEmail] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null);
  const request = useRequest((signal, to: string) =>
    api.post("/sign-in/magic-link", {
      body: {
        email: to,
        callbackURL: new URL(flow.target, location.origin).href,
        errorCallbackURL: flow.absolute("/error"),
      },
      signal,
    }),
  );
  const wait = useWait(request.problem);

  if (!config.description.signIn.magicLink) return <NotFound />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const to = email.trim();
    const problem =
      to === ""
        ? f("emailRequired")
        : isEmail(to)
          ? undefined
          : f("emailInvalid");
    setWrong(problem);
    if (problem !== undefined) {
      focusFirstWrong(form.current, ["email"]);
      return;
    }
    const answer = await request.send(to);
    if (answer === undefined) return;
    navigate(
      flow.withReturn("/check-email", { reason: "magic-link", email: to }),
    );
  };

  return (
    <Page
      title={t("title")}
      intro={t("intro")}
      below={
        <p>
          <Link to={flow.withReturn("/sign-in")}>{t("back")}</Link>
        </p>
      }
    >
      <FormAlert problem={request.problem} />
      <form
        ref={form}
        noValidate
        onSubmit={onSubmit}
      >
        <Field
          label={f("emailLabel")}
          error={wrong}
          required
        >
          <TextInput
            name="email"
            type="email"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={f("emailPlaceholder")}
            value={email}
            disabled={request.busy}
            onChange={setEmail}
          />
        </Field>
        <SubmitButton
          busy={request.busy}
          wait={wait}
        >
          {t("submit")}
        </SubmitButton>
      </form>
    </Page>
  );
}
