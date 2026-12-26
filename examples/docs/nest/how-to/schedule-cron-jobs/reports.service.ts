import { Cron, Every } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

@Injectable()
export class ReportsService {
  /** How many times the rates were refreshed. */
  refreshes = 0;

  /** Three runs, one a second, then the series ends. */
  @Every("1 second", { limit: 3 })
  refreshRates() {
    this.refreshes++;
  }

  /** Every night at two, London time. */
  @Cron("0 2 * * *", { tz: "Europe/London" })
  async nightlyReport() {
    await Bun.write("report.txt", new Date().toISOString());
  }
}
