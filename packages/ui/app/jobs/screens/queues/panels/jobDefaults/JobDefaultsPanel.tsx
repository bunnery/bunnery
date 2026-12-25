import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  JOB_DEFAULT_KEYS,
  JOB_DEFAULTS_APPLY_STATES,
} from "../../../../api/contract";
import { getJobDefaults, jobDefaultsKey } from "../../../../api/jobDefaults";
import { Badge } from "../../../../../kit/components/Badge";
import { Button } from "../../../../../kit/components/Button";
import { KeyValue } from "../../../../../kit/components/KeyValue";
import { ProblemBanner } from "../../../../components/ProblemBanner";
import { Spinner } from "../../../../../kit/components/Spinner";
import { Table } from "../../../../../kit/components/Table";
import { useFormat, useText } from "../../../../../kit/i18n";
import { useApiClient } from "../../../../context";
import { formatMs } from "../../duration";
import { useRefreshInterval } from "../../live";
import { ApplyDefaultsDialog } from "./ApplyDefaultsDialog";
import { describeValue, KEY_TEXT } from "./draft";
import { JobDefaultsDialog } from "./JobDefaultsDialog";
import { JOB_DEFAULTS_TEXT } from "./text";
import { codeTag, relativeTimeTag } from "../../../../components/tags";
import { STATE_TEXT, stateLabel } from "../../../../components/stateText";

/** Props of {@link JobDefaultsPanel}. */
export interface JobDefaultsPanelProps {
  /** The queue. */
  queue: string;
  /** Whether Settings… is offered: mutation `queues.defaults`. */
  canEdit: boolean;
  /** Whether Apply to pending jobs… is offered: mutation `queues.applyDefaults`. Independent of `canEdit`. */
  canApply: boolean;
}

/** Which dialog is open. */
type OpenDialog = "settings" | "apply" | null;

/**
 * A queue's job defaults: a read-only table of every option — what a job
 * added now gets, what the code asks for, and the stored override — with the
 * jobs pending in the states the apply action rewrites, and, when permitted,
 * Settings… (edit) and Apply to N pending jobs… (a separate action).
 */
export function JobDefaultsPanel({
  queue,
  canEdit,
  canApply,
}: JobDefaultsPanelProps) {
  const api = useApiClient();
  const interval = useRefreshInterval("counts");
  const [open, setOpen] = useState<OpenDialog>(null);
  const t = useText(JOB_DEFAULTS_TEXT);
  const ts = useText(STATE_TEXT);
  const f = useFormat();
  const count = (value: number) =>
    f.number(value, { maximumFractionDigits: 0 });
  const read = useQuery({
    queryKey: jobDefaultsKey(queue),
    queryFn: ({ signal }) => getJobDefaults(api, queue, signal),
    // The pending counts move with the queue; the defaults themselves change
    // only by a save, after which the key is invalidated.
    refetchInterval: open === null ? interval : false,
  });
  // The dialog returns focus to the button that opened it.
  const close = () => setOpen(null);

  if (read.data === undefined) {
    return read.isError ? (
      <ProblemBanner
        error={read.error}
        title={t("loadFailed")}
        onRetry={() => void read.refetch()}
      />
    ) : (
      <Spinner
        label={t("loading")}
        showLabel
      />
    );
  }
  const defaults = read.data;
  const { total } = defaults.pending;
  const nothingOverridden = defaults.overridden.length === 0;
  const { updatedAt } = defaults;

  return (
    <div
      className="job-defaults"
      data-testid="job-defaults-panel"
    >
      <p>
        {t.rich("intro", {
          code: codeTag,
          time: formatMs(defaults.propagationMs),
        })}
      </p>
      <Table label={t("tableLabel")}>
        <thead>
          <tr>
            <th scope="col">{t("optionHeader")}</th>
            <th scope="col">{t("getsHeader")}</th>
            <th scope="col">{t("codeHeader")}</th>
            <th scope="col">{t("overrideHeader")}</th>
          </tr>
        </thead>
        <tbody>
          {JOB_DEFAULT_KEYS.map((key) => {
            const overridden = defaults.overridden.includes(key);
            return (
              <tr
                key={key}
                data-testid={`job-default-row-${key}`}
              >
                <th
                  scope="row"
                  title={t(KEY_TEXT[key].hint)}
                >
                  {t(KEY_TEXT[key].label)}
                </th>
                <td>{describeValue(key, defaults.effective[key])}</td>
                <td>{describeValue(key, defaults.code[key])}</td>
                <td>
                  {overridden ? (
                    <Badge tone="accent">{t("overridden")}</Badge>
                  ) : (
                    <span className="muted">{t("codeValue")}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="muted job-defaults-note">
        {t("codeSourceHint")}
        {updatedAt !== undefined && (
          <>
            {" "}
            {t.rich("lastChanged", {
              relative: relativeTimeTag(updatedAt),
            })}
          </>
        )}
      </p>
      <h3 className="job-defaults-heading">{t("pendingHeading")}</h3>
      <KeyValue
        className="job-defaults-pending"
        items={[
          ...JOB_DEFAULTS_APPLY_STATES.map((state) => ({
            key: state,
            label: stateLabel(ts, state),
            value: count(defaults.pending[state]),
          })),
          { key: "total", label: t("total"), value: count(total) },
        ]}
      />
      <p className="muted">{t("pendingNote")}</p>
      <div className="form-actions">
        {canEdit && (
          <Button onClick={() => setOpen("settings")}>{t("settings")}</Button>
        )}
        {canApply && !nothingOverridden && total > 0 && (
          <Button
            variant="danger"
            onClick={() => setOpen("apply")}
          >
            {t("applyTo", { count: total })}
          </Button>
        )}
      </div>
      {canApply && (nothingOverridden || total === 0) && (
        <p
          className="muted"
          data-testid="apply-unavailable"
        >
          {nothingOverridden ? t("nothingOverridden") : t("noPending")}
        </p>
      )}
      {open === "settings" && (
        <JobDefaultsDialog
          queue={queue}
          defaults={defaults}
          onClose={close}
        />
      )}
      {open === "apply" && (
        <ApplyDefaultsDialog
          queue={queue}
          defaults={defaults}
          onClose={close}
        />
      )}
    </div>
  );
}
