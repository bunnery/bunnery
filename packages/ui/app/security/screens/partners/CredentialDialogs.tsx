/**
 * The credential actions of a partner client's page, each a dialog:
 * issue a secret (a client secret or an HMAC signing secret, a step-up,
 * shown once by the page), register a public key (a JWK or a PEM, for
 * sign-in assertions or for signing), register a certificate (read first
 * to show its thumbprint, subject, issuer and dates), each with how long
 * the current credentials stay live (1, 7 or 30 days) and a reason for the
 * audit log. The checks are the API's.
 */
import type { PartnerClientDto } from "./partnerModel";
import type { Routes } from "../../api/routes.gen";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Dialog } from "../../../kit/components/Dialog";
import { Field } from "../../../kit/components/Field";
import { Select, TextInput } from "../../../kit/components/inputs";
import { useText } from "../../../kit/i18n/context";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { useSecurityClient } from "../../context";
import { withStepUp } from "../../stepUp";
import { oneOf } from "../../json";
import {
  isKeyId,
  JWK_EXAMPLE,
  MAX_PEM,
  OVERLAP_DAYS,
  parseJwk,
  PEM_EXAMPLE,
  pemProblem,
  signingCredentials,
  signInCredentials,
} from "./partnerModel";
import { PARTNERS_CLIENT_TEXT } from "./text";

/** A secret just issued, for the page to show once. */
export interface Issued {
  /** Its key id. */
  readonly keyId: string;
  /** The secret. */
  readonly secret: string;
  /** What it is for. */
  readonly use: "client" | "signing";
}

/** Which dialog is open. */
export type CredentialAction =
  | { readonly kind: "secret"; readonly use: "client" | "signing" }
  | { readonly kind: "key"; readonly use: "assertion" | "signing" }
  | { readonly kind: "certificate" };

/** Props of {@link CredentialDialog}. */
export interface CredentialDialogProps {
  /** The client. */
  client: PartnerClientDto;
  /** The open dialog, or `null`. */
  action: CredentialAction | null;
  /** Closes it. */
  onClose: () => void;
  /** Called with a secret issued. */
  onIssued: (issued: Issued) => void;
  /** Called with a key or certificate registered. */
  onRegistered: (keyId: string) => void;
}

/** The overlap choice: `""` until chosen. */
type Overlap = "" | `${(typeof OVERLAP_DAYS)[number]}`;

/** The key id `after` holds that `before` did not: the credential just registered. */
function addedKeyId(before: PartnerClientDto, after: PartnerClientDto): string {
  const known = new Set(
    [...signInCredentials(before), ...signingCredentials(before)].map(
      (credential) => credential.keyId,
    ),
  );
  return (
    [...signInCredentials(after), ...signingCredentials(after)].find(
      (credential) => !known.has(credential.keyId),
    )?.keyId ?? ""
  );
}

/** The text of an API refusal. */
function readReason(error: unknown): string {
  return isApiError(error)
    ? (error.issues[0]?.message ?? error.detail ?? error.title)
    : String(error);
}

/** See the module's description. */
export function CredentialDialog({
  client,
  action,
  onClose,
  onIssued,
  onRegistered,
}: CredentialDialogProps) {
  const t = useText(PARTNERS_CLIENT_TEXT);
  return (
    <Dialog
      open={action !== null}
      onClose={onClose}
      title={
        action === null
          ? ""
          : action.kind === "secret"
            ? t("issueTitle", { use: action.use })
            : action.kind === "key"
              ? t("keyTitle", { use: action.use })
              : t("registerCertificate")
      }
      {...(action?.kind === "secret" ? { description: t("issueBody") } : {})}
    >
      {action === null ? null : (
        <CredentialForm
          // A new dialog starts its form again.
          key={`${action.kind} ${"use" in action ? action.use : ""}`}
          client={client}
          action={action}
          onClose={onClose}
          onIssued={onIssued}
          onRegistered={onRegistered}
        />
      )}
    </Dialog>
  );
}

