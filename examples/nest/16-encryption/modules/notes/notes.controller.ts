/** Encrypted notes, with the route options that override the module's. */
import type { KeyReport, Note, Saved } from "./notes.interface";
import { Encrypted } from "@bunnery/nest/encryption";
import { Body, Controller, Get, Inject, Post } from "@nestjs/common";
import { KEY_REPORT } from "./notes.constants";

@Controller("notes")
export class NotesController {
  constructor(
    /** What the module's decryptor has opened. */
    @Inject(KEY_REPORT) private readonly report: KeyReport,
  ) {}

  /** The module's options: a copy of a request is refused. */
  @Post()
  @Encrypted()
  save(@Body() note: Note): Saved {
    return { saved: note.text };
  }

  /** `replay: false` turns off what the module set: a copy runs again. */
  @Post("copyable")
  @Encrypted({ replay: false })
  copyable(@Body() note: Note): Saved {
    return { saved: note.text };
  }

  /** `required: false`: a plain request is let through too, while clients move over. */
  @Post("optional")
  @Encrypted({ required: false })
  optional(@Body() note: Note): Saved {
    return { saved: note.text };
  }

  /** How many requests the keys have opened. */
  @Get("opened")
  opened(): { opened: number } {
    return { opened: this.report.opened() };
  }
}
