/** The cached pages and the service counting their runs. */
import { Module } from "@nestjs/common";
import {
  AccountController,
  GreetingController,
  PagesController,
} from "./pages.controller";
import { PagesService } from "./pages.service";

@Module({
  controllers: [PagesController, AccountController, GreetingController],
  providers: [PagesService],
})
export class PagesModule {}
