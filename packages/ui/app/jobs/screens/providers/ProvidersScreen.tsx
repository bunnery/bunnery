import type { ProviderDto } from "../../api/types";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  getProviderSchema,
  listProviders,
  providerKeys,
} from "../../api/providers";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { ErrorView } from "../../components/ErrorView";
import { JsonView } from "../../../kit/components/JsonView";
import { KeyValue } from "../../../kit/components/KeyValue";
import { ProblemBanner } from "../../components/ProblemBanner";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { ISOLATION_TEXT, isolationDeclaredText } from "../isolation";
import { useApiClient } from "../../context";
import { displayText } from "../../format";
import { usePollInterval } from "../../live";
import { useCan } from "../../meta/hooks";
import { POLL_INTERVAL_MS } from "../../queryClient";
import { useCanMutate } from "../queues/gating";
import { providerFacet, providerReadiness } from "./providerText";
import { PROVIDERS_TEXT } from "./text";
import { TestConnection } from "./TestConnection";

/** How often the list is re-read: a provider's readiness changes as its config validates. */
const REFRESH_MS = POLL_INTERVAL_MS * 2;

/**
 * `/providers`: the compute providers configured in the API's process
 * (`GET /providers`), each with its readiness, its secret-free facts, "Test
 * connection" where it has a preflight, and its config schema where it
 * publishes one.
 *
 * Routed only where the caller may read providers (`providers.read`, opt-in)
 * and the API serves them (`features.providers`, off in `runner` mode); the
 * nav entry follows the same rule.
 */
export function ProvidersScreen() {
  const t = useText(PROVIDERS_TEXT);
  const api = useApiClient();
  const canRead = useCan("providers.read");
  const canMutate = useCanMutate();
  const canValidate = canMutate("providers.validate");
  const refetchInterval = usePollInterval(REFRESH_MS);
  const list = useQuery({
    queryKey: providerKeys.list,
    queryFn: ({ signal }) => listProviders(api, signal),
    refetchInterval,
    enabled: canRead,
  });
  return (
    <div
      className="screen"
      data-testid="providers-screen"
    >
      <PageHeader title={t("title")} />
      {!canRead ? (
        <EmptyState
          title={t("forbiddenTitle")}
          description={t("forbiddenDescription")}
        />
      ) : list.isPending ? (
        <Spinner
          label={t("loading")}
          showLabel
        />
      ) : list.isError ? (
        <ErrorView
          error={list.error}
          title={t("loadFailed")}
          onRetry={() => void list.refetch()}
        />
      ) : list.data.providers.length === 0 ? (
        <EmptyState
          title={t("emptyTitle")}
          description={t("emptyDescription")}
        />
      ) : (
        <>
          <p
            className="muted"
            data-testid="providers-api"
          >
            {t("apiVersions", {
              core: displayText(list.data.api.core),
              summon: displayText(list.data.api.summon),
              execute: displayText(list.data.api.execute),
            })}
          </p>
          <div className="providers-list">
            {list.data.providers.map((provider) => (
              <ProviderCard
                key={provider.id}
                provider={provider}
                canValidate={canValidate}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Props of {@link ProviderCard}. */
interface ProviderCardProps {
  /** The provider. */
  provider: ProviderDto;
  /** Whether the caller may run "Test connection" (`providers.validate`, not read-only). */
  canValidate: boolean;
}

/** One provider: who it is, its readiness and facts, and what can be done with it. */
function ProviderCard({ provider, canValidate }: ProviderCardProps) {
  const t = useText(PROVIDERS_TEXT);
  const readiness = providerReadiness(provider.readiness);
  const name = displayText(
    provider.provider.displayName ?? provider.provider.kind,
  );
  const facts = Object.entries(provider.facts);
  const isolation = useText(ISOLATION_TEXT);
  // Only a ready summon facet has a declaration to show: an absent one
  // then means it declares none.
  const showIsolation =
    provider.readiness === "ready" && provider.facets.includes("summon");
  return (
    <Card title={name}>
      <div data-testid={`provider-${provider.id}`}>
        <KeyValue
          items={[
            {
              key: "readiness",
              label: t("readiness"),
              value: (
                <Badge
                  tone={readiness.tone}
                  title={readiness.hint}
                  testId="provider-readiness"
                >
                  {readiness.label}
                </Badge>
              ),
              hint: readiness.hint,
            },
            {
              key: "facets",
              label: t("facets"),
              value:
                provider.facets.length === 0 ? (
                  <span className="muted">{t("facetsNone")}</span>
                ) : (
                  <span>
                    {provider.facets.map((facet) => (
                      <Badge
                        key={facet}
                        tone="neutral"
                        title={providerFacet(facet).hint}
                        testId={`provider-facet-${facet}`}
                      >
                        {providerFacet(facet).label}
                      </Badge>
                    ))}
                  </span>
                ),
              hint: t("facetsHint"),
            },
            ...(showIsolation
              ? [
                  {
                    key: "isolation",
                    label: isolation("label"),
                    value: (
                      <span
                        data-testid="provider-isolation"
                        className={
                          provider.isolation === undefined ? "muted" : undefined
                        }
                      >
                        {isolationDeclaredText(provider.isolation)}
                      </span>
                    ),
                    hint: isolation("hint"),
                  },
                ]
              : []),
            {
              key: "id",
              label: t("id"),
              value: <code>{displayText(provider.id)}</code>,
            },
            {
              key: "package",
              label: t("package"),
              value: (
                <span>
                  <code>{displayText(provider.provider.name)}</code>{" "}
                  {displayText(provider.provider.version)}
                </span>
              ),
            },
            ...facts.map(([key, value]) => ({
              key: `fact-${key}`,
              label: displayText(key),
              value: <code>{displayText(value)}</code>,
            })),
          ]}
        />
        {canValidate && provider.preflight && (
          <TestConnection
            providerId={provider.id}
            label={name}
          />
        )}
        {provider.configSchema && <ConfigSchema providerId={provider.id} />}
      </div>
    </Card>
  );
}

/**
 * A provider's config schema, read only when asked for: secret-free JSON
 * Schema, shown as it is (there is no route that sets a provider's config).
 */
function ConfigSchema({ providerId }: { providerId: string }) {
  const t = useText(PROVIDERS_TEXT);
  const api = useApiClient();
  const [open, setOpen] = useState(false);
  const schema = useQuery({
    queryKey: providerKeys.schema(providerId),
    queryFn: ({ signal }) => getProviderSchema(api, providerId, signal),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return (
    <div className="provider-schema">
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {open ? t("schemaHide") : t("schemaShow")}
      </Button>
      {open &&
        (schema.isPending ? (
          <Spinner label={t("schemaLoading")} />
        ) : schema.isError ? (
          <ProblemBanner
            error={schema.error}
            title={t("schemaLoadFailed")}
          />
        ) : (
          <div data-testid="provider-schema">
            <JsonView
              value={schema.data.schema}
              label={t("schemaLabel", { id: providerId })}
              // Opened to read it: show properties and their constraints.
              expandDepth={4}
            />
          </div>
        ))}
    </div>
  );
}
