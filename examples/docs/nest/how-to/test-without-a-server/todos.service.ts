import { Injectable } from "@nestjs/common";
import { MailService } from "./mail.service";

@Injectable()
export class TodosService {
  private readonly titles: string[] = [];

  constructor(private readonly mail: MailService) {}

  async add(title: string) {
    this.titles.push(title);
    await this.mail.send("ada@example.com", `New todo: ${title}`);
    return { id: this.titles.length, title };
  }
}
