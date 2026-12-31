/**
 * The manual ban form (ui.md §4.2): a subject (an address or range, an
 * account id the operator types — keyed by the control plane, shown back
 * once — or an account key the API reported), the scope, the action, how
 * long (24 h by default, or permanent) and why. It warns when the subject
 * holds the operator's own address.
 *
 * Pre-filled from a URL (the contract U2's top offenders and the events
 * drawer link to): `/bans/new?scope=…&ip=…` | `&userHash=…` |
 * `&apiKeyHash=…`, with optional `action`, `duration` and `reason`. One
 * subject parameter; a bad value opens the form with that field empty and
 * flagged; nothing is sent until the operator confirms.
 */
import type { ReactNode } from "react";
import type { BanDto } from "./banQueries";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { Field } from "../../../kit/components/Field";
import { PageHeader } from "../../../kit/components/PageHeader";
import { TextInput } from "../../../kit/components/inputs";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { covers } from "../../components/addresses";
import { Subject } from "../../components/Subject";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { useMe } from "../../meta/me";
import { Link } from "../../router";
import { useLocation } from "../../routing";
import { scopeLabel } from "../../scope/scope";
import { NoAccess } from "../NoAccess";
import type { SubjectField } from "./banForm";
import {
  DURATIONS,
  FIELD_LABELS,
  SUBJECT_FIELDS,
  FIELD_PLACEHOLDERS,
  prefillOf,
  validSubject,
} from "./banForm";
import { BAN_FORM_TEXT, BAN_NEW_TEXT } from "./banNewText";
import { oneOf } from "../../json";

/** What a ban can do, in the select's order. */
const BAN_ACTIONS = ["ban", "challenge", "captcha"] as const;

/** Props of {@link BanNew}. */
export interface BanNewProps {
  /** The scope on screen: where the ban applies. */
  scope: string;
}

/** Each duration's label: its message's key. */
const DURATION_KEYS = {
  "1h": "duration1h",
  "24h": "duration24h",
  "7d": "duration7d",
  "30d": "duration30d",
  permanent: "durationPermanent",
} as const satisfies Record<
  (typeof DURATIONS)[number],
  keyof typeof BAN_NEW_TEXT.messages
>;

/** A value in a sentence, as code. */
function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** A tag that renders `node` in its place, whatever the message tags. */
function nodeTag(node: ReactNode): () => ReactNode {
  return () => node;
}

