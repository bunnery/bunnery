import type { BunRunner, RunRecord } from "@bunnery/jobs";
import type { ReportArgs } from "./report.interface";
import { InjectRunner, OnRunnerEvent } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

/** Runs the report on demand, and hears how each run ends. */
@Injectable()
export class ReportsService {
  /** How each run ended, in order. */
  readonly ended: string[] = [];

  constructor(
    @InjectRunner("report") readonly runner: BunRunner<ReportArgs, string>,
  ) {}

  @OnRunnerEvent("report", "finished")
  finished(_run: RunRecord, result: unknown) {
    // The listener is not typed by the runner's result: read it.
    this.ended.push(`finished: ${typeof result === "string" ? result : "?"}`);
  }

  @OnRunnerEvent("report", "timeout")
  timedOut(run: RunRecord) {
    this.ended.push(
      `timed out after ${run.source === "manual" ? "a trigger" : "a schedule"}`,
    );
  }
}
