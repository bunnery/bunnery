import type { AppUser } from "./auth";
import { CurrentUser } from "@bunnery/nest/auth";
import { Controller, Get } from "@nestjs/common";

@Controller("notes")
export class NotesController {
  @Get()
  mine(@CurrentUser() user: AppUser) {
    return { owner: user.email, notes: [] };
  }
}
