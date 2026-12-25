/**
 * The chain's state (ui.md §8, control-plane.md §6.2): the latest signed
 * checkpoint, and on demand the verification (`GET /audit/verify`, which
 * recomputes every hash): checked or broken, the first problem first, the
 * external sinks, and intents with no done entry, reconciled.
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { ErrorView } from "../../components/ErrorView";
import { when } from "../../components/urlParams";
import { useSecurityClient } from "../../context";
import { auditKeys } from "./auditQueries";
import { AUDIT_VERIFY_TEXT } from "./text";

/** What the external sinks' state means, for people: its message. */
const EXTERNAL: Readonly<
  Record<string, keyof typeof AUDIT_VERIFY_TEXT.messages>
> = {
  "none-configured": "externalNone",
  checked: "externalChecked",
  "write-only": "externalWriteOnly",
};

/** See the module's description. */
export function AuditVerify() {
  const t = useText(AUDIT_VERIFY_TEXT);
  const { client } = useSecurityClient();
  const [asked, setAsked] = useState(false);
  const checkpoint = useQuery({
    queryKey: auditKeys.checkpoint(),
    queryFn: async ({ signal }) =>
      (
        await dataOf(
          client.get("/audit/checkpoints", { query: { limit: 1 }, signal }),
        )
      ).items[0] ?? null,
  });
  const verify = useQuery({
    queryKey: auditKeys.verify(),
    enabled: asked,
    staleTime: 0,
    gcTime: 0,
    queryFn: ({ signal }) => dataOf(client.get("/audit/verify", { signal })),
  });
  const result = verify.data;
  const external = result === undefined ? undefined : EXTERNAL[result.external];
  return (
    <section
      className="card"
      aria-label={t("chain")}
      data-testid="audit-chain"
    >
      <div className="card-header">
        <h2 className="card-title">{t("chain")}</h2>
        <div className="card-actions">
          <Button
            size="sm"
            data-testid="audit-verify"
            disabled={verify.isFetching}
            onClick={() => {
              if (asked) void verify.refetch();
              else setAsked(true);
            }}
          >
            {verify.isFetching ? t("verifying") : t("verify")}
          </Button>
        </div>
      </div>
      <div className="card-body">
        <p data-testid="audit-checkpoint">
          {checkpoint.data === undefined
            ? t("readingCheckpoint")
            : checkpoint.data === null
              ? t("noCheckpoint")
              : t("checkpoint", {
                  n: checkpoint.data.n,
                  at: when(checkpoint.data.at),
                  keyId: checkpoint.data.keyId,
                })}
        </p>
        {verify.isError ? (
          <ErrorView
            error={verify.error}
            title={t("verifyFailed")}
          />
        ) : null}
        {result === undefined ? null : (
          <div data-testid="audit-verdict">
            <p>
              {result.ok ? (
                <Badge tone="success">{t("intact")}</Badge>
              ) : (
                <Badge tone="danger">{t("broken")}</Badge>
              )}{" "}
              {result.first === null
                ? t("checked", {
                    entries: result.checked,
                    checkpoints: result.checkpoints.checked,
                  })
                : t("checkedRange", {
                    entries: result.checked,
                    first: result.first,
                    last: result.last ?? result.first,
                    checkpoints: result.checkpoints.checked,
                  })}
            </p>
            <p>{external === undefined ? result.external : t(external)}</p>
            {result.problems.length === 0 ? null : (
              <ul data-testid="audit-problems">
                {result.problems.map((problem, index) => (
                  <li key={`${problem.n}-${index}`}>
                    {problem.source === undefined
                      ? t("problem", {
                          n: problem.n,
                          reason: problem.reason,
                          detail: problem.detail,
                        })
                      : t("problemFrom", {
                          n: problem.n,
                          reason: problem.reason,
                          detail: problem.detail,
                          source: problem.source,
                        })}
                  </li>
                ))}
              </ul>
            )}
            {result.unconfirmed.length === 0 ? null : (
              <>
                <h3>{t("unconfirmedTitle")}</h3>
                <ul data-testid="audit-unconfirmed">
                  {result.unconfirmed.map((item) => (
                    <li key={item.n}>
                      {t(
                        item.status === "completed-unconfirmed"
                          ? "unconfirmedThere"
                          : "unconfirmedNotApplied",
                        { n: item.n, action: item.action, scope: item.scope },
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
