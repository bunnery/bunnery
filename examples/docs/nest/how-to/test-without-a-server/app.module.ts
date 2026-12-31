import { Module } from "@nestjs/common";
import { MailService } from "./mail.service";
import { TodosController } from "./todos.controller";
import { TodosService } from "./todos.service";

@Module({
  controllers: [TodosController],
  providers: [TodosService, MailService],
})
export class AppModule {}
