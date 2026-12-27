import { Controller, Get, RequestTimeoutException } from "@nestjs/common";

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

  @Get("upstream")
  async upstream() {
    await Bun.sleep(100); // as if a call to another service gave up
    throw new RequestTimeoutException();
  }
}
