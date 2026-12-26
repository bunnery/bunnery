import { join } from "node:path";
import {
  Controller,
  Get,
  Header,
  Redirect,
  StreamableFile,
} from "@nestjs/common";

const terms = join(import.meta.dir, "files/terms.txt");

@Controller("reports")
export class ReportsController {
  @Get("sales")
  sales() {
    const csv = "day,total\nMonday,120.50\nTuesday,98.00\n";
    const bytes = new TextEncoder().encode(csv);
    return new StreamableFile(bytes, {
      type: "text/csv",
      disposition: 'attachment; filename="sales.csv"',
    });
  }

  @Get("terms")
  @Header("Content-Disposition", 'inline; filename="terms.txt"')
  terms() {
    return Bun.file(terms);
  }

  @Get("latest")
  @Redirect("/reports/sales", 302)
  latest() {}
}
