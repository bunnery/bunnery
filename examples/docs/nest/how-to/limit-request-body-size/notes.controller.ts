import { Body, Controller, Post } from "@nestjs/common";

@Controller("notes")
export class NotesController {
  @Post()
  save(@Body() body: { text: string }) {
    return { saved: body.text.length };
  }
}
