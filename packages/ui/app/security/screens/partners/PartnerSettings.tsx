/**
 * `/partners/settings`: the gateway's partner settings, what every partner
 * call is checked against: the API's public origin and token endpoint, the
 * proxies in front of it, when weak clients are refused, and where a
 * client certificate is read (a preset of a known proxy, a header of the
 * host's own, or nowhere). Saved with `PUT /partners/settings` at the
 * revision read, after a step-up; under two-person approvals it waits for
 * a second operator (`202`, linked); someone else's save since is a
 * `409`; turning the certificate source off while clients sign in with
 * one is refused, naming them. Read-only without `partners:write`.
 */
import type {
  PartnerSettingsDto,
  SettingsDraft,
  SettingsField,
  SourceChoice,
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
import { isApiError } from "../../api/errors";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { withStepUp } from "../../stepUp";
import {
  CERTIFICATE_PRESETS,
  checkSettings,
  ORIGIN_EXAMPLE,
  partnerKeys,
  PRESET_LABELS,
  PROXIES_EXAMPLE,
  settingsBodyOf,
  settingsDraftOf,
  TOKEN_ENDPOINT_EXAMPLE,
} from "./partnerModel";
import {
  PARTNERS_CLIENT_TEXT,
  PARTNERS_LIST_TEXT,
  PARTNERS_SETTINGS_TEXT,
} from "./text";
import { readError } from "@bunnery/contract";
import { stringsOf } from "../../json";

/** Props of {@link PartnerSettings}. */
export interface PartnerSettingsProps {
  /** The scope on screen (links keep it). */
  scope: string;
}

/** See the module's description. */
export function PartnerSettings({ scope }: PartnerSettingsProps) {
  const { client } = useSecurityClient();
  const t = useText(PARTNERS_SETTINGS_TEXT);
  const list = useText(PARTNERS_LIST_TEXT);
  const settings = useQuery({
    queryKey: partnerKeys.settings,
    queryFn: ({ signal }) =>
      dataOf(client.get("/partners/settings", { signal })),
  });
  return (
    <div
      className="screen"
      data-testid="partner-settings"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="partners"
            to={`/partners?scope=${encodeURIComponent(scope)}`}
          >
            {list("title")}
          </Link>,
        ]}
        title={t("title")}
        description={t("description")}
      />
      {settings.isPending ? (
        <PartnerFormSkeleton
          label={t("loading")}
          testId="partner-settings-skeleton"
        />
      ) : settings.isError ? (
        <ErrorView
          error={settings.error}
          title={t("error")}
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <SettingsForm
          key={settings.data.revision ?? -1}
          scope={scope}
          view={settings.data}
          onReload={() => void settings.refetch()}
        />
      )}
    </div>
  );
}

/** The result of the last save, when it did not simply save. */
type Outcome =
  | { kind: "approval"; id: string }
  | { kind: "conflict" }
  | { kind: "inUse"; clients: string }
  | { kind: "error"; error: Error };

