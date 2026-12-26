import { Controller, Get } from "@nestjs/common";

@Controller("report")
export class ReportsController {
  /** A request that takes half a second to answer. */
  @Get()
  async build() {
    console.log("Building the report");
    await Bun.sleep(500);
    return "report ready";
  }
}
