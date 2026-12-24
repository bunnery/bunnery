/**
 * The hard-coded-text guard: no text a person reads or hears is written
 * into a UI's code; it comes from a catalogue (`defineMessages`), so every
 * language can replace it. Scans every TS and TSX file of the apps
 * (`app/{jobs,security,docs,idle,kit,auth}`) with TypeScript's parser: JSX
 * text with a letter, and a string or template literal in an attribute a
 * person sees or hears (`title`, `aria-label`, `placeholder`, `label`, …),
 * fail. Allowed: catalogue modules (`text.ts`, `locales/`, generated
 * files), `<code>`, `<kbd>`, `<pre>`, `<samp>` and `<var>` content, and the
 * reviewed words of `ALLOWED_TEXT` (`scan.ts`).
 *
 * While the screens move onto messages, the files not yet moved are listed
 * in {@link KNOWN_HARDCODED}. **The list may only shrink**: a file not on
 * it fails on its first hard-coded string (so the kit and every new file
 * are covered now), and a listed file that has become clean fails until it
 * is taken off the list, which is how a migration records its progress.
 * To move a screen: put its text in a catalogue beside it, run this test,
 * and delete the file's line here.
 */
import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { hardcodedText } from "./scan";

const ROOT = join(import.meta.dir, "..", "..");

