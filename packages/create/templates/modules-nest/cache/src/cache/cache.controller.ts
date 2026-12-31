import type { Square, SquareParams } from "./cache.dto";
import { Controller, Get, Inject } from "@nestjs/common";
import { Validate, ValidParams } from "@bunnery/nest";
import { InvalidDto } from "../app.dto";
import { SquareDto, SquareParamsDto } from "./cache.dto";
import { SquaresService } from "./cache.service";

/** `GET /squares/:n`, answered from the cache. */
@Controller("squares")
export class SquaresController {
  constructor(
    @Inject(SquaresService) private readonly squares: SquaresService,
  ) {}

  /** The square of `n`: worked out once, then answered from the cache for a minute. */
  @Get(":n")
  @Validate({
    params: SquareParamsDto,
    responses: { 200: SquareDto, 400: InvalidDto },
  })
  square(@ValidParams() params: SquareParams): Promise<Square> {
    return this.squares.square(params.n);
  }
}
