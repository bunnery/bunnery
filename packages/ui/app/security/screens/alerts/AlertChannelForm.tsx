/**
 * A channel, made or changed. Its URL is write-only: the form shows where
 * it posts (scheme and host) and takes a new URL only when one is typed. A
 * webhook's signing secret is shown once, when the channel is made and
 * when it is rotated (a step-up). **Send a test** queues a test message;
 * **Delete** removes it (rules naming it keep raising, unsent to it). Laid
 * out on the kit's DetailLayout (layout PR 5c): the form in the main
 * column; a channel that exists has where it sends, Send a test and Rotate
 * in the side. Save (and Delete, for a channel that exists) sit in the
 * sticky action bar under the form (layout PR 7), as on every other form.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DetailLayout } from "../../../kit/components/DetailLayout";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { SecretOnce } from "../../components/SecretOnce";
import { useSecurityClient } from "../../context";
import { useGlobalCanFn } from "../../meta/hooks";
import { Link } from "../../router";
import { useNavigate } from "../../routing";
import { withStepUp } from "../../stepUp";
import type { AlertChannelDto } from "./alertQueries";
import { alertKeys } from "./alertQueries";
import { ALERT_CHANNEL_FORM_TEXT, ALERTS_TEXT } from "./text";
import { oneOf } from "../../json";

/** An action of the form's that can fail. */
type ChannelAction = "save" | "rotate" | "test";

/** A channel's id. */
const CHANNEL_ID = /^[a-z\d][\w.-]{0,63}$/i;