/** See the module's description. */
export function BanNew({ scope }: BanNewProps) {
  const t = useText(BAN_NEW_TEXT);
  const fieldText = useText(BAN_FORM_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const me = useMe();
  const canWrite = useCan("bans:write");
  const { search } = useLocation();
  const [initial] = useState(() => prefillOf(search));
  const [field, setField] = useState<SubjectField>(initial.field);
  const [value, setValue] = useState(initial.value);
  const [action, setAction] = useState<"ban" | "challenge" | "captcha">(
    initial.action,
  );
  const [duration, setDuration] = useState(initial.duration);
  const [reason, setReason] = useState(initial.reason);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    initial.flagged ? t("linkedInvalid") : null,
  );
  const [created, setCreated] = useState<BanDto | null>(null);
  if (!canWrite)
    return (
      <NoAccess
        section={t("section")}
        scope={scope}
        needs="bans:write"
      />
    );
  const myAddress = typeof me.address === "string" ? me.address : null;
  const ownAddress =
    field === "ip" &&
    myAddress !== null &&
    validSubject("ip", value) &&
    covers(value, myAddress);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const ban = await dataOf(
        client.post("/bans", {
          body: {
            scope,
            [field]: value.trim(),
            action,
            reason: reason.trim(),
            duration: duration === "permanent" ? null : duration,
          },
        }),
      );
      setCreated(ban);
      setValue("");
      await queryClient.invalidateQueries({ queryKey: ["bansList"] });
    } catch (failure) {
      setError(
        isApiError(failure)
          ? (failure.detail ?? failure.title)
          : t("notWritten"),
      );
    } finally {
      setBusy(false);
    }
  };
  if (created !== null) {
    const typed = created.entered?.user ?? created.entered?.apiKey;
    return (
      <div
        className="screen"
        data-testid="ban-created"
      >
        <PageHeader
          breadcrumb={[
            <Link
              key="bans"
              to={`/bans?scope=${encodeURIComponent(scope)}`}
            >
              {t("bans")}
            </Link>,
          ]}
          title={t("written")}
        />
        <p>
          {t.rich("bannedOn", {
            subject: nodeTag(
              <Subject
                kind={created.subject.type}
                value={created.subject.value}
              />,
            ),
            scope: scopeLabel(created.scope),
          })}
        </p>
        {typed === undefined ? null : (
          <p
            role="note"
            data-testid="ban-entered"
          >
            {t.rich("entered", {
              typed,
              key: created.subject.value,
              code: codeTag,
            })}
          </p>
        )}
        <p>
          <Link
            to={`/bans/${encodeURIComponent(created.id)}?scope=${encodeURIComponent(scope)}`}
          >
            {t("open")}
          </Link>
          {" · "}
          <Link to={`/bans?scope=${encodeURIComponent(scope)}`}>
            {t("back")}
          </Link>
        </p>
      </div>
    );
  }
  const valid = validSubject(field, value) && reason.trim() !== "";
  return (
    <form
      className="screen ban-form"
      data-testid="ban-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="bans"
            to={`/bans?scope=${encodeURIComponent(scope)}`}
          >
            {t("bans")}
          </Link>,
        ]}
        title={t("title", { scope: scopeLabel(scope) })}
      />
      <Card title={t("card")}>
        <div className="form-grid">
          <Field label={t("subject")}>
            {(control) => (
              <select
                data-always-set
                {...control}
                className="input input--md"
                value={field}
                data-testid="ban-field"
                onChange={(event) => {
                  const next = oneOf(SUBJECT_FIELDS, event.target.value);
                  if (next === undefined) return;
                  setField(next);
                  setValue("");
                }}
              >
                {SUBJECT_FIELDS.map((name) => (
                  <option
                    key={name}
                    value={name}
                  >
                    {fieldText(FIELD_LABELS[name])}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={fieldText(FIELD_LABELS[field])}
            required
            error={
              value !== "" && !validSubject(field, value)
                ? t("invalid")
                : undefined
            }
          >
            <TextInput
              placeholder={fieldText(FIELD_PLACEHOLDERS[field])}
              value={value}
              onChange={setValue}
              data-testid="ban-value"
            />
          </Field>
          {ownAddress ? (
            <p
              role="alert"
              className="warning form-grid-wide"
              data-testid="ban-own-address"
            >
              {t("ownAddress", {
                address: myAddress ?? "",
                scope: scopeLabel(scope),
              })}
            </p>
          ) : null}
          <Field label={t("action")}>
            {(control) => (
              <select
                data-always-set
                {...control}
                className="input input--md"
                value={action}
                data-testid="ban-action"
                onChange={(e) => {
                  const next = oneOf(BAN_ACTIONS, e.target.value);
                  if (next !== undefined) setAction(next);
                }}
              >
                <option value="ban">{t("ban")}</option>
                <option value="challenge">{t("challenge")}</option>
                <option value="captcha">{t("captcha")}</option>
              </select>
            )}
          </Field>
          <Field label={t("howLong")}>
            {(control) => (
              <select
                data-always-set
                {...control}
                className="input input--md"
                value={duration}
                data-testid="ban-duration"
                onChange={(e) => {
                  const next = oneOf(DURATIONS, e.target.value);
                  if (next !== undefined) setDuration(next);
                }}
              >
                {DURATIONS.map((option) => (
                  <option
                    key={option}
                    value={option}
                  >
                    {t(DURATION_KEYS[option])}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={t("reason")}
            required
            className="form-grid-wide"
          >
            <TextInput
              placeholder={t("reasonPlaceholder")}
              value={reason}
              onChange={setReason}
              data-testid="ban-reason"
              maxLength={500}
            />
          </Field>
        </div>
      </Card>
      <div className="action-bar">
        {error === null ? null : (
          <p
            role="alert"
            data-testid="ban-error"
          >
            {error}
          </p>
        )}
        <div className="action-bar-actions">
          <Button
            type="submit"
            variant="primary"
            disabled={!valid || busy}
            data-testid="ban-submit"
          >
            {t("submit")}
          </Button>
        </div>
      </div>
    </form>
  );
}
