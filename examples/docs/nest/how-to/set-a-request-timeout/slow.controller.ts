import { Controller, Get } from "@nestjs/common";

@Controller()
export class SlowController {
  @Get("fast")
  fast() {
    return { done: true };
  }

  @Get("stuck")
  async stuck() {
    await new Promise(() => {}); // never settles
  }
}
