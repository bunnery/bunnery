import {
  BunJobsApiModule,
  BunJobsModule,
  guardsAuthorize,
} from "@bunnery/nest/jobs";
import { Module } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { RolesGuard } from "./roles.guard";
import { SignupsController } from "./signups.controller";
import { UsersService } from "./users.service";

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
        basePath: "/admin/jobs",
        authorize: guardsAuthorize(moduleRef, [RolesGuard]),
      }),
    }),
  ],
  controllers: [SignupsController],
  providers: [UsersService, RolesGuard],
})
export class AppModule {}
