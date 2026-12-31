/**
 * Test a request (ui.md §4.5, `POST /rules/test`, `rules:test`): a request
 * described in a form, or pasted as a raw HTTP request or a `curl` command,
 * with the socket peer and the service's trust-proxy setting, the caller's
 * identity, what to assume of the address and of the counters, run through
 * a service's effective policy (or with the scope's draft in its place),
 * with no side effect. The result: the decision, every rule that matched,
 * how the client was resolved and through which hops, the keys it counts
 * against, the crawler verdict, every step in order, and what the test
 * could not evaluate. The control plane keeps nothing of it. The form is
 * four cards of form grid (the request, where it comes from, who is
 * calling, what to assume), short fields sized to what they hold, with
 * **Test** in a sticky action bar (layout PR 5d).
 */
import type { ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Table } from "../../../kit/components/Table";
import { getText, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import type { Routes } from "../../api/routes.gen";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { Link } from "../../router";
import { scopeLabel } from "../../scope/scope";
import { serviceOf } from "../lists/policy";
import { headersOf, parseCurl, parseRawRequest } from "./requestParse";
import { actionText } from "../../actionText";
import { oneOf } from "../../json";
import { RULE_TEST_TEXT } from "./ruleTestText";

/** `POST /rules/test`'s body. */
type RuleTestBody = Routes["POST /rules/test"]["body"];
/** Its answer. */
type RuleTestResult = Routes["POST /rules/test"]["responses"][200];

/** Props of {@link RuleTest}. */
export interface RuleTestProps {
  /** The scope on screen: a service's pre-fills the service; its draft may stand in. */
  scope: string;
}

/** How the test trusts a proxy: not, every one, by hops, or by ranges. */
const TRUST_KINDS = ["off", "on", "hops", "ranges"] as const;

/** The form, as typed. */
interface TestForm {
  service: string;
  useDraft: boolean;
  method: string;
  path: string;
  headers: string;
  peer: string;
  trust: (typeof TRUST_KINDS)[number];
  trustValue: string;
  clientIpHeader: string;
  user: string;
  apiKey: string;
  tenant: string;
  session: string;
  routeKey: string;
  profile: string;
  country: string;
  asn: string;
  classes: string;
  score: string;
  limits: string;
}

/** The form's start. */
function emptyForm(service: string): TestForm {
  return {
    service,
    useDraft: false,
    method: "GET",
    path: "/",
    headers: "user-agent: Mozilla/5.0",
    peer: "203.0.113.10",
    trust: "off",
    trustValue: "",
    clientIpHeader: "",
    user: "",
    apiKey: "",
    tenant: "",
    session: "",
    routeKey: "",
    profile: "",
    country: "",
    asn: "",
    classes: "",
    score: "",
    limits: "",
  };
}

/** The request body for `form`, or the first reason it cannot be sent. */
function testBody(form: TestForm, scope: string): RuleTestBody | string {
  const t = getText(RULE_TEST_TEXT);
  if (form.service.trim() === "") return t("chooseService");
  if (!form.path.startsWith("/")) return t("pathSlash");
  const headers = headersOf(form.headers);
  if (typeof headers === "string") return headers;
  let trustProxy: RuleTestBody["trustProxy"];
  if (form.trust === "on") trustProxy = true;
  else if (form.trust === "hops") {
    const hops = Number(form.trustValue);
    if (!Number.isInteger(hops) || hops < 0) return t("badHops");
    trustProxy = hops;
  } else if (form.trust === "ranges") {
    const ranges = form.trustValue
      .split(/[\s,]+/)
      .filter((item) => item !== "");
    if (ranges.length === 0) return t("noRanges");
    trustProxy = ranges;
  }
  const identity = {
    ...(form.user.trim() === "" ? {} : { user: form.user.trim() }),
    ...(form.apiKey.trim() === "" ? {} : { apiKey: form.apiKey.trim() }),
    ...(form.tenant.trim() === "" ? {} : { tenant: form.tenant.trim() }),
    ...(form.session.trim() === "" ? {} : { session: form.session.trim() }),
  };
  const intel: { country?: string; asn?: number; classes?: string[] } = {};
  if (form.country.trim() !== "")
    intel.country = form.country.trim().toUpperCase();
  if (form.asn.trim() !== "") {
    const asn = Number(form.asn);
    if (!Number.isInteger(asn) || asn < 0) return t("badAsn");
    intel.asn = asn;
  }
  const classes = form.classes.split(/[\s,]+/).filter((item) => item !== "");
  if (classes.length > 0) intel.classes = classes;
  const assume: { score?: number; limits?: Record<string, number> } = {};
  if (form.score.trim() !== "") {
    const score = Number(form.score);
    if (!Number.isFinite(score) || score < 0) return t("badScore");
    assume.score = score;
  }
  const limits: Record<string, number> = {};
  for (const line of form.limits.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const match = /^\s*([\w.-]+)\s*=\s*(\d+)\s*$/.exec(line);
    if (match === null) return t("badLimit", { line: line.trim() });
    limits[match[1]!] = Number(match[2]);
  }
  if (Object.keys(limits).length > 0) assume.limits = limits;
  return {
    service: form.service.trim(),
    ...(form.useDraft ? { draft: scope } : {}),
    method: form.method.trim().toUpperCase(),
    path: form.path,
    headers,
    peer: form.peer.trim(),
    ...(trustProxy === undefined ? {} : { trustProxy }),
    ...(form.clientIpHeader.trim() === ""
      ? {}
      : { clientIpHeader: form.clientIpHeader.trim() }),
    ...(Object.keys(identity).length === 0 ? {} : { identity }),
    ...(form.routeKey.trim() === "" ? {} : { routeKey: form.routeKey.trim() }),
    ...(form.profile.trim() === "" ? {} : { profile: form.profile.trim() }),
    ...(Object.keys(intel).length === 0 ? {} : { intel }),
    ...(Object.keys(assume).length === 0 ? {} : { assume }),
  };
}

/** A decision's badge tone. */
function tone(action: string) {
  if (action === "allow" || action === "log" || action === "tag")
    return "success";
  if (action === "challenge" || action === "captcha" || action === "delay")
    return "warning";
  return "danger";
}

/** A message's decision badge, in each tone. */
const BADGE_TAGS = {
  success: (children: ReactNode) => <Badge tone="success">{children}</Badge>,
  warning: (children: ReactNode) => <Badge tone="warning">{children}</Badge>,
  danger: (children: ReactNode) => <Badge tone="danger">{children}</Badge>,
} as const;

/** A message's `<code>`. */
function codeTag(children: ReactNode) {
  return <code>{children}</code>;
}

/** See the module's description. */
export function RuleTest({ scope }: RuleTestProps) {
  const { client } = useSecurityClient();
  const t = useText(RULE_TEST_TEXT);
  const [form, setForm] = useState<TestForm>(() =>
    emptyForm(serviceOf(scope) ?? ""),
  );
  const [paste, setPaste] = useState("");
  const [error, setError] = useState<string | null>(null);
  const services = useQuery({
    queryKey: ["rules", "services"],
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      dataOf(client.get("/services", { query: { limit: 200 }, signal })),
  });
  const test = useMutation({
    mutationFn: (body: RuleTestBody) =>
      dataOf(client.post("/rules/test", { body })),
  });
  const set = <K extends keyof TestForm>(key: K, value: TestForm[K]) =>
    setForm((old) => ({ ...old, [key]: value }));
  const field = (
    label: string,
    key: Exclude<keyof TestForm, "useDraft" | "trust">,
    example: string,
    size?: "sm" | "md",
  ) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className={size === undefined ? "input" : `input input--${size}`}
        value={form[key]}
        data-testid={`test-${key}`}
        placeholder={example}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const readPaste = () => {
    setError(null);
    const text = paste.trim();
    const read = text.startsWith("curl")
      ? parseCurl(text)
      : parseRawRequest(text);
    if (typeof read === "string") {
      setError(t("pasteRefused", { reason: read }));
      return;
    }
    setForm((old) => ({
      ...old,
      method: read.method,
      path: read.path,
      headers: Object.entries(read.headers)
        .map(([name, value]) => `${name}: ${value}`)
        .join("\n"),
    }));
  };
  const run = () => {
    setError(null);
    const body = testBody(form, scope);
    if (typeof body === "string") {
      setError(body);
      return;
    }
    test.mutate(body);
  };
  return (
    <div
      className="screen"
      data-testid="rule-test"
    >
      <PageHeader
        breadcrumb={[
          <Link
            key="rules"
            to={`/rules?scope=${encodeURIComponent(scope)}`}
          >
            {t("back")}
          </Link>,
        ]}
        title={t("title")}
        description={t("description")}
      />
      <Card title={t("pasteCard")}>
        <div className="form-grid">
          <label className="field form-grid-wide">
            <span className="field-label">{t("pasteLabel")}</span>
            <textarea
              placeholder={t("pastePlaceholder")}
              className="input"
              rows={4}
              value={paste}
              data-testid="test-paste"
              onChange={(e) => setPaste(e.target.value)}
            />
          </label>
          <div className="form-grid-wide">
            <Button
              size="sm"
              data-testid="test-read-paste"
              onClick={readPaste}
            >
              {t("fillForm")}
            </Button>
          </div>
        </div>
      </Card>
      <form
        className="rule-test-form"
        aria-label={t("request")}
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <Card title={t("request")}>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t("service")}</span>
              <input
                placeholder={t("servicePlaceholder")}
                className="input"
                list="test-services"
                value={form.service}
                data-testid="test-service"
                onChange={(e) => set("service", e.target.value)}
              />
              <datalist id="test-services">
                {(services.data?.items ?? []).map((item) => (
                  <option
                    key={item.id}
                    value={item.id}
                  />
                ))}
              </datalist>
            </label>
            <label className="form-grid-wide">
              <input
                type="checkbox"
                checked={form.useDraft}
                data-testid="test-use-draft"
                onChange={(e) => set("useDraft", e.target.checked)}
              />{" "}
              {t("useDraft", { scope: scopeLabel(scope) })}
            </label>
            {field(t("method"), "method", t("methodPlaceholder"), "sm")}
            {field(t("path"), "path", t("pathPlaceholder"))}
            <label className="field form-grid-wide">
              <span className="field-label">{t("headers")}</span>
              <textarea
                placeholder={t("headersPlaceholder")}
                className="input"
                rows={4}
                value={form.headers}
                data-testid="test-headers"
                onChange={(e) => set("headers", e.target.value)}
              />
            </label>
          </div>
        </Card>
        <Card title={t("whereFrom")}>
          <div className="form-grid">
            {field(t("peer"), "peer", t("peerPlaceholder"), "md")}
            <label className="field">
              <span className="field-label">{t("trust")}</span>
              <select
                data-always-set
                className="input input--md"
                value={form.trust}
                data-testid="test-trust"
                onChange={(e) => {
                  const trust = oneOf(TRUST_KINDS, e.target.value);
                  if (trust !== undefined) set("trust", trust);
                }}
              >
                <option value="off">{t("trustOff")}</option>
                <option value="on">{t("trustOn")}</option>
                <option value="hops">{t("trustHops")}</option>
                <option value="ranges">{t("trustRanges")}</option>
              </select>
            </label>
            {form.trust === "hops" || form.trust === "ranges"
              ? field(
                  form.trust === "hops" ? t("hops") : t("ranges"),
                  "trustValue",
                  form.trust === "hops"
                    ? t("hopsPlaceholder")
                    : t("rangesPlaceholder"),
                  form.trust === "hops" ? "sm" : undefined,
                )
              : null}
            {field(
              t("clientIpHeader"),
              "clientIpHeader",
              t("clientIpHeaderPlaceholder"),
            )}
          </div>
        </Card>
        <Card title={t("whoCalls")}>
          <div className="form-grid">
            {field(t("user"), "user", t("userPlaceholder"))}
            {field(t("apiKey"), "apiKey", t("apiKeyPlaceholder"))}
            {field(t("tenant"), "tenant", t("tenantPlaceholder"))}
            {field(t("session"), "session", t("sessionPlaceholder"))}
            {field(t("route"), "routeKey", t("routePlaceholder"))}
            {field(t("profile"), "profile", t("profilePlaceholder"))}
          </div>
        </Card>
        <Card title={t("assume")}>
          <div className="form-grid">
            {field(t("country"), "country", t("countryPlaceholder"), "sm")}
            {field(t("asn"), "asn", t("asnPlaceholder"), "sm")}
            {field(t("classes"), "classes", t("classesPlaceholder"))}
            {field(t("score"), "score", t("scorePlaceholder"), "sm")}
            <label className="field form-grid-wide">
              <span className="field-label">{t("limits")}</span>
              <textarea
                placeholder={t("limitsPlaceholder")}
                className="input"
                rows={2}
                value={form.limits}
                data-testid="test-limits"
                onChange={(e) => set("limits", e.target.value)}
              />
            </label>
          </div>
        </Card>
        <div className="action-bar">
          <p className="muted">
            {t("runsThrough", {
              draft: form.useDraft ? "yes" : "no",
              scope: scopeLabel(scope),
            })}
          </p>
          <div className="action-bar-actions">
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={test.isPending}
              data-testid="test-run"
            >
              {test.isPending ? t("testing") : t("run")}
            </Button>
          </div>
        </div>
      </form>
      {error === null ? null : (
        <p
          role="alert"
          data-testid="test-error"
        >
          {error}
        </p>
      )}
      {test.isError ? (
        <ErrorView
          error={test.error}
          title={t("failed")}
        />
      ) : null}
      {test.data === undefined ? null : <TestResult result={test.data} />}
    </div>
  );
}