/** A list typed with commas, trimmed, empties dropped. */
function listOf(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** The channel types, in the select's order. */
const CHANNEL_TYPES = ["webhook", "slack", "email"] as const;

/** The lowest severities a channel can take, `""` for any. */
const MIN_SEVERITIES = ["", "info", "warning", "critical"] as const;

/** Props of {@link AlertChannelForm}. */
export interface AlertChannelFormProps {
  /** The id in the path, or `new`. */
  id: string;
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function AlertChannelForm({ scope, id }: AlertChannelFormProps) {
  const t = useText(ALERT_CHANNEL_FORM_TEXT);
  const fresh = id === "new";
  const { client } = useSecurityClient();
  const channel = useQuery({
    queryKey: alertKeys.channel(id),
    enabled: !fresh,
    queryFn: ({ signal }) =>
      dataOf(client.get("/alerts/channels/:id", { params: { id }, signal })),
  });
  const back = (
    <p>
      <Link to={`/alerts/channels?scope=${encodeURIComponent(scope)}`}>
        {t("back")}
      </Link>
    </p>
  );
  if (!fresh && channel.isPending) return <Spinner label={t("loading")} />;
  if (!fresh && channel.isError) {
    return (
      <div className="screen">
        {back}
        <ErrorView
          headingLevel={2}
          error={channel.error}
          title={t("loadFailed")}
          onRetry={() => void channel.refetch()}
        />
      </div>
    );
  }
  return (
    <div
      className="screen"
      data-testid="alert-channel-form"
    >
      {back}
      <ChannelEditor
        key={channel.data?.revision ?? "new"}
        scope={scope}
        channel={fresh ? null : (channel.data ?? null)}
      />
    </div>
  );
}

/** The form, for a channel read (or `null` for a new one). */
function ChannelEditor({
  scope,
  channel,
}: {
  scope: string;
  channel: AlertChannelDto | null;
}) {
  const t = useText(ALERT_CHANNEL_FORM_TEXT);
  const ta = useText(ALERTS_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canWrite = useGlobalCanFn()("alerts:write");
  const [id, setId] = useState("");
  const [name, setName] = useState(channel?.name ?? "");
  const [type, setType] = useState<AlertChannelDto["type"]>(
    channel?.type ?? "webhook",
  );
  const [url, setUrl] = useState("");
  const [to, setTo] = useState(channel?.to?.join(", ") ?? "");
  const [kinds, setKinds] = useState(channel?.receives?.kinds.join(", ") ?? "");
  const [minSeverity, setMinSeverity] = useState<
    "" | "info" | "warning" | "critical"
  >(channel?.receives?.minSeverity ?? "");
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const receives =
    listOf(kinds).length === 0
      ? null
      : {
          kinds: listOf(kinds),
          ...(minSeverity === "" ? {} : { minSeverity }),
        };
  /** Runs `action`, reporting its failure in the form. */
  const run = async (action: () => Promise<void>, failed: ChannelAction) => {
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      setError(
        isApiError(failure)
          ? failure.status === 409
            ? t("conflict")
            : t("failedWith", {
                action: failed,
                reason: failure.detail ?? failure.title,
              })
          : t("failed", { action: failed }),
      );
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      if (channel === null) {
        if (!CHANNEL_ID.test(id.trim())) {
          setError(t("idInvalid"));
          return;
        }
        const answer = await withStepUp(() =>
          dataOf(
            client.post("/alerts/channels", {
              body: {
                id: id.trim(),
                name: name.trim(),
                type,
                ...(type === "email"
                  ? { to: listOf(to) }
                  : { url: url.trim() }),
                ...(receives === null ? {} : { receives }),
              },
            }),
          ),
        );
        await queryClient.invalidateQueries({ queryKey: ["alerts"] });
        if (answer.secret === undefined) {
          navigate(
            `/alerts/channels/${encodeURIComponent(answer.channel.id)}?${scopeQuery}`,
          );
        } else setSecret(answer.secret);
        return;
      }
      await dataOf(
        client.put("/alerts/channels/:id", {
          params: { id: channel.id },
          body: {
            name: name.trim(),
            ...(channel.type === "email"
              ? { to: listOf(to) }
              : url.trim() === ""
                ? {}
                : { url: url.trim() }),
            receives,
            revision: channel.revision,
          },
        }),
      );
      setUrl("");
      setStatus(t("saved"));
      await queryClient.invalidateQueries({ queryKey: ["alerts"] });
    }, "save");
  const rotate = () =>
    run(async () => {
      if (channel === null) return;
      const answer = await withStepUp(() =>
        dataOf(
          client.post("/alerts/channels/:id/secret", {
            params: { id: channel.id },
            body: { revision: channel.revision },
          }),
        ),
      );
      if (answer.secret !== undefined) setSecret(answer.secret);
      await queryClient.invalidateQueries({ queryKey: ["alerts"] });
    }, "rotate");
  const test = () =>
    run(async () => {
      if (channel === null) return;
      await dataOf(
        client.post("/alerts/channels/:id/test", {
          params: { id: channel.id },
        }),
      );
      setStatus(t("testQueued"));
    }, "test");
  // What the last action came to: beside the side column's actions for a
  // channel that exists, under the form for a new one.
  const messages = (
    <>
      {error === null ? null : <p role="alert">{error}</p>}
      {status === null ? null : (
        <p
          role="status"
          data-testid="channel-status"
        >
          {status}
        </p>
      )}
    </>
  );
  /** The form's id: the action bar's Save, outside it, submits it. */
  const formId = useId();
  // The side column, for a channel that exists: where it sends, and its
  // other actions.
  const side =
    channel === null ? null : (
      <Card title={t("statusTitle")}>
        <dl
          className="kv kv-grid"
          data-testid="channel-facts"
        >
          <dt>{t("type")}</dt>
          <dd>{ta("channelType", { type: channel.type })}</dd>
          <dt>{t("sendsTo")}</dt>
          <dd>
            <code>
              {channel.type === "email"
                ? (channel.to ?? []).join(", ")
                : (channel.url ?? t("unknownUrl"))}
            </code>
          </dd>
        </dl>
        {canWrite ? (
          <div className="ban-actions">
            <Button
              size="sm"
              disabled={busy}
              data-testid="channel-test"
              onClick={() => void test()}
            >
              {t("sendTest")}
            </Button>
            {channel.type === "webhook" ? (
              <Button
                size="sm"
                disabled={busy}
                data-testid="channel-rotate"
                onClick={() => void rotate()}
              >
                {t("rotate")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {messages}
      </Card>
    );
  return (
    <>
      <DetailLayout {...(side === null ? {} : { side })}>
        <Card title={channel === null ? t("newTitle") : channel.name}>
          {secret === null ? null : (
            <SecretOnce
              label={t("secretLabel")}
              secret={secret}
              use={t("secretUse")}
              onDone={() => {
                setSecret(null);
                if (channel === null)
                  navigate(`/alerts/channels?${scopeQuery}`);
              }}
            />
          )}
          <form
            id={formId}
            className="form-grid"
            aria-label={t("formLabel")}
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() === "") {
                setError(t("nameRequired"));
                return;
              }
              void save();
            }}
          >
            {channel === null ? (
              <>
                <label className="field">
                  <span className="field-label">{ta("idLabel")}</span>
                  <input
                    placeholder={t("idExample")}
                    className="input"
                    value={id}
                    required
                    data-testid="channel-id"
                    onChange={(e) => setId(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t("type")}</span>
                  <select
                    data-always-set
                    className="input"
                    value={type}
                    data-testid="channel-type"
                    onChange={(e) => {
                      const next = oneOf(CHANNEL_TYPES, e.target.value);
                      if (next !== undefined) setType(next);
                    }}
                  >
                    {CHANNEL_TYPES.map((item) => (
                      <option
                        key={item}
                        value={item}
                      >
                        {ta("channelType", { type: item })}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : (
              <p className="form-grid-wide">
                {ta("channelType", { type: channel.type })}
              </p>
            )}
            <label className="field">
              <span className="field-label">{t("name")}</span>
              <input
                placeholder={t("nameExample")}
                className="input"
                value={name}
                disabled={!canWrite}
                data-testid="channel-name"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {type === "email" ? (
              <label className="field">
                <span className="field-label">{t("addresses")}</span>
                <input
                  placeholder={t("addressesExample")}
                  className="input"
                  value={to}
                  disabled={!canWrite}
                  data-testid="channel-to"
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
            ) : (
              <label className="field">
                <span className="field-label">
                  {channel === null
                    ? t("url")
                    : t("urlNow", { url: channel.url ?? t("unknownUrl") })}
                </span>
                <input
                  placeholder={t("urlExample")}
                  className="input"
                  type="url"
                  value={url}
                  disabled={!canWrite}
                  autoComplete="off"
                  data-testid="channel-url"
                  onChange={(e) => setUrl(e.target.value)}
                />
              </label>
            )}
            <label className="field">
              <span className="field-label">{t("kinds")}</span>
              <input
                placeholder={t("kindsExample")}
                className="input"
                value={kinds}
                disabled={!canWrite}
                data-testid="channel-kinds"
                onChange={(e) => setKinds(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">{t("minSeverity")}</span>
              <select
                className="input"
                value={minSeverity}
                disabled={!canWrite}
                data-testid="channel-min-severity"
                onChange={(e) => {
                  const next = oneOf(MIN_SEVERITIES, e.target.value);
                  if (next !== undefined) setMinSeverity(next);
                }}
              >
                <option value="">{ta("any")}</option>
                <option value="info">
                  {ta("severityOption", { severity: "info" })}
                </option>
                <option value="warning">
                  {ta("severityOption", { severity: "warning" })}
                </option>
                <option value="critical">
                  {ta("severityOption", { severity: "critical" })}
                </option>
              </select>
            </label>
            {channel === null ? (
              <div className="form-grid-wide">{messages}</div>
            ) : null}
          </form>
        </Card>
        {canWrite ? (
          <div className="action-bar">
            {channel === null ? null : (
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                data-testid="channel-delete"
                onClick={() => setDeleting(true)}
              >
                {ta("delete")}
              </Button>
            )}
            <div className="action-bar-actions">
              <Button
                type="submit"
                form={formId}
                size="sm"
                variant="primary"
                disabled={busy}
                data-testid="channel-save"
              >
                {channel === null ? t("make") : ta("save")}
              </Button>
            </div>
          </div>
        ) : null}
      </DetailLayout>
      {channel !== null && canWrite ? (
        <ConfirmDialog
          open={deleting}
          onClose={() => setDeleting(false)}
          variant="danger"
          title={t("deleteTitle", { name: channel.name })}
          confirmLabel={ta("delete")}
          pendingLabel={ta("deleting")}
          onConfirm={async () => {
            await dataOf(
              client.delete("/alerts/channels/:id", {
                params: { id: channel.id },
                query: { revision: channel.revision },
              }),
            );
            await queryClient.invalidateQueries({ queryKey: ["alerts"] });
            navigate(`/alerts/channels?${scopeQuery}`);
          }}
        >
          <p>{t("deleteBody")}</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