/** The fields and the submit of one action. */
function CredentialForm({
  client,
  action,
  onClose,
  onIssued,
  onRegistered,
}: CredentialDialogProps & { action: CredentialAction }) {
  const t = useText(PARTNERS_CLIENT_TEXT);
  const { client: api } = useSecurityClient();
  const [pem, setPem] = useState("");
  const [keyId, setKeyId] = useState("");
  const [overlap, setOverlap] = useState<Overlap>("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  // Reading a certificate checks the field alone, before anything is sent.
  const [triedPem, setTriedPem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [preview, setPreview] = useState<
    Routes["POST /partners/certificates/thumbprint"]["responses"][200] | null
  >(null);
  const [previewing, setPreviewing] = useState(false);
  const takesPem = action.kind !== "secret";
  const pemText = pem.trim();
  const pemKind = action.kind === "key" ? "key" : "certificate";
  const pemIssue = takesPem ? pemProblem(pemKind, pemText) : undefined;
  const problems = {
    pem:
      pemIssue === undefined
        ? undefined
        : pemIssue === "tooLong"
          ? t("pemTooLong", { max: MAX_PEM })
          : pemIssue === "private"
            ? t("pemPrivate")
            : pemKind === "key"
              ? t(pemIssue === "required" ? "keyRequired" : "keyInvalid")
              : t(
                  pemIssue === "required"
                    ? "certificateRequired"
                    : "certificateInvalid",
                ),
    keyId: keyId !== "" && !isKeyId(keyId) ? t("keyIdInvalid") : undefined,
    overlap: overlap === "" ? t("overlapRequired") : undefined,
    reason:
      reason.trim() === "" || reason.trim().length > 500
        ? t("reasonRequired")
        : undefined,
  };
  const shown = (field: keyof typeof problems) =>
    tried || (field === "pem" && triedPem) ? problems[field] : undefined;
  const id = client.id;
  const submit = async () => {
    setTried(true);
    setFailure(null);
    if (Object.values(problems).some((problem) => problem !== undefined)) {
      return;
    }
    const days = oneOf(OVERLAP_DAYS, Number(overlap));
    if (days === undefined) return;
    const common = {
      overlapDays: days,
      reason: reason.trim(),
      ...(keyId === "" ? {} : { keyId }),
    };
    setBusy(true);
    try {
      if (action.kind === "secret") {
        const answer = await withStepUp(() =>
          dataOf(
            api.post("/partners/clients/:id/secrets", {
              params: { id },
              body: {
                use: action.use,
                overlapDays: days,
                reason: reason.trim(),
              },
            }),
          ),
        );
        onIssued({
          keyId: answer.keyId,
          secret: answer.secret,
          use: answer.use,
        });
      } else if (action.kind === "key") {
        const jwk = parseJwk(pemText);
        const answer = await dataOf(
          api.post("/partners/clients/:id/keys", {
            params: { id },
            body: {
              use: action.use,
              ...(typeof jwk === "object" ? { jwk } : { pem: pemText }),
              ...common,
            },
          }),
        );
        onRegistered(addedKeyId(client, answer));
      } else {
        const answer = await dataOf(
          api.post("/partners/clients/:id/certificates", {
            params: { id },
            body: { pem: pemText, ...common },
          }),
        );
        onRegistered(addedKeyId(client, answer));
      }
    } catch (error) {
      setFailure(t("failed", { reason: readReason(error) }));
    } finally {
      setBusy(false);
    }
  };
  const read = async () => {
    setPreview(null);
    setFailure(null);
    setTriedPem(true);
    if (problems.pem !== undefined) return;
    setPreviewing(true);
    try {
      setPreview(
        await dataOf(
          api.post("/partners/certificates/thumbprint", {
            body: { pem: pemText },
          }),
        ),
      );
    } catch (error) {
      setFailure(t("failed", { reason: readReason(error) }));
    } finally {
      setPreviewing(false);
    }
  };
  return (
    <form
      noValidate
      className="partner-dialog-body"
      aria-label={
        action.kind === "secret"
          ? t("issueSecret")
          : action.kind === "key"
            ? t("registerKey")
            : t("registerCertificate")
      }
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {takesPem ? (
        <Field
          label={action.kind === "key" ? t("keyField") : t("certificateField")}
          required
          hint={action.kind === "key" ? t("keyHint") : t("certificateHint")}
          error={shown("pem")}
        >
          {(control) => (
            <textarea
              {...control}
              className="input"
              rows={5}
              spellCheck={false}
              autoComplete="off"
              maxLength={MAX_PEM}
              placeholder={action.kind === "key" ? JWK_EXAMPLE : PEM_EXAMPLE}
              value={pem}
              data-testid="partner-pem"
              onChange={(event) => {
                setPem(event.target.value);
                setPreview(null);
              }}
            />
          )}
        </Field>
      ) : null}
      {action.kind === "certificate" ? (
        <div>
          <Button
            size="sm"
            variant="secondary"
            disabled={previewing || pemText === ""}
            data-testid="partner-preview"
            onClick={() => void read()}
          >
            {previewing ? t("previewing") : t("preview")}
          </Button>
          {preview === null ? null : (
            <dl
              className="partner-certificate"
              data-testid="partner-certificate"
            >
              <dt>{t("thumbprint")}</dt>
              <dd>
                <code>{preview.thumbprint}</code>
              </dd>
              <dt>{t("subject")}</dt>
              <dd>{preview.subject}</dd>
              <dt>{t("issuer")}</dt>
              <dd>{preview.issuer}</dd>
              <dt>{t("validity")}</dt>
              <dd>
                {t("range", {
                  from: new Date(preview.notBefore).toLocaleDateString(),
                  to: new Date(preview.notAfter).toLocaleDateString(),
                })}
              </dd>
            </dl>
          )}
        </div>
      ) : null}
      {takesPem ? (
        <Field
          label={t("keyId")}
          hint={
            action.kind === "certificate"
              ? t("certificateKeyIdHint")
              : t("keyIdHint")
          }
          error={shown("keyId")}
        >
          <TextInput
            placeholder={t("keyIdPlaceholder")}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            value={keyId}
            data-testid="partner-key-id"
            onChange={setKeyId}
          />
        </Field>
      ) : null}
      <Field
        label={t("overlap")}
        required
        hint={t("overlapHint")}
        error={shown("overlap")}
      >
        <Select<Overlap>
          placeholder={t("overlapChoose")}
          value={overlap}
          data-testid="partner-overlap"
          options={OVERLAP_DAYS.map((days) => ({
            value: `${days}` as const,
            label: t("overlapDays", { days }),
          }))}
          onChange={setOverlap}
        />
      </Field>
      <Field
        label={t("reason")}
        required
        hint={t("reasonHint")}
        error={shown("reason")}
      >
        <TextInput
          placeholder={t("reasonPlaceholder")}
          maxLength={500}
          value={reason}
          data-testid="partner-reason"
          onChange={setReason}
        />
      </Field>
      {failure === null ? null : (
        <p
          role="alert"
          className="field-error"
          data-testid="partner-dialog-error"
        >
          {failure}
        </p>
      )}
      <div className="action-bar-actions">
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
        >
          {t("cancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={busy}
          data-testid="partner-dialog-submit"
        >
          {busy
            ? action.kind === "secret"
              ? t("issuing")
              : t("registering")
            : action.kind === "secret"
              ? t("issueConfirm")
              : action.kind === "key"
                ? t("keyConfirm")
                : t("certificateConfirm")}
        </Button>
      </div>
    </form>
  );
}