/** The form over the read settings. */
function SettingsForm({
  scope,
  view,
  onReload,
}: {
  scope: string;
  view: PartnerSettingsDto;
  onReload: () => void;
}) {
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useText(PARTNERS_SETTINGS_TEXT);
  const shared = useText(PARTNERS_CLIENT_TEXT);
  const canWrite = useCan("partners:write");
  const [draft, setDraft] = useState<SettingsDraft>(settingsDraftOf(view));
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const problems = checkSettings(draft);
  const set = <K extends SettingsField>(field: K, value: SettingsDraft[K]) =>
    setDraft((now) => ({ ...now, [field]: value }));
  const shown = (field: SettingsField): string | undefined => {
    const problem = tried ? problems[field] : undefined;
    if (problem === undefined) return undefined;
    return "line" in problem
      ? t(problem.key, { line: problem.line })
      : t(problem.key);
  };
  const save = async () => {
    setTried(true);
    if (Object.keys(problems).length > 0) return;
    setSaving(true);
    setOutcome(null);
    try {
      const result = await withStepUp(async () => {
        const answer = await client.put("/partners/settings", {
          body: settingsBodyOf(draft, view.revision),
        });
        if (!answer.ok) await dataOf(Promise.resolve(answer));
        return answer;
      });
      if (result.ok && result.status === 202) {
        setOutcome({ kind: "approval", id: result.data.id });
      } else if (result.ok) {
        await queryClient.invalidateQueries({
          queryKey: partnerKeys.settings,
        });
        toast.success(t("saved"));
      }
    } catch (error) {
      if (
        isApiError(error) &&
        error.code === "partner_certificate_source_in_use"
      ) {
        const named = error.context.clients;
        setOutcome({
          kind: "inUse",
          clients: stringsOf(named)?.join(", ") ?? "",
        });
      } else {
        setOutcome(
          isApiError(error) && error.status === 409
            ? { kind: "conflict" }
            : { kind: "error", error: readError(error) },
        );
      }
    } finally {
      setSaving(false);
    }
  };
  const readOnly = !canWrite;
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
      {view.revision === null ? (
        <p
          className="notice"
          role="note"
          data-testid="partner-settings-unset"
        >
          {t("unset")}
        </p>
      ) : null}
      <Card title={t("address")}>
        <div className="form-grid">
          <Field
            label={t("publicOrigin")}
            required
            hint={t("publicOriginHint")}
            error={shown("publicOrigin")}
          >
            <TextInput
              type="url"
              inputMode="url"
              placeholder={ORIGIN_EXAMPLE}
              autoComplete="url"
              maxLength={2_000}
              value={draft.publicOrigin}
              disabled={readOnly}
              data-testid="partner-origin"
              onChange={(value) => set("publicOrigin", value)}
            />
          </Field>
          <Field
            label={t("tokenEndpoint")}
            hint={t("tokenEndpointHint")}
            error={shown("tokenEndpoint")}
          >
            <TextInput
              type="url"
              inputMode="url"
              placeholder={TOKEN_ENDPOINT_EXAMPLE}
              autoComplete="off"
              maxLength={2_000}
              value={draft.tokenEndpoint}
              disabled={readOnly}
              data-testid="partner-token-endpoint"
              onChange={(value) => set("tokenEndpoint", value)}
            />
          </Field>
        </div>
      </Card>
      <Card title={t("network")}>
        <div className="form-grid">
          <Field
            label={t("proxies")}
            hint={t("proxiesHint")}
            error={shown("proxies")}
          >
            {(control) => (
              <textarea
                {...control}
                className="input"
                rows={3}
                spellCheck={false}
                autoComplete="off"
                placeholder={PROXIES_EXAMPLE}
                value={draft.proxies}
                disabled={readOnly}
                data-testid="partner-proxies"
                onChange={(event) => set("proxies", event.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("floor")}
            hint={t("floorHint")}
          >
            <Select
              alwaysSet
              value={draft.floor}
              disabled={readOnly}
              data-testid="partner-floor"
              options={(["production", "always", "off"] as const).map(
                (floor) => ({ value: floor, label: t(`floor_${floor}`) }),
              )}
              onChange={(value) => set("floor", value)}
            />
          </Field>
        </div>
      </Card>
      <Card title={t("certificate")}>
        <div className="form-grid">
          <Field label={t("source")}>
            <Select<SourceChoice>
              placeholder={t("sourceChoose")}
              value={draft.source}
              disabled={readOnly}
              data-testid="partner-source"
              options={[
                { value: "none", label: t("source_none") },
                ...CERTIFICATE_PRESETS.map((preset) => ({
                  value: preset,
                  label: PRESET_LABELS[preset],
                })),
                { value: "header", label: t("source_header") },
              ]}
              onChange={(value) => set("source", value)}
            />
          </Field>
          {draft.source === "header" ? (
            <Field
              label={t("header")}
              required
              hint={t("headerHint")}
              error={shown("header")}
            >
              <TextInput
                placeholder={t("headerPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                maxLength={100}
                value={draft.header}
                disabled={readOnly}
                data-testid="partner-header"
                onChange={(value) => set("header", value)}
              />
            </Field>
          ) : null}
        </div>
        {draft.source === "header" ? (
          <Checkbox
            label={t("headerThumbprint")}
            checked={draft.headerThumbprint}
            disabled={readOnly}
            onChange={(checked) => set("headerThumbprint", checked)}
          />
        ) : null}
      </Card>
      {readOnly ? null : (
        <div className="action-bar partner-reason-bar">
          <Field
            label={t("reason")}
            required
            hint={shared("reasonHint")}
            error={shown("reason")}
          >
            <TextInput
              placeholder={t("reasonPlaceholder")}
              maxLength={500}
              value={draft.reason}
              data-testid="partner-settings-reason"
              onChange={(value) => set("reason", value)}
            />
          </Field>
          {outcome?.kind === "approval" ? (
            <p
              role="status"
              data-testid="partner-settings-approval"
            >
              {t("approval")}{" "}
              <Link
                to={`/approvals/${encodeURIComponent(outcome.id)}?scope=${encodeURIComponent(scope)}`}
              >
                {t("openApproval")}
              </Link>
            </p>
          ) : outcome?.kind === "conflict" ? (
            <p
              role="alert"
              data-testid="partner-settings-conflict"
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
          ) : outcome?.kind === "inUse" ? (
            <p
              role="alert"
              data-testid="partner-settings-in-use"
            >
              {t("inUse", { clients: outcome.clients })}
            </p>
          ) : outcome?.kind === "error" ? (
            <ProblemBanner error={outcome.error} />
          ) : null}
          <div className="action-bar-actions">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={saving}
              data-testid="partner-settings-save"
            >
              {saving ? t("saving") : t("save")}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
