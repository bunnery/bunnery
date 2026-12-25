/**
 * A new agent's key (ui.md §8, `POST /agents`, a step-up): for a service
 * (the scope's when the scope is one), with an optional id and name; the
 * answer's secret is shown once, with what to configure the agent with.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { PageHeader } from "../../../kit/components/PageHeader";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { SecretOnce } from "../../components/SecretOnce";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { withStepUp } from "../../stepUp";
import { AGENT_NEW_TEXT } from "./agentNewText";

/** Props of {@link AgentNew}. */
export interface AgentNewProps {
  /** The scope on screen: a service's pre-fills the form. */
  scope: string;
}

/** An agent id: letters, digits, `_` and `-`, 1 to 64. */
const AGENT_ID = /^[\w-]{1,64}$/;

/** See the module's description. */
export function AgentNew({ scope }: AgentNewProps) {
  const t = useText(AGENT_NEW_TEXT);
  const { client } = useSecurityClient();
  const queryClient = useQueryClient();
  const [service, setService] = useState(
    scope.startsWith("service:") ? scope.slice("service:".length) : "",
  );
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);
  const services = useQuery({
    queryKey: ["agents", "services"],
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      dataOf(client.get("/services", { query: { limit: 200 }, signal })),
  });
  const scopeQuery = `scope=${encodeURIComponent(scope)}`;
  const submit = async () => {
    setError(null);
    if (service.trim() === "") {
      setError(t("serviceRequired"));
      return;
    }
    if (id !== "" && !AGENT_ID.test(id)) {
      setError(t("idInvalid"));
      return;
    }
    setBusy(true);
    try {
      const answer = await withStepUp(() =>
        dataOf(
          client.post("/agents", {
            body: {
              service: service.trim(),
              ...(id === "" ? {} : { id }),
              ...(name.trim() === "" ? {} : { name: name.trim() }),
            },
          }),
        ),
      );
      setMade({ id: answer.agent.id, secret: answer.secret });
      await queryClient.invalidateQueries({ queryKey: ["agents"] });
    } catch (failure) {
      setError(
        isApiError(failure) ? (failure.detail ?? failure.title) : t("failed"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="screen"
      data-testid="agent-new"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="agents"
            to={`/agents?${scopeQuery}`}
          >
            {t("breadcrumb")}
          </Link>,
        ]}
        title={t("title")}
      />
      {made !== null ? (
        <>
          <SecretOnce
            label={t("secretLabel")}
            secret={made.secret}
            use={t("secretUse", { id: made.id })}
            onDone={() => setMade(null)}
          />
          <p>
            <Link to={`/agents/${encodeURIComponent(made.id)}?${scopeQuery}`}>
              {t("open", { id: made.id })}
            </Link>
          </p>
        </>
      ) : (
        <form
          aria-label={t("title")}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Card title={t("card")}>
            <div className="form-grid">
              <label className="field">
                <span className="field-label">{t("service")}</span>
                <input
                  placeholder={t("servicePlaceholder")}
                  className="input"
                  list="agent-services"
                  value={service}
                  required
                  data-testid="agent-service"
                  onChange={(e) => setService(e.target.value)}
                />
                <datalist id="agent-services">
                  {(services.data?.items ?? []).map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                    >
                      {item.name}
                    </option>
                  ))}
                </datalist>
              </label>
              <label className="field">
                <span className="field-label">{t("id")}</span>
                <input
                  placeholder={t("idPlaceholder")}
                  className="input"
                  value={id}
                  data-testid="agent-id"
                  onChange={(e) => setId(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">{t("name")}</span>
                <input
                  placeholder={t("namePlaceholder")}
                  className="input"
                  value={name}
                  data-testid="agent-name"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            </div>
          </Card>
          <div className="action-bar">
            {error === null ? null : <p role="alert">{error}</p>}
            <div className="action-bar-actions">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={busy}
                data-testid="agent-create"
              >
                {busy ? t("making") : t("make")}
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
