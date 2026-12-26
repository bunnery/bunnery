/** A service of its own that reacts to the jobs API's failures. */
import type { FailureAlertsOptions } from "./failure-alerts.interface";
import type { DynamicModule } from "@nestjs/common";
import { Module } from "@nestjs/common";
import {
  FAILURE_ALERTS_OPTIONS,
  FailureAlertsService,
} from "./failure-alerts.service";

@Module({})
export class FailureAlertsModule {
  /** The alerts, watching the API `options` names. */
  static forRoot(options: FailureAlertsOptions): DynamicModule {
    return {
      module: FailureAlertsModule,
      providers: [
        { provide: FAILURE_ALERTS_OPTIONS, useValue: options },
        FailureAlertsService,
      ],
      exports: [FailureAlertsService],
    };
  }
}
