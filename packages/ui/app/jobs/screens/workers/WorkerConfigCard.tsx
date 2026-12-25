import type { WorkerConfigKey } from "../../api/contract";
import type { WorkerConfigOverrideDto, WorkerDto } from "../../api/types";
import type { ReactNode } from "react";
import { useState } from "react";
import { WORKER_CONFIG_KEYS } from "../../api/contract";
import { resetWorkerConfig, workerInvalidations } from "../../api/workers";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { KeyValue } from "../../../kit/components/KeyValue";
import { RelativeTime } from "../../components/RelativeTime";
import { Table } from "../../../kit/components/Table";
import { useApiClient } from "../../context";
import type { Text } from "../../../kit/i18n";
import { useFormat, useText } from "../../../kit/i18n";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useCanControlWorkers, workerActionGates } from "./actions/gating";
import {
  derivedHintKey,
  SETTING_HINT_KEYS,
  settingsOf,
} from "./actions/settingHints";
import { WORKER_CONFIG_TEXT } from "./actions/text";
import { WorkerConfigDialog } from "./actions/WorkerConfigDialog";

/**
 * The settings that are counts; every other worker setting is in
 * milliseconds (as `WORKER_CONFIG_BOUNDS` documents).
 */
const COUNT_SETTINGS: ReadonlySet<WorkerConfigKey> = new Set([
  "concurrency",
  "maxStalledCount",
  "endpointMaxInFlight",
  "endpointBatch",
]);

/** A whole number's format, as the settings are shown. */
const WHOLE: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

/**
 * A setting's value with its unit. Only a remote executor's call timeout can
 * be missing: until the executor first answers, its own limit is not known.
 */
function formatSetting(
  setting: WorkerConfigKey,
  value: number | undefined,
  t: Text<(typeof WORKER_CONFIG_TEXT)["messages"]>,
  f: ReturnType<typeof useFormat>,
): string {
  if (value === undefined) return t("executorLimit");
  const number = f.number(value, WHOLE);
  return COUNT_SETTINGS.has(setting) ? number : t("ms", { value: number });
}

/** Renders a message's `<code>` tag. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** Renders a message's `<written>` tag: its text as it is. */
function plainTag(children: ReactNode) {
  return children;
}

/** Whether two instances run with the same effective values. */
function sameEffective(a: WorkerDto, b: WorkerDto): boolean {
  return WORKER_CONFIG_KEYS.every(
    (setting) => a.config?.effective[setting] === b.config?.effective[setting],
  );
}

/** Props of {@link WorkerConfigCard}. */
export interface WorkerConfigCardProps {
  /** The queue the key's workers consume: where the override is stored. */
  queue: string;
  /** The stable key the override is stored against. */
  workerKey: string;
  /** The key's live instances, oldest first (`GET /workers?key=&queue=`). */
  instances: readonly WorkerDto[];
  /**
   * The override stored for the key when no instance is live (the listing's
   * `offline`, read with `includeOffline`): `null` when the listing says none
   * is stored — no entry for the key, or one with no values, which is what a
   * reset leaves behind — and `undefined` when it cannot tell (an API that
   * sent no `offline`).
   */
  stored: WorkerConfigOverrideDto | null | undefined;
}

/**
 * A worker key's full configuration: every setting with the value it runs
 * with, the value its code asked for, and whether an override replaces it.
 *
 * The override is stored against the key, so every instance shares it; the
 * values are read from the first instance that reports a `config`, and a note
 * says when another instance runs with different ones (a change still being
 * taken up, or replicas whose code differs). Editing opens the same Settings
 * dialog a worker row's Settings… opens.
 *
 * With no live instance there are no effective or code values to show — only
 * a running worker reports them — but the override lives on, so a caller
 * holding `workers.configure` can still reset it.
 */
