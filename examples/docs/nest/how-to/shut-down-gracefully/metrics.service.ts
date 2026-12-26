import type { BeforeApplicationShutdown } from "@nestjs/common";
import { Injectable } from "@nestjs/common";

@Injectable()
export class MetricsService implements BeforeApplicationShutdown {
  /** Runs once a stop has begun. */
  async beforeApplicationShutdown() {
    await Bun.sleep(1000); // send what it has gathered
  }
}
