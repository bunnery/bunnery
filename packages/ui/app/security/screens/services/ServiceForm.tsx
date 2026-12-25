/**
 * `/services/new` and `/services/:id` (ui.md §3): a service's record — its
 * name, groups (which scopes it inherits from, outermost first by the
 * groups' nesting), environment, hosts, topology, labels and whether
 * publishing it asks for a step-up. Saved at the revision read: someone
 * else's change since is a `409`, shown with a reload; a group that does
 * not exist, or a policy that no longer compiles under the new groups, is a
 * `422` with its issues. **Delete** behind a confirmation. Read-only
 * without `services:write` on the service's own scope (a binding on a
 * group above covers it); creating one needs it on global.
 */
import type { ReactNode } from "react";
import type { ServiceDto } from "./queries";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { ConfirmDialog } from "../../../kit/components/ConfirmDialog";
import { Field } from "../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../kit/components/inputs";
import { JsonEditor } from "../../../kit/components/JsonEditor";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ProblemBanner } from "../../../kit/components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { useToast } from "../../../kit/components/toast";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { useNavigate, useParams } from "../../routing";
import { useGlobalCanFn } from "../../meta/hooks";
import { SCOPE_PARAM } from "../../scope/scope";
import { withStepUp } from "../../stepUp";
import { isConflict } from "../lists/policy";
import { servicesKeys, useAllGroups, useCanOn } from "./queries";
import { ServiceCaptcha } from "./ServiceCaptcha";
import { SERVICE_FORM_TEXT } from "./serviceFormText";
import { ServicesNav } from "./ServicesNav";

/** The service's id in the delete confirmation, as code. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** The form's fields. */
interface Draft {
  /** The id (a new service's only). */
  id: string;
  /** The name. */
  name: string;
  /** The groups. */
  groups: string[];
  /** The environment. */
  environment: string;
  /** The hosts, one per line. */
  hosts: string;
  /** The topology. */
  topology: "a" | "b" | "c";
  /** The labels, as JSON. */
  labels: string;
  /** Whether publishing asks for a step-up. */
  requireStepUp: boolean;
}

/** A form's fields from a service (or empty). */
function draftOf(service: ServiceDto | undefined): Draft {
  return {
    id: service?.id ?? "",
    name: service?.name ?? "",
    groups: [...(service?.groups ?? [])],
    environment: service?.environment ?? "",
    hosts: (service?.hosts ?? []).join("\n"),
    topology: service?.topology ?? "a",
    labels: JSON.stringify(service?.labels ?? {}, null, 2),
    requireStepUp: service?.requireStepUp ?? false,
  };
}

/** See the module's description. */
export function ServiceForm() {
  const t = useText(SERVICE_FORM_TEXT);
  const { id } = useParams<{ id?: string }>();
  const creating = id === undefined || id === "new";
  const { client } = useSecurityClient();
  const service = useQuery({
    queryKey: servicesKeys.service(id ?? ""),
    enabled: !creating,
    queryFn: ({ signal }) =>
      dataOf(client.get("/services/:id", { params: { id: id! }, signal })),
  });
  if (!creating && service.isPending) return <Spinner label={t("loading")} />;
  if (!creating && service.isError)
    return (
      <div className="screen">
        <ErrorView
          error={service.error}
          title={t("readFailed")}
          onRetry={() => void service.refetch()}
        />
      </div>
    );
  return (
    <ServiceFormView
      // A reload after a conflict starts the form again.
      key={`${id ?? "new"}:${service.data?.revision ?? 0}`}
      service={creating ? undefined : service.data}
      onReload={() => void service.refetch()}
    />
  );
}

