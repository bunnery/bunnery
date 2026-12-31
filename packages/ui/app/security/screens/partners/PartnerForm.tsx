/**
 * `/partners/new` and `/partners/clients/:id/edit`: a partner client's
 * form. Who it is (its client id, fixed once made, and partner), how it
 * signs in (a client secret, made on save and shown once; a public key; a
 * certificate's thumbprint), how it signs its calls and what else it
 * signs, what its tokens are bound to, and its addresses, with a reason
 * for the audit log. Saved with `PUT /partners/clients/:id` at the
 * revision read; a save that makes a secret asks for a step-up, someone
 * else's save since is a `409`, shown with a reload. An edit keeps the
 * client's credentials of the method it already has.
 */
import type {
  ClientDraft,
  ClientField,
  PartnerClientDto,
} from "./partnerModel";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { Field } from "../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../kit/components/inputs";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../components/ProblemBanner";
import { PartnerFormSkeleton } from "./PartnerSkeletons";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n/context";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { SecretOnce } from "../../components/SecretOnce";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { useNavigate, useParams } from "../../routing";
import { withStepUp } from "../../stepUp";
import {
  ALG_KEY,
  ALGS,
  ALLOWLIST_EXAMPLE,
  BINDINGS,
  bodyOf,
  checkClient,
  draftOf,
  EMPTY_CLIENT,
  JWK_EXAMPLE,
  keepsSignIn,
  keepsSigning,
  METHODS,
  partnerKeys,
  signingCredentials,
  signInCredentials,
  THUMBPRINT_EXAMPLE,
} from "./partnerModel";
import {
  PARTNERS_CLIENT_TEXT,
  PARTNERS_FORM_TEXT,
  PARTNERS_LIST_TEXT,
} from "./text";
import { readError } from "@bunnery/contract";

