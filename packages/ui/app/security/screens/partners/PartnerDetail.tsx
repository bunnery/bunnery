/**
 * `/partners/clients/:id`: one partner client. Its rules (partner, how it
 * signs in and signs its calls, the components it also signs, its token
 * binding, its addresses, who changed it last) and its last call, then its sign-in and
 * signing credentials, each on a timeline with its dates, last use and
 * state. With `partners:write`: edit, delete (its id typed to confirm),
 * issue a secret (a step-up; shown once), register a key or a
 * certificate, each with how long the current ones stay live, and revoke
 * one of several.
 */
import type { CredentialAction, Issued } from "./CredentialDialogs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Field } from "../../../kit/components/Field";
import { TextInput } from "../../../kit/components/inputs";
import { KeyValue } from "../../../kit/components/KeyValue";
import { PageHeader } from "../../../kit/components/PageHeader";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n/context";
import { dataOf } from "../../api/client";
import { OperatorName } from "../../components/OperatorName";
import { ErrorView } from "../../components/ErrorView";
import { SecretOnce } from "../../components/SecretOnce";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { useNavigate, useParams } from "../../routing";
import { CredentialDialog } from "./CredentialDialogs";
import { Credentials } from "./Credentials";
import { PartnerDetailSkeleton } from "./PartnerSkeletons";
import {
  ALG_KEY,
  partnerKeys,
  signingCredentials,
  signInCredentials,
} from "./partnerModel";
import { PARTNERS_CLIENT_TEXT, PARTNERS_LIST_TEXT } from "./text";

