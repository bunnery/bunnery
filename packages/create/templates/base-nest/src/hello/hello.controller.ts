import { Controller, Get, Inject } from "@nestjs/common";
import { Validate, ValidParams, ValidQuery } from "@bunnery/nest";
import { InvalidDto } from "../app.dto";
import type { Greeting, HelloParams, HelloQuery } from "./hello.dto";
import { GreetingDto, HelloParamsDto, HelloQueryDto } from "./hello.dto";
import { HelloService } from "./hello.service";

/** `GET /hello/:name`. */
@Controller("hello")
export class HelloController {
  constructor(@Inject(HelloService) private readonly hello: HelloService) {}

  /** Greets `name`, shouting with `?shout=true`. A request the schemas refuse gets the 400 `InvalidDto` describes. */
  @Get(":name")
  @Validate({
    params: HelloParamsDto,
    query: HelloQueryDto,
    responses: { 200: GreetingDto, 400: InvalidDto },
  })
  greet(
    @ValidParams() params: HelloParams,
    @ValidQuery() query: HelloQuery,
  ): Greeting {
    return this.hello.greet(params.name, query.shout === "true");
  }
}
