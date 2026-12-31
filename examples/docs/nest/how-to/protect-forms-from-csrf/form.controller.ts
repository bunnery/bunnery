import { Body, Controller, HttpCode, Post } from "@nestjs/common";

@Controller("transfer")
export class FormController {
  @Post()
  @HttpCode(200)
  send(@Body() body: { to: string; amount: string }) {
    return `Sent ${body.amount} to ${body.to}`;
  }
}