/** Props of {@link PartnerForm}. */
export interface PartnerFormProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function PartnerForm({ scope }: PartnerFormProps) {
  const { id } = useParams<{ id?: string }>();
  const { client } = useSecurityClient();
  const t = useText(PARTNERS_FORM_TEXT);
  const list = useText(PARTNERS_LIST_TEXT);
  const editing = id !== undefined && id !== "";
  const detail = useQuery({
    queryKey: partnerKeys.detail(id ?? ""),
    enabled: editing,
    queryFn: ({ signal }) =>
      dataOf(
        client.get("/partners/clients/:id", {
          params: { id: id ?? "" },
          signal,
        }),
      ),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const breadcrumb = [
    <Link
      key="partners"
      to={`/partners?${scopeQuery}`}
    >
      {list("title")}
    </Link>,
  ];
  const title = editing ? t("editTitle", { id }) : t("newTitle");
  return (
    <div
      className="screen"
      data-testid="partner-form"
    >
      <PageHeader
        breadcrumb={breadcrumb}
        title={title}
      />
      {!editing ? (
        <ClientForm
          scope={scope}
          before={undefined}
          onReload={() => {}}
        />
      ) : detail.isPending ? (
        <PartnerFormSkeleton
          label={t("loading")}
          testId="partner-form-skeleton"
          cards={4}
        />
      ) : detail.isError ? (
        <ErrorView
          error={detail.error}
          title={t("error")}
          onRetry={() => void detail.refetch()}
        />
      ) : (
        <ClientForm
          // A reload after a conflict starts the form again.
          key={detail.data.revision}
          scope={scope}
          before={detail.data}
          onReload={() => void detail.refetch()}
        />
      )}
    </div>
  );
}

/** The result of the last save, when it did not simply save. */
type Outcome =
  | { kind: "conflict" }
  | { kind: "error"; error: Error }
  | {
      kind: "issued";
      id: string;
      secrets: readonly {
        keyId: string;
        secret: string;
        use: "client" | "signing";
      }[];
    };

/** The form over a draft. */
function ClientForm({
  scope,
  before,
  onReload,
}: {
  scope: string;
  before: PartnerClientDto | undefined;
  onReload: () => void;
}) {
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const t = useText(PARTNERS_FORM_TEXT);
  const list = useText(PARTNERS_LIST_TEXT);
  const credentials = useText(PARTNERS_CLIENT_TEXT);
  const [draft, setDraft] = useState<ClientDraft>(
    before === undefined ? EMPTY_CLIENT : draftOf(before),
  );
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const problems = checkClient(draft, before);
  const set = <K extends ClientField>(field: K, value: ClientDraft[K]) =>
    setDraft((now) => ({ ...now, [field]: value }));
  const shown = (field: ClientField): string | undefined => {
    const problem = tried ? problems[field] : undefined;
    if (problem === undefined) return undefined;
    return "line" in problem
      ? t(problem.key, { line: problem.line })
      : t(problem.key);
  };
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const detailPath = (id: string) =>
    `/partners/clients/${encodeURIComponent(id)}?${scopeQuery}`;
  const save = async () => {
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    setOutcome(null);
    try {
      const body = bodyOf(draft, before);
      const makesSecret =
        (draft.method === "client_secret" &&
          !keepsSignIn(before, "client_secret")) ||
        (draft.alg === "hmac-sha256" && !keepsSigning(before, "hmac-sha256"));
      const put = () =>
        dataOf(
          client.put("/partners/clients/:id", {
            params: { id: draft.id },
            body,
          }),
        );
      const answer = makesSecret ? await withStepUp(put) : await put();
      await queryClient.invalidateQueries({ queryKey: partnerKeys.all });
      if (answer.issued.length > 0) {
        setOutcome({
          kind: "issued",
          id: answer.client.id,
          secrets: answer.issued,
        });
      } else {
        toast.success(t("saved", { id: answer.client.id }));
        navigate(detailPath(answer.client.id));
      }
    } catch (error) {
      setOutcome(
        isApiError(error) && error.status === 409
          ? { kind: "conflict" }
          : { kind: "error", error: readError(error) },
      );
    } finally {
      setSaving(false);
    }
  };
  if (outcome?.kind === "issued") {
    return (
      <div className="partner-form">
        {outcome.secrets.map((made) => (
          <SecretOnce
            key={made.keyId}
            label={t("issuedLabel", { use: made.use })}
            secret={made.secret}
            use={t("issuedUse")}
            onDone={() => navigate(detailPath(outcome.id))}
          />
        ))}
        <p>
          <Link to={detailPath(outcome.id)}>
            {t("open", { id: outcome.id })}
          </Link>
        </p>
      </div>
    );
  }
  const keptSignIn =
    before !== undefined && keepsSignIn(before, draft.method)
      ? signInCredentials(before).length
      : 0;
  const keptSigning =
    before !== undefined && keepsSigning(before, draft.alg)
      ? signingCredentials(before).length
      : 0;
  return (
    <form
      noValidate
      className="partner-form"
      aria-label={t("formLabel")}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Card title={t("identity")}>
        <div className="form-grid">
          <Field
            label={t("id")}
            required
            hint={t("idHint")}
            error={shown("id")}
          >
            <TextInput
              placeholder={t("idPlaceholder")}
              autoComplete="off"
              spellCheck={false}
              maxLength={256}
              value={draft.id}
              disabled={before !== undefined}
              data-testid="partner-id"
              onChange={(value) => set("id", value)}
            />
          </Field>
          <Field
            label={t("partner")}
            error={shown("partner")}
          >
            <TextInput
              placeholder={t("partnerPlaceholder")}
              autoComplete="organization"
              maxLength={256}
              value={draft.partner}
              data-testid="partner-partner"
              onChange={(value) => set("partner", value)}
            />
          </Field>
        </div>
        <Checkbox
          label={t("active")}
          checked={draft.active}
          data-testid="partner-active"
          onChange={(checked) => set("active", checked)}
        />
      </Card>
      <Card title={t("signIn")}>
        <div className="form-grid">
          <Field
            label={t("method")}
            required
            error={shown("method")}
          >
            <Select
              placeholder={t("methodChoose")}
              value={draft.method}
              data-testid="partner-method"
              options={METHODS.map((method) => ({
                value: method,
                label: list(`method_${method}`),
              }))}
              onChange={(value) => set("method", value)}
            />
          </Field>
        </div>
        {keptSignIn > 0 ? (
          <p className="partner-note">{t("kept", { count: keptSignIn })}</p>
        ) : draft.method === "client_secret" ? (
          <p className="partner-note">{t("secretNote")}</p>
        ) : draft.method === "private_key_jwt" ? (
          <Field
            label={t("assertionKey")}
            required
            hint={t("jwkHint")}
            error={shown("assertionJwk")}
          >
            {(control) => (
              <textarea
                {...control}
                className="input"
                rows={3}
                spellCheck={false}
                autoComplete="off"
                placeholder={JWK_EXAMPLE}
                value={draft.assertionJwk}
                data-testid="partner-assertion-jwk"
                onChange={(event) => set("assertionJwk", event.target.value)}
              />
            )}
          </Field>
        ) : draft.method === "tls_client_auth" ? (
          <Field
            label={t("thumbprint")}
            required
            hint={t("thumbprintHint")}
            error={shown("thumbprint")}
          >
            <TextInput
              placeholder={THUMBPRINT_EXAMPLE}
              autoComplete="off"
              spellCheck={false}
              maxLength={43}
              value={draft.thumbprint}
              data-testid="partner-thumbprint"
              onChange={(value) => set("thumbprint", value)}
            />
          </Field>
        ) : null}
      </Card>
      <Card title={t("signingCard")}>
        <div className="form-grid">
          <Field label={t("alg")}>
            <Select
              alwaysSet
              value={draft.alg}
              data-testid="partner-alg"
              options={ALGS.map((alg) => ({
                value: alg,
                label: list(ALG_KEY[alg]),
              }))}
              onChange={(value) => set("alg", value)}
            />
          </Field>
        </div>
        {draft.alg === "off" ? null : (
          <>
            {keptSigning > 0 ? (
              <p className="partner-note">
                {t("kept", { count: keptSigning })}
              </p>
            ) : draft.alg === "hmac-sha256" ? (
              <p className="partner-note">{t("hmacNote")}</p>
            ) : (
              <Field
                label={t("signingKey")}
                required
                hint={t("jwkHint")}
                error={shown("signingJwk")}
              >
                {(control) => (
                  <textarea
                    {...control}
                    className="input"
                    rows={3}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={JWK_EXAMPLE}
                    value={draft.signingJwk}
                    data-testid="partner-signing-jwk"
                    onChange={(event) => set("signingJwk", event.target.value)}
                  />
                )}
              </Field>
            )}
            <div className="form-grid">
              <Field
                label={t("tag")}
                error={shown("tag")}
              >
                <TextInput
                  placeholder={t("tagPlaceholder")}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  value={draft.tag}
                  data-testid="partner-tag"
                  onChange={(value) => set("tag", value)}
                />
              </Field>
              <Field
                label={t("components")}
                hint={t("componentsHint")}
                error={shown("components")}
              >
                <TextInput
                  placeholder={t("componentsPlaceholder")}
                  autoComplete="off"
                  spellCheck={false}
                  value={draft.components}
                  data-testid="partner-components"
                  onChange={(value) => set("components", value)}
                />
              </Field>
            </div>
          </>
        )}
      </Card>
      <Card title={t("tokens")}>
        <div className="form-grid">
          <Field
            label={t("binding")}
            error={shown("binding")}
          >
            <Select
              alwaysSet
              value={draft.binding}
              data-testid="partner-binding"
              options={BINDINGS.map((binding) => ({
                value: binding,
                label: list(`binding_${binding}`),
              }))}
              onChange={(value) => set("binding", value)}
            />
          </Field>
          <Field
            label={t("allowlist")}
            hint={t("allowlistHint")}
            error={shown("allowlist")}
          >
            {(control) => (
              <textarea
                {...control}
                className="input"
                rows={3}
                spellCheck={false}
                autoComplete="off"
                placeholder={ALLOWLIST_EXAMPLE}
                value={draft.allowlist}
                data-testid="partner-allowlist"
                onChange={(event) => set("allowlist", event.target.value)}
              />
            )}
          </Field>
        </div>
      </Card>
      <div className="action-bar partner-reason-bar">
        <Field
          label={credentials("reason")}
          required
          hint={credentials("reasonHint")}
          error={shown("reason")}
        >
          <TextInput
            placeholder={credentials("reasonPlaceholder")}
            maxLength={500}
            value={draft.reason}
            data-testid="partner-form-reason"
            onChange={(value) => set("reason", value)}
          />
        </Field>
        {outcome?.kind === "conflict" ? (
          <p
            role="alert"
            data-testid="partner-conflict"
          >
            {t("conflict")}{" "}
            <Button
              size="sm"
              variant="secondary"
              onClick={onReload}
            >
              {t("reload")}
            </Button>
          </p>
        ) : outcome?.kind === "error" ? (
          <ProblemBanner error={outcome.error} />
        ) : null}
        <div className="action-bar-actions">
          <Link
            className="btn btn-ghost btn-sm"
            to={
              before === undefined
                ? `/partners?${scopeQuery}`
                : `/partners/clients/${encodeURIComponent(before.id)}?${scopeQuery}`
            }
          >
            {t("cancel")}
          </Link>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            disabled={saving}
            data-testid="partner-save"
          >
            {saving
              ? t("saving")
              : before === undefined
                ? t("create")
                : t("save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
