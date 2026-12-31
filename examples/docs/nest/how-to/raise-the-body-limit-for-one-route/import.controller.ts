import { Body, Controller, HttpCode, Post } from "@nestjs/common";

interface Rows {
  rows: string[];
}

@Controller()
export class ImportController {
  @Post("import")
  @HttpCode(200)
  load(@Body() body: Rows) {
    return { imported: body.rows.length };
  }

  @Post("notes")
  @HttpCode(200)
  save(@Body() body: Rows) {
    return { saved: body.rows.length };
  }
}
