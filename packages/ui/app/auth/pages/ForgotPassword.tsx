/**
 * Ask for a reset link. Whatever the answer for the address, the next page
 * says the same thing, so the page never says whether an account uses it.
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
import { useRequest, useWait } from "../request";
import { focusFirstWrong, isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { linkTo } from "../links";
import { fieldText } from "../text/fields";
import { forgotText } from "../text/pages";

/** See the module comment. */
export function ForgotPassword() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const navigate = useNavigate();
  const t = useText(forgotText);
  const f = useText(fieldText);
  const [email, setEmail] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const form = useRef<HTMLFormElement>(null);
  const request = useRequest((signal, to: string) =>
    api.post("/request-password-reset", {
      body: {
        email: to,
        redirectTo: flow.absolute(flow.withReturn("/reset-password")),
      },
      signal,
    }),
  );
  const wait = useWait(request.problem);
  const below = (
    <p>
      {t.rich("backToSignIn", {
        link: linkTo(flow.withReturn("/sign-in")),
      })}
    </p>
  );

  if (!config.description.password.reset || !config.pages.forgotPassword) {
    return (
      <Page
        title={t("unavailableTitle")}
        intro={t("unavailableBody")}
        below={below}
      />
    );
  }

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
    navigate(flow.withReturn("/check-email", { reason: "reset", email: to }));
  };

  return (
    <Page
      title={t("title")}
      intro={t("intro")}
      below={below}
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