/** The test's result. */
function TestResult({ result }: { result: RuleTestResult }) {
  const t = useText(RULE_TEST_TEXT);
  const { decision, client } = result;
  return (
    <section
      aria-label={t("result")}
      data-testid="test-result"
    >
      <h2>
        {t.rich("decision", {
          action: actionText(decision.action),
          hasStatus: decision.status === undefined ? "no" : "yes",
          status: decision.status ?? "",
          hasCode: decision.code === undefined ? "no" : "yes",
          code: decision.code ?? "",
          badge: BADGE_TAGS[tone(decision.action)],
        })}
      </h2>
      <p className="muted">
        {t("policyLine", {
          service: result.service,
          versions: result.policy.versions.join(" → "),
          hasDraft: result.policy.draft === null ? "no" : "yes",
          draft: result.policy.draft ?? "",
          risk: decision.risk,
          hasDelay: decision.delayMs === undefined ? "no" : "yes",
          delayMs: decision.delayMs ?? 0,
          hasRetry: decision.retryAfter === undefined ? "no" : "yes",
          retryAfter: decision.retryAfter ?? 0,
        })}
      </p>
      <h3>{t("hits")}</h3>
      {decision.hits.length === 0 ? (
        <p data-testid="test-no-hits">{t("noHits")}</p>
      ) : (
        <Table
          label={t("hits")}
          testId="test-hits"
        >
          <thead>
            <tr>
              <th scope="col">{t("columnLayer")}</th>
              <th scope="col">{t("columnRule")}</th>
              <th scope="col">{t("columnDid")}</th>
              <th scope="col">{t("columnWhy")}</th>
            </tr>
          </thead>
          <tbody>
            {decision.hits.map((hit, index) => (
              <tr key={`${hit.rule}-${index}`}>
                <td>{hit.layer}</td>
                <td>
                  <code>{hit.rule}</code>
                </td>
                <td>
                  {hit.wouldHaveBeen === undefined
                    ? actionText(hit.action)
                    : t("didDryRun", {
                        action: actionText(hit.action),
                        wouldHaveBeen: hit.wouldHaveBeen,
                      })}
                </td>
                <td>{hit.reason ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <h3>{t("client")}</h3>
      <p data-testid="test-client">
        {t("clientLine", {
          hasAddress: client.address === undefined ? "no" : "yes",
          address: client.address ?? "",
          hasKey:
            client.key === undefined || client.key === client.address
              ? "no"
              : "yes",
          key: client.key ?? "",
          source: client.source,
          hasService: client.service === undefined ? "no" : "yes",
          service: client.service ?? "",
        })}
      </p>
      {client.chain.length === 0 ? null : (
        <ol data-testid="test-chain">
          {client.chain.map((hop, index) => (
            <li key={`${hop.address}-${index}`}>
              {t("hop", {
                address: hop.address,
                source: hop.source,
                trusted: hop.trusted ? "yes" : "no",
              })}
            </li>
          ))}
        </ol>
      )}
      {Object.keys(decision.subject).length === 0 ? null : (
        <>
          <h3>{t("keys")}</h3>
          <ul data-testid="test-keys">
            {Object.entries(decision.subject).map(([kind, key]) => (
              <li key={kind}>
                {t.rich("subjectKey", { kind, key, code: codeTag })}
              </li>
            ))}
          </ul>
        </>
      )}
      {decision.crawler === undefined ? null : (
        <p data-testid="test-crawler">
          {t("crawler", {
            id: decision.crawler.id,
            verdict: decision.crawler.spoofed
              ? "spoofed"
              : decision.crawler.verified
                ? "verified"
                : "unverified",
            by: decision.crawler.verifiedBy ?? "?",
          })}
        </p>
      )}
      <h3>{t("steps")}</h3>
      <ol data-testid="test-steps">
        {result.steps.map((step, index) => (
          <li key={`${step.layer}-${index}`}>
            {t("step", {
              layer: step.layer,
              check: step.check,
              hasRule: step.rule === undefined ? "no" : "yes",
              rule: step.rule ?? "",
              outcome: step.outcome,
              decided: step.decided === true ? "yes" : "no",
            })}
          </li>
        ))}
      </ol>
      {result.notEvaluated.length === 0 ? null : (
        <p
          className="muted"
          data-testid="test-not-evaluated"
        >
          {t("notEvaluated", { list: result.notEvaluated.join(", ") })}
        </p>
      )}
    </section>
  );
}
