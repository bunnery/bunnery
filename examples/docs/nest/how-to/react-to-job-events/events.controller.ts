import { Controller, Get } from "@nestjs/common";
import { HeardService } from "./heard.service";

@Controller("events")
export class EventsController {
  constructor(private readonly heard: HeardService) {}

  @Get()
  list() {
    const { added, sent, dead } = this.heard;
    return { added: added.toSorted(), sent, dead };
  }
}