/** Props of {@link PartnerDetail}. */
export interface PartnerDetailProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function PartnerDetail({ scope }: PartnerDetailProps) {
  const { id = "" } = useParams<{ id: string }>();
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const t = useText(PARTNERS_CLIENT_TEXT);
  const list = useText(PARTNERS_LIST_TEXT);
  const canWrite = useCan("partners:write");
  const [action, setAction] = useState<CredentialAction | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const detail = useQuery({
    queryKey: partnerKeys.detail(id),
    queryFn: ({ signal }) =>
      dataOf(client.get("/partners/clients/:id", { params: { id }, signal })),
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
  if (detail.isPending) {
    return (
      <div className="screen">
        <PageHeader
          breadcrumb={breadcrumb}
          title={id}
        />
        <PartnerDetailSkeleton
          label={t("loading")}
          testId="partner-detail-skeleton"
        />
      </div>
    );
  }
  if (detail.isError) {
    return (
      <div className="screen">
        <PageHeader
          breadcrumb={breadcrumb}
          title={id}
        />
        <ErrorView
          error={detail.error}
          title={t("error")}
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }
  const data = detail.data;
  const now = Date.now();
  const signing = data.requestSigning;
  const reload = async () => {
    await queryClient.invalidateQueries({ queryKey: partnerKeys.all });
  };
  const reasonText = reason.trim();
  /** Refuses an action without a reason, as the API does. */
  const needReason = () => {
    if (reasonText === "" || reasonText.length > 500) {
      throw new Error(t("reasonRequired"));
    }
  };
  const reasonField = (
    <Field
      label={t("reason")}
      required
      hint={t("reasonHint")}
    >
      <TextInput
        placeholder={t("reasonPlaceholder")}
        maxLength={500}
        value={reason}
        data-testid="partner-confirm-reason"
        onChange={setReason}
      />
    </Field>
  );
  const signInAction = !canWrite ? undefined : data.clientAuth.method ===
    "client_secret" ? (
    <Button
      size="sm"
      variant="secondary"
      data-testid="partner-issue-client"
      onClick={() => setAction({ kind: "secret", use: "client" })}
    >
      {t("issueSecret")}
    </Button>
  ) : data.clientAuth.method === "private_key_jwt" ? (
    <Button
      size="sm"
      variant="secondary"
      data-testid="partner-register-assertion"
      onClick={() => setAction({ kind: "key", use: "assertion" })}
    >
      {t("registerKey")}
    </Button>
  ) : (
    <Button
      size="sm"
      variant="secondary"
      data-testid="partner-register-certificate"
      onClick={() => setAction({ kind: "certificate" })}
    >
      {t("registerCertificate")}
    </Button>
  );
  const signingAction =
    !canWrite || signing.alg === "off" ? undefined : signing.alg ===
      "hmac-sha256" ? (
      <Button
        size="sm"
        variant="secondary"
        data-testid="partner-issue-signing"
        onClick={() => setAction({ kind: "secret", use: "signing" })}
      >
        {t("issueSecret")}
      </Button>
    ) : (
      <Button
        size="sm"
        variant="secondary"
        data-testid="partner-register-signing"
        onClick={() => setAction({ kind: "key", use: "signing" })}
      >
        {t("registerKey")}
      </Button>
    );
  return (
    <div
      className="screen"
      data-testid="partner-detail"
    >
      <PageHeader
        breadcrumb={breadcrumb}
        title={data.id}
        badges={
          <Badge tone={data.active ? "success" : "neutral"}>
            {data.active ? list("active") : list("inactive")}
          </Badge>
        }
        {...(data.partner === undefined ? {} : { description: data.partner })}
        {...(canWrite
          ? {
              actions: (
                <div className="partner-actions">
                  <Link
                    className="btn btn-secondary btn-sm"
                    to={`/partners/clients/${encodeURIComponent(data.id)}/edit?${scopeQuery}`}
                    data-testid="partner-edit"
                  >
                    {t("edit")}
                  </Link>
                  <Button
                    size="sm"
                    variant="danger"
                    data-testid="partner-remove"
                    onClick={() => {
                      setReason("");
                      setRemoving(true);
                    }}
                  >
                    {t("remove")}
                  </Button>
                </div>
              ),
            }
          : {})}
      />
      {issued === null ? null : (
        <SecretOnce
          label={t("issuedLabel", { use: issued.use })}
          secret={issued.secret}
          use={t("issuedUse")}
          onDone={() => setIssued(null)}
        />
      )}
      <div className="partner-stack">
        <Card title={t("rules")}>
          <KeyValue
            items={[
              {
                label: t("signIn"),
                value: list(`method_${data.clientAuth.method}`),
              },
              { label: t("signing"), value: list(ALG_KEY[signing.alg]) },
              signing.alg !== "off" &&
                signing.tag !== undefined && {
                  label: t("tag"),
                  value: <code>{signing.tag}</code>,
                },
              signing.alg !== "off" && {
                label: t("components"),
                value:
                  (signing.components ?? []).length === 0
                    ? t("none")
                    : (signing.components ?? []).join(", "),
              },
              {
                label: t("binding"),
                value: list(`binding_${data.tokenBinding.mode}`),
              },
              data.tokenBinding.since !== undefined && {
                label: t("bindingSince"),
                value: new Date(data.tokenBinding.since).toLocaleString(),
              },
              {
                label: t("allowlist"),
                value:
                  data.ipAllowlist.length === 0
                    ? t("anyAddress")
                    : data.ipAllowlist.join(", "),
              },
              {
                label: list("colLastCall"),
                value: (
                  <span data-testid="partner-detail-last-call">
                    {data.lastUsedAt === undefined ? (
                      <span className="muted">{list("notSeen")}</span>
                    ) : (
                      <time dateTime={new Date(data.lastUsedAt).toISOString()}>
                        {new Date(data.lastUsedAt).toLocaleString()}
                      </time>
                    )}
                  </span>
                ),
              },
              data.changedBy !== undefined && {
                label: t("changedBy"),
                // Who, by name (looked up where the API names operators).
                value:
                  data.changeReason === undefined ? (
                    <OperatorName id={data.changedBy} />
                  ) : (
                    <>
                      <OperatorName id={data.changedBy} />: {data.changeReason}
                    </>
                  ),
              },
            ]}
          />
        </Card>
        <Credentials
          title={t("signInCredentials")}
          credentials={signInCredentials(data)}
          now={now}
          testId="partner-sign-in"
          {...(signInAction === undefined ? {} : { actions: signInAction })}
          {...(canWrite
            ? {
                onRevoke: (keyId: string) => {
                  setReason("");
                  setRevoking(keyId);
                },
              }
            : {})}
        />
        {signing.alg === "off" ? null : (
          <Credentials
            title={t("signingCredentials")}
            credentials={signingCredentials(data)}
            now={now}
            testId="partner-signing"
            {...(signingAction === undefined ? {} : { actions: signingAction })}
            {...(canWrite
              ? {
                  onRevoke: (keyId: string) => {
                    setReason("");
                    setRevoking(keyId);
                  },
                }
              : {})}
          />
        )}
      </div>
      {canWrite ? (
        <>
          <CredentialDialog
            client={data}
            action={action}
            onClose={() => setAction(null)}
            onIssued={(made) => {
              setAction(null);
              setIssued(made);
              void reload();
            }}
            onRegistered={(keyId) => {
              setAction(null);
              toast.success(t("registered", { keyId }));
              void reload();
            }}
          />
          <ConfirmDialog
            open={revoking !== null}
            onClose={() => setRevoking(null)}
            variant="danger"
            title={t("revokeTitle", { keyId: revoking ?? "" })}
            confirmLabel={t("revoke")}
            pendingLabel={t("revoking")}
            cancelLabel={t("cancel")}
            onConfirm={async () => {
              needReason();
              const keyId = revoking!;
              await dataOf(
                client.post("/partners/clients/:id/secrets/:keyId/revoke", {
                  params: { id: data.id, keyId },
                  body: { reason: reasonText },
                }),
              );
              toast.success(t("revoked", { keyId }));
              await reload();
            }}
          >
            <p>{t("revokeBody")}</p>
            {reasonField}
          </ConfirmDialog>
          <ConfirmDialog
            open={removing}
            onClose={() => setRemoving(false)}
            variant="danger"
            title={t("removeTitle", { id: data.id })}
            confirmLabel={t("remove")}
            pendingLabel={t("removing")}
            cancelLabel={t("cancel")}
            confirmText={data.id}
            confirmTextLabel={t("removeConfirmLabel")}
            onConfirm={async () => {
              needReason();
              await dataOf(
                client.delete("/partners/clients/:id", {
                  params: { id: data.id },
                  query: { revision: data.revision, reason: reasonText },
                }),
              );
              toast.success(t("removed", { id: data.id }));
              await queryClient.invalidateQueries({
                queryKey: partnerKeys.all,
              });
              navigate(`/partners?${scopeQuery}`);
            }}
          >
            <p>{t("removeBody")}</p>
            {reasonField}
          </ConfirmDialog>
        </>
      ) : null}
    </div>
  );
}
