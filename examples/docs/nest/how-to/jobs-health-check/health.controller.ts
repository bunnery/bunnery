import type { BunQueue } from "@bunnery/jobs";
import { InjectQueue } from "@bunnery/nest/jobs";
import { BunJobsHealthIndicator } from "@bunnery/nest/jobs/terminus";
import { Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { HealthCheck, HealthCheckService } from "@nestjs/terminus";

@Controller()
export class HealthController {
  constructor(
    @Inject(HealthCheckService)
    private readonly health: HealthCheckService,
    @Inject(BunJobsHealthIndicator)
    private readonly jobs: BunJobsHealthIndicator,
    @InjectQueue("emails") private readonly emails: BunQueue<{ to: string }>,
  ) {}

  @Get("health")
  @HealthCheck()
  check() {
    return this.health.check([
      () => this.jobs.isHealthy("jobs", { maxOutstanding: 5 }),
    ]);
  }

  @Post("signups")
  @HttpCode(202)
  async signups() {
    for (let i = 1; i <= 8; i++) {
      await this.emails.add("welcome", { to: `user${i}@example.com` });
    }
    return { queued: 8 };
  }
}