/** The files still holding hard-coded text, measured when the guard landed (2,649 strings in 180 files). Only shrinks. */
const KNOWN_HARDCODED: readonly string[] = [
  "app/docs/screens/docs/http/OperationView.tsx",
  "app/docs/screens/docs/http/Sidebar.tsx",
  "app/docs/screens/docs/http/TryItPanel.tsx",
  "app/docs/screens/docs/http/index.tsx",
  "app/docs/screens/docs/schema/SchemaTree.tsx",
  "app/docs/screens/docs/viewer.tsx",
  "app/docs/screens/docs/ws/index.tsx",
  "app/docs/screens/docs/ws/items.tsx",
  "app/docs/screens/docs/ws/panels.tsx",
  "app/jobs/analytics/AnalyticsError.tsx",
  "app/jobs/analytics/RangeCaption.tsx",
  "app/jobs/layout/KeyboardShortcuts.tsx",
  "app/jobs/layout/Layout.tsx",
  "app/jobs/layout/ThemeToggle.tsx",
  "app/jobs/meta/MetaProvider.tsx",
  "app/jobs/routes.tsx",
  "app/jobs/screens/NotFound.tsx",
  "app/jobs/screens/Overview.tsx",
  "app/jobs/screens/docs/http/index.tsx",
  "app/jobs/screens/docs/index.tsx",
  "app/jobs/screens/docs/ws/console.tsx",
  "app/jobs/screens/docs/ws/index.tsx",
  "app/jobs/screens/events/index.tsx",
  "app/jobs/screens/job/AddFlowDialog.tsx",
  "app/jobs/screens/job/AddJobDialog.tsx",
  "app/jobs/screens/job/ClearLogsButton.tsx",
  "app/jobs/screens/job/ErrorDetails.tsx",
  "app/jobs/screens/job/FailJobDialog.tsx",
  "app/jobs/screens/job/JobActions.tsx",
  "app/jobs/screens/job/JobFlow.tsx",
  "app/jobs/screens/job/JobFormFields.tsx",
  "app/jobs/screens/job/JobLogs.tsx",
  "app/jobs/screens/job/JobScreen.tsx",
  "app/jobs/screens/job/UpdateJobDialog.tsx",
  "app/jobs/screens/overview/added.tsx",
  "app/jobs/screens/overview/sections.tsx",
  "app/jobs/screens/providers/ProvidersScreen.tsx",
  "app/jobs/screens/providers/TestConnection.tsx",
  "app/jobs/screens/queues/JobsTable.tsx",
  "app/jobs/screens/queues/QueueActions.tsx",
  "app/jobs/screens/queues/QueueScreen.tsx",
  "app/jobs/screens/queues/QueuesListScreen.tsx",
  "app/jobs/screens/queues/panels/DemandPanel.tsx",
  "app/jobs/screens/queues/panels/EditRepeatableDataDialog.tsx",
  "app/jobs/screens/queues/panels/LimitsPanel.tsx",
  "app/jobs/screens/queues/panels/RepeatablesPanel.tsx",
  "app/jobs/screens/queues/panels/SummonBudget.tsx",
  "app/jobs/screens/queues/panels/SummonGroupCard.tsx",
  "app/jobs/screens/queues/panels/SummonPanel.tsx",
  "app/jobs/screens/queues/panels/ThroughputPanel.tsx",
  "app/jobs/screens/queues/panels/WorkersPanel.tsx",
  "app/jobs/screens/queues/panels/jobDefaults/ApplyDefaultsDialog.tsx",
  "app/jobs/screens/queues/panels/jobDefaults/JobDefaultsDialog.tsx",
  "app/jobs/screens/queues/panels/jobDefaults/JobDefaultsPanel.tsx",
  "app/jobs/screens/runners/RunLogs.tsx",
  "app/jobs/screens/runners/RunLogsSection.tsx",
  "app/jobs/screens/runners/RunRecord.tsx",
  "app/jobs/screens/runners/RunnerHistory.tsx",
  "app/jobs/screens/runners/RunnerScreen.tsx",
  "app/jobs/screens/runners/RunnersListScreen.tsx",
  "app/jobs/screens/runners/actions/ConfigEditorDialog.tsx",
  "app/jobs/screens/runners/actions/RunnerDialogs.tsx",
  "app/jobs/screens/runners/actions/ScheduleEditorDialog.tsx",
  "app/jobs/screens/runners/actions/TriggerDialog.tsx",
  "app/jobs/screens/runners/actions/index.tsx",
  "app/jobs/screens/runners/actions/triggerOutcome.tsx",
  "app/jobs/screens/summoning/SummonGroupsSection.tsx",
  "app/jobs/screens/summoning/SummoningScreen.tsx",
  "app/jobs/screens/workers/WorkerAnalyticsCard.tsx",
  "app/jobs/screens/workers/WorkerConfigCard.tsx",
  "app/jobs/screens/workers/WorkerJobsCard.tsx",
  "app/jobs/screens/workers/WorkerScreen.tsx",
  "app/jobs/screens/workers/WorkerSummonCard.tsx",
  "app/jobs/screens/workers/WorkerTable.tsx",
  "app/jobs/screens/workers/WorkerTargetCard.tsx",
  "app/jobs/screens/workers/WorkersListScreen.tsx",
  "app/jobs/screens/workers/actions/StopWorkerDialog.tsx",
  "app/jobs/screens/workers/actions/WorkerConfigDialog.tsx",
  "app/jobs/screens/workers/actions/index.tsx",
  "app/kit/charts/ChartFrame.tsx",
  "app/kit/components/AppNav.tsx",
  "app/kit/components/CopyButton.tsx",
  "app/kit/components/Dialog.tsx",
  "app/kit/components/ErrorView.tsx",
  "app/kit/components/FrameBar.tsx",
  "app/kit/components/JsonEditor.tsx",
  "app/kit/components/JsonView.tsx",
  "app/kit/components/PageHeader.tsx",
  "app/kit/components/Pager.tsx",
  "app/kit/components/ProblemBanner.tsx",
  "app/kit/components/RangePicker.tsx",
  "app/kit/components/ScreenErrorBoundary.tsx",
  "app/kit/components/ToastProvider.tsx",
  "app/kit/components/Toolbar.tsx",
  "app/kit/idle/IdleGuard.tsx",
  "app/kit/idle/IdleLock.tsx",
  "app/kit/idle/IdleWarning.tsx",
  "app/security/analytics/AnalyticsScreen.tsx",
  "app/security/analytics/Panel.tsx",
  "app/security/analytics/RangeSegments.tsx",
  "app/security/analytics/panels/ActivityFeed.tsx",
  "app/security/analytics/panels/AgentHealth.tsx",
  "app/security/analytics/panels/BanTimeline.tsx",
  "app/security/analytics/panels/CredentialStuffing.tsx",
  "app/security/analytics/panels/Geography.tsx",
  "app/security/analytics/panels/Headline.tsx",
  "app/security/analytics/panels/IntelSources.tsx",
  "app/security/analytics/panels/OutcomeMix.tsx",
  "app/security/analytics/panels/Patterns.tsx",
  "app/security/analytics/panels/RuleHits.tsx",
  "app/security/analytics/panels/ServicesRoutes.tsx",
  "app/security/analytics/panels/TopOffenders.tsx",
  "app/security/analytics/panels/Traffic.tsx",
  "app/security/components/ChangesTable.tsx",
  "app/security/components/ImpactSummary.tsx",
  "app/security/components/SecretOnce.tsx",
  "app/security/components/StepUpNotice.tsx",
  "app/security/layout/BreakGlassBadge.tsx",
  "app/security/layout/Layout.tsx",
  "app/security/layout/OperatorBadge.tsx",
  "app/security/layout/ThemeToggle.tsx",
  "app/security/meta/MetaProvider.tsx",
  "app/security/scope/ScopePicker.tsx",
  "app/security/screens/ApiReference.tsx",
  "app/security/screens/BreakGlassForm.tsx",
  "app/security/screens/NoAccess.tsx",
  "app/security/screens/NotFound.tsx",
  "app/security/screens/SignInRequired.tsx",
  "app/security/screens/agents/AgentDetail.tsx",
  "app/security/screens/agents/AgentNew.tsx",
  "app/security/screens/agents/AgentsScreen.tsx",
  "app/security/screens/alerts/AlertChannelForm.tsx",
  "app/security/screens/alerts/AlertChannels.tsx",
  "app/security/screens/alerts/AlertLog.tsx",
  "app/security/screens/alerts/AlertRuleForm.tsx",
  "app/security/screens/alerts/AlertRules.tsx",
  "app/security/screens/alerts/AlertsScreen.tsx",
  "app/security/screens/alerts/OpenAlerts.tsx",
  "app/security/screens/approvals/ApprovalDetail.tsx",
  "app/security/screens/approvals/ApprovalsScreen.tsx",
  "app/security/screens/audit/AuditEntry.tsx",
  "app/security/screens/audit/AuditScreen.tsx",
  "app/security/screens/audit/AuditVerify.tsx",
  "app/security/screens/bans/AutoBans.tsx",
  "app/security/screens/bans/BanDetail.tsx",
  "app/security/screens/bans/BanNew.tsx",
  "app/security/screens/bans/BansScreen.tsx",
  "app/security/screens/bans/BulkLiftDialog.tsx",
  "app/security/screens/events/EventDrawer.tsx",
  "app/security/screens/events/EventFiltersForm.tsx",
  "app/security/screens/events/EventsScreen.tsx",
  "app/security/screens/events/EventsTable.tsx",
  "app/security/screens/events/NewEventsChip.tsx",
  "app/security/screens/lists/ImportDialog.tsx",
  "app/security/screens/lists/ListEntryNew.tsx",
  "app/security/screens/lists/ListsScreen.tsx",
  "app/security/screens/lists/PublishDialog.tsx",
  "app/security/screens/lists/parts.tsx",
  "app/security/screens/policies/ConflictList.tsx",
  "app/security/screens/policies/CrawlersTab.tsx",
  "app/security/screens/policies/DraftEffect.tsx",
  "app/security/screens/policies/KeyedItems.tsx",
  "app/security/screens/policies/LadderTab.tsx",
  "app/security/screens/policies/PolicyEditor.tsx",
  "app/security/screens/policies/RuleEditorSlot.tsx",
  "app/security/screens/policies/VersionsScreen.tsx",
  "app/security/screens/policies/controls.tsx",
  "app/security/screens/policies/fields.tsx",
  "app/security/screens/rules/MatcherBuilder.tsx",
  "app/security/screens/rules/RequestRulesEditor.tsx",
  "app/security/screens/rules/RuleEdit.tsx",
  "app/security/screens/rules/RuleEditor.tsx",
  "app/security/screens/rules/RuleTest.tsx",
  "app/security/screens/rules/RulesScreen.tsx",
  "app/security/screens/services/GroupsScreen.tsx",
  "app/security/screens/services/ServiceForm.tsx",
  "app/security/screens/services/ServicesNav.tsx",
  "app/security/screens/services/ServicesScreen.tsx",
  "app/security/screens/sessions/SessionsScreen.tsx",
  "app/security/screens/stepUp/StepUpPage.tsx",
];

