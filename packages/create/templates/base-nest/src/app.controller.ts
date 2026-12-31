import { Controller, Get } from "@nestjs/common";
import { Validate } from "@bunnery/nest";
import type { Health } from "./app.dto";
import { HealthDto } from "./app.dto";

/** The app's own routes. */
@Controller()
export class AppController {
  /** Whether the app is up: a load balancer's or a platform's health check. */
  @Get("health")
  @Validate({ responses: { 200: HealthDto } })
  health(): Health {
    return { ok: true };
  }
}
