import {
  BunJobsApiModule,
  BunJobsModule,
  guardsAuthorize,
} from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { OperatorsService } from "./operators.service";
import { SessionGuard } from "./session.guard";

@Module({
  imports: [
    BunJobsModule.forRoot({
      namespace: "my-app",
      driver: { type: "memory" },
      publishEvents: true,
    }),
    BunJobsModule.registerQueue({ name: "emails" }),
    BunJobsApiModule.forRootAsync({
      inject: [ModuleRef],
      useFactory: (moduleRef: ModuleRef) => ({
        basePath: "/admin/jobs-api",
        authorize: guardsAuthorize(moduleRef, [SessionGuard]),
      }),
    }),
  ],
  providers: [OperatorsService, SessionGuard],
})
export class AppModule {}
