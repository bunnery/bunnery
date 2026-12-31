import type { AppUser } from "./auth";
import { CurrentUser } from "@bunnery/nest/auth";
import { Controller, Get } from "@nestjs/common";
import { NotesService } from "./notes.service";

@Controller("notes")
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get()
  async mine(@CurrentUser() user: AppUser) {
    return { owner: user.email, notes: await this.notes.notesOf(user.email) };
  }
}