/** Catalogue and generated modules: their strings are the messages. */
const CATALOGUE = /(?:^|\/)text\.ts$|\/locales\/|\.gen\.ts$/;

/** Every app source the guard reads, relative to the package. */
function appSources(): string[] {
  return [
    ...new Bun.Glob(
      "app/{jobs,security,docs,idle,kit,auth}/**/*.{ts,tsx}",
    ).scanSync({
      cwd: ROOT,
    }),
  ]
    .filter((file) => !CATALOGUE.test(file))
    .toSorted();
}

describe("the hard-coded-text guard", () => {
  // Reads every source file: the three guard files take 2.8 s together alone,
  // and the hard-coded-text case went past bun:test's 5 s once in the parallel suite.
  it("finds no hard-coded text outside the files still listed", async () => {
    const known = new Set(KNOWN_HARDCODED);
    const fresh: string[] = [];
    const cleaned: string[] = [];
    for (const file of appSources()) {
      const found = hardcodedText(
        file,
        await Bun.file(join(ROOT, file)).text(),
      );
      if (found.length > 0 && !known.has(file)) {
        fresh.push(
          ...found.map(
            (each) =>
              `${file}:${each.line} ${each.where}: ${JSON.stringify(each.text)}`,
          ),
        );
      }
      if (found.length === 0 && known.has(file)) cleaned.push(file);
    }
    expect(
      fresh,
      "text written into the code: move it into a catalogue (defineMessages) and show it with useText",
    ).toEqual([]);
    expect(
      cleaned,
      "these files hold no hard-coded text any more: delete them from KNOWN_HARDCODED",
    ).toEqual([]);
  }, 60_000);

  it("lists only files that exist", async () => {
    const missing: string[] = [];
    for (const file of KNOWN_HARDCODED) {
      if (!(await Bun.file(join(ROOT, file)).exists())) missing.push(file);
    }
    expect(missing, "delete these from KNOWN_HARDCODED").toEqual([]);
  });

  describe("its scanner (negative controls)", () => {
    const planted = `export function Planted() {
  return (
    <section title="Queue details">
      <p>Nothing is running</p>
      <button aria-label="Close the panel" />
      <input placeholder={\`Search \${"jobs"}\`} />
      {busy ? "Saving" : "Saved"}
      <code>retry.backoff</code>
      <span>bunnery</span>
      <span>{"  "}·{" "}</span>
    </section>
  );
}`;
    const translated = `export function Planted() {
  const t = useText(TEXT);
  return (
    <section title={t("title")}>
      <p>{t("idle")}</p>
      <button aria-label={t("close")} />
      <input placeholder={t("search", { what: "jobs" })} />
      {busy ? t("saving") : t("saved")}
    </section>
  );
}`;

    it("finds each kind of hard-coded text", () => {
      expect(
        hardcodedText("planted.tsx", planted).map((each) => [
          each.where,
          each.text,
        ]),
      ).toEqual([
        ["title", "Queue details"],
        ["text", "Nothing is running"],
        ["aria-label", "Close the panel"],
        ["placeholder", "Search {x}"],
        ["text", "Saving"],
        ["text", "Saved"],
      ]);
    });

    it("finds none once the text comes from a catalogue", () => {
      expect(hardcodedText("planted.tsx", translated)).toEqual([]);
    });
  });
});