/** The form over a read service (or a new one). */
function ServiceFormView({
  service,
  onReload,
}: {
  service: ServiceDto | undefined;
  onReload: () => void;
}) {
  const t = useText(SERVICE_FORM_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const groups = useAllGroups();
  const canAgents = useGlobalCanFn()("agents:read");
  // A new service needs the right on global; an existing one, on its own scope.
  const canWrite = useCanOn(
    service === undefined ? "global" : `service:${service.id}`,
    "services:write",
  );
  const [draft, setDraft] = useState<Draft>(() => draftOf(service));
  const [error, setError] = useState<unknown>(null);
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  let labels: Record<string, string> | null = null;
  try {
    const parsed = JSON.parse(draft.labels) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
      labels = parsed as Record<string, string>;
  } catch {
    labels = null;
  }
  const set = (patch: Partial<Draft>) =>
    setDraft((old) => ({ ...old, ...patch }));
  const save = async () => {
    if (labels === null) return;
    setSaving(true);
    setError(null);
    const body = {
      name: draft.name,
      groups: draft.groups,
      environment: draft.environment,
      hosts: draft.hosts
        .split("\n")
        .map((host) => host.trim())
        .filter((host) => host !== ""),
      topology: draft.topology,
      labels,
      requireStepUp: draft.requireStepUp,
    };
    try {
      const saved = await withStepUp(() =>
        service === undefined
          ? dataOf(
              client.post("/services", {
                body: { ...body, ...(draft.id === "" ? {} : { id: draft.id }) },
              }),
            )
          : dataOf(
              client.put("/services/:id", {
                params: { id: service.id },
                body: { ...body, revision: service.revision },
              }),
            ),
      );
      await queryClient.invalidateQueries({ queryKey: servicesKeys.all() });
      toast.success(service === undefined ? t("created") : t("saved"));
      if (service === undefined)
        navigate(`/services/${encodeURIComponent(saved.id)}`);
    } catch (caught) {
      if (isConflict(caught)) setConflict(true);
      else setError(caught);
    } finally {
      setSaving(false);
    }
  };
  const allGroups = groups.data ?? [];
  return (
    <div
      className="screen"
      data-testid="service-form"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="services"
            to="/services"
          >
            {t("breadcrumb")}
          </Link>,
        ]}
        title={
          service === undefined
            ? t("newTitle")
            : t("title", { name: service.name })
        }
        {...(service === undefined
          ? {}
          : {
              actions: (
                <Link
                  className="btn btn-secondary btn-sm"
                  to={`/policies?${SCOPE_PARAM}=${encodeURIComponent(`service:${service.id}`)}`}
                >
                  {t("itsPolicy")}
                </Link>
              ),
            })}
      />
      <ServicesNav current="services" />
      {conflict ? (
        <div
          className="notice"
          role="alert"
          data-testid="service-conflict"
        >
          <p>{service === undefined ? t("idTaken") : t("changedSince")}</p>
          {service === undefined ? null : (
            <Button
              size="sm"
              onClick={onReload}
            >
              {t("reload")}
            </Button>
          )}
        </div>
      ) : null}
      {error === null ? null : (
        <ProblemBanner
          error={error}
          title={t("saveFailed")}
          isApiError={isApiError}
          onDismiss={() => setError(null)}
        />
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Card title={t("card")}>
          <div className="form-grid">
            {service === undefined ? (
              <Field
                label={t("id")}
                hint={t("idHint")}
              >
                <TextInput
                  placeholder={t("idPlaceholder")}
                  data-testid="service-id"
                  disabled={!canWrite}
                  value={draft.id}
                  onChange={(value) => set({ id: value })}
                />
              </Field>
            ) : null}
            <Field
              label={t("name")}
              required
            >
              <TextInput
                placeholder={t("namePlaceholder")}
                data-testid="service-name"
                disabled={!canWrite}
                value={draft.name}
                onChange={(value) => set({ name: value })}
              />
            </Field>
            <fieldset
              className="form-grid-wide services-groups"
              data-testid="service-groups"
            >
              <legend>{t("groups")}</legend>
              {groups.isPending ? (
                <Spinner
                  label={t("groupsLoading")}
                  showLabel
                />
              ) : groups.isError ? (
                <ErrorView
                  error={groups.error}
                  title={t("groupsReadFailed")}
                  onRetry={() => void groups.refetch()}
                />
              ) : allGroups.length === 0 ? (
                <p className="field-hint">{t("noGroup")}</p>
              ) : (
                allGroups.map((group) => (
                  <Checkbox
                    key={group.id}
                    label={t("group", { name: group.name, id: group.id })}
                    disabled={!canWrite}
                    checked={draft.groups.includes(group.id)}
                    onChange={(checked) =>
                      set({
                        groups: checked
                          ? [...draft.groups, group.id]
                          : draft.groups.filter((g) => g !== group.id),
                      })
                    }
                  />
                ))
              )}
            </fieldset>
            <Field label={t("environment")}>
              <TextInput
                placeholder={t("environmentPlaceholder")}
                data-testid="service-environment"
                disabled={!canWrite}
                value={draft.environment}
                onChange={(value) => set({ environment: value })}
              />
            </Field>
            <Field
              label={t("hosts")}
              hint={t("hostsHint")}
              className="form-grid-wide"
            >
              {(control) => (
                <textarea
                  placeholder={t("hostsPlaceholder")}
                  {...control}
                  className="input"
                  rows={3}
                  data-testid="service-hosts"
                  disabled={!canWrite}
                  value={draft.hosts}
                  onChange={(event) => set({ hosts: event.target.value })}
                />
              )}
            </Field>
            <Field
              label={t("topology")}
              hint={t("topologyHint")}
            >
              <Select
                alwaysSet
                className="input--sm"
                data-testid="service-topology"
                disabled={!canWrite}
                options={[
                  { value: "a", label: "a" },
                  { value: "b", label: "b" },
                  { value: "c", label: "c" },
                ]}
                value={draft.topology}
                onChange={(value) => set({ topology: value })}
              />
            </Field>
            <Field
              label={t("labels")}
              hint={t("labelsHint")}
              className="form-grid-wide"
              {...(labels === null ? { error: t("labelsInvalid") } : {})}
            >
              <JsonEditor
                placeholder={t("labelsPlaceholder")}
                value={draft.labels}
                rows={4}
                readOnly={!canWrite}
                onChange={(state) => set({ labels: state.text })}
              />
            </Field>
            <Checkbox
              className="form-grid-wide"
              label={t("requireStepUp")}
              disabled={!canWrite}
              checked={draft.requireStepUp}
              onChange={(checked) => set({ requireStepUp: checked })}
            />
          </div>
        </Card>
        {canWrite ? (
          <div className="action-bar">
            <div className="action-bar-actions">
              <Button
                type="submit"
                variant="primary"
                data-testid="service-save"
                disabled={saving || draft.name.trim() === "" || labels === null}
              >
                {saving
                  ? t("saving")
                  : service === undefined
                    ? t("create")
                    : t("save")}
              </Button>
              {service === undefined ? null : (
                <Button
                  variant="danger"
                  data-testid="service-delete"
                  onClick={() => setDeleting(true)}
                >
                  {t("delete")}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </form>
      {service !== undefined && canAgents ? (
        <ServiceCaptcha service={service.id} />
      ) : null}
      {service === undefined ? null : (
        <ConfirmDialog
          open={deleting}
          onClose={() => setDeleting(false)}
          title={t("deleteTitle", { name: service.name })}
          description={t("deleteDescription")}
          confirmLabel={t("deleteConfirm")}
          pendingLabel={t("deleting")}
          variant="danger"
          confirmText={service.id}
          confirmTextLabel={t.rich("deleteType", {
            id: service.id,
            code: codeTag,
          })}
          isApiError={isApiError}
          onConfirm={async () => {
            try {
              await withStepUp(() =>
                dataOf(
                  client.delete("/services/:id", {
                    params: { id: service.id },
                    query: { revision: service.revision },
                  }),
                ),
              );
            } catch (caught) {
              if (isConflict(caught)) {
                setDeleting(false);
                setConflict(true);
                return;
              }
              throw caught;
            }
            await queryClient.invalidateQueries({
              queryKey: servicesKeys.all(),
            });
            toast.success(t("deleted"));
            navigate("/services");
          }}
        />
      )}
    </div>
  );
}