export function WorkerConfigCard({
  queue,
  workerKey,
  instances,
  stored,
}: WorkerConfigCardProps) {
  const t = useText(WORKER_CONFIG_TEXT);
  const f = useFormat();
  const canMutate = useCanControlWorkers();
  const [editing, setEditing] = useState(false);
  const source = instances.find((worker) => worker.config !== undefined);

  if (instances.length === 0) {
    return (
      <Card title={t("cardTitle")}>
        <NoInstanceConfig
          queue={queue}
          workerKey={workerKey}
          stored={stored}
          canReset={canMutate("workers.configure")}
        />
      </Card>
    );
  }

  const config = source?.config;
  const updatedAt = config?.updatedAt;
  // When the override was written, for its summary's `<time>` tag.
  const written =
    updatedAt === undefined ? null : <RelativeTime value={updatedAt} />;
  const pending = instances.some((worker) => worker.control?.pending === true);
  const canEdit =
    source !== undefined && workerActionGates(source, canMutate).configure;
  const differs =
    source !== undefined &&
    instances.some(
      (worker) => worker.config !== undefined && !sameEffective(worker, source),
    );

  return (
    <Card
      title={t("cardTitle")}
      actions={
        <>
          {pending && (
            <Badge
              tone="accent"
              title={t("changePendingHint")}
            >
              {t("changePending")}
            </Badge>
          )}
          {canEdit && (
            <Button
              size="sm"
              onClick={() => setEditing(true)}
            >
              {t("edit")}
            </Button>
          )}
        </>
      }
    >
      <div data-testid="worker-config">
        {config === undefined ? (
          <p className="muted">{t("noneReported")}</p>
        ) : (
          <>
            <p
              className="muted worker-config-summary"
              data-testid="worker-config-summary"
            >
              {config.overridden.length === 0
                ? t("noOverride")
                : updatedAt === undefined
                  ? t("override", {
                      seq: String(config.seq),
                      count: config.overridden.length,
                      total: settingsOf(source).length,
                    })
                  : t.rich("overrideWritten", {
                      seq: String(config.seq),
                      count: config.overridden.length,
                      total: settingsOf(source).length,
                      written: plainTag,
                      time: () => written,
                    })}
            </p>
            {differs && (
              <p
                className="notice"
                role="note"
                data-testid="worker-config-differs"
              >
                {t.rich("differs", {
                  id: source.id,
                  code: codeTag,
                })}
              </p>
            )}
            <Table label={t("table", { key: workerKey })}>
              <thead>
                <tr>
                  <th scope="col">{t("setting")}</th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("runningWith")}
                  </th>
                  <th
                    scope="col"
                    className="num"
                  >
                    {t("codeAsksFor")}
                  </th>
                  <th scope="col">{t("source")}</th>
                </tr>
              </thead>
              <tbody>
                {settingsOf(source).map((setting) => {
                  const overridden = config.overridden.includes(setting);
                  const derived = config.derived?.includes(setting) === true;
                  return (
                    <tr
                      key={setting}
                      data-testid={`worker-setting-${setting}`}
                    >
                      <th
                        scope="row"
                        title={t(SETTING_HINT_KEYS[setting])}
                      >
                        <code>{setting}</code>
                      </th>
                      <td className="num">
                        {formatSetting(
                          setting,
                          config.effective[setting],
                          t,
                          f,
                        )}
                      </td>
                      <td className="num">
                        {formatSetting(setting, config.code[setting], t, f)}
                        {derived && (
                          <span
                            className="muted"
                            title={t(derivedHintKey(setting))}
                          >
                            {" "}
                            {t("derived")}
                          </span>
                        )}
                      </td>
                      <td>
                        {overridden ? (
                          <Badge
                            tone="accent"
                            title={t("overriddenHint")}
                          >
                            {t("overridden")}
                          </Badge>
                        ) : (
                          <span className="muted">{t("code")}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </>
        )}
      </div>
      {editing && source !== undefined && (
        <WorkerConfigDialog
          worker={source}
          onClose={() => setEditing(false)}
        />
      )}
    </Card>
  );
}

/** Props of {@link NoInstanceConfig}. */
interface NoInstanceConfigProps {
  /** The queue the override is stored on. */
  queue: string;
  /** The stable key it is stored against. */
  workerKey: string;
  /** The stored override, `null` when none is, `undefined` when unknown. */
  stored: WorkerConfigOverrideDto | null | undefined;
  /** Whether the caller may reset it (mutation `workers.configure`, with worker control supported). */
  canReset: boolean;
}

/** The configuration of a key no instance of which is live: what is stored, and Reset. */
function NoInstanceConfig({
  queue,
  workerKey,
  stored,
  canReset,
}: NoInstanceConfigProps) {
  const t = useText(WORKER_CONFIG_TEXT);
  const f = useFormat();
  const api = useApiClient();
  const [confirming, setConfirming] = useState(false);
  const reset = useApiMutation({
    mutationFn: () => resetWorkerConfig(api, queue, workerKey),
    invalidate: workerInvalidations(queue),
    successMessage: t("reset", { key: workerKey }),
    toastErrors: false,
  });
  const values = stored
    ? WORKER_CONFIG_KEYS.flatMap((setting) => {
        const value = stored.values[setting];
        return value === undefined ? [] : [{ setting, value }];
      })
    : [];
  // When the stored override was written, for its sentence's `<time>` tag.
  const storedAt = stored ? <RelativeTime value={stored.updatedAt} /> : null;
  // Nothing to reset when the listing says nothing is stored.
  const offerReset = canReset && stored !== null;

  return (
    <div data-testid="worker-config-offline">
      <p className="muted">{t("offline")}</p>
      {stored === null ? (
        <p data-testid="worker-config-none-stored">{t("noneStored")}</p>
      ) : stored !== undefined ? (
        <>
          <p data-testid="worker-config-stored">
            {t.rich("stored", {
              seq: String(stored.seq),
              time: () => storedAt,
            })}
          </p>
          {values.length > 0 && (
            <KeyValue
              items={values.map(({ setting, value }) => ({
                key: setting,
                label: <code>{setting}</code>,
                value: formatSetting(setting, value, t, f),
              }))}
            />
          )}
        </>
      ) : null}
      {offerReset && (
        <Button
          size="sm"
          variant="danger"
          onClick={() => setConfirming(true)}
        >
          {t("resetOpen")}
        </Button>
      )}
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("resetTitle", { key: workerKey })}
        description={t("resetDescription")}
        confirmLabel={t("resetConfirm")}
        pendingLabel={t("resetting")}
        variant="danger"
        onConfirm={() => reset.mutateAsync()}
      />
    </div>
  );
}
