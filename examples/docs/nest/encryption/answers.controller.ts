import type { AnswerDto } from "./answers.dto";
import { ValidBody, Validate } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import { Controller, Post } from "@nestjs/common";
import { answer } from "./answers.dto";

@Controller("answers")
export class AnswersController {
  @Post()
  @Encrypted()
  @Validate({ body: answer })
  save(@ValidBody() body: AnswerDto) {
    return { saved: body.allergies };
  }
}
