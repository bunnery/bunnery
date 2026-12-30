import { RequireRoles } from "@bunnery/nest/auth";
import { Controller, Get } from "@nestjs/common";

@Controller("admin")
@RequireRoles("admin")
export class AdminController {
  @Get("stats")
  stats() {
    return { signups: 2 };
  }
}
