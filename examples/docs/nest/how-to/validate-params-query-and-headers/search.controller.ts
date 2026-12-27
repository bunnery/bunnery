import type { z } from "zod";
import {
  Validate,
  ValidCookies,
  ValidHeaders,
  ValidParams,
  ValidQuery,
} from "@bunnery/nest";
import { Controller, Get } from "@nestjs/common";
import { Cookies, Headers, Params, Query } from "./search.schemas";

@Controller("shops/:shop/search")
export class SearchController {
  @Validate({
    params: Params,
    query: Query,
    headers: Headers,
    cookies: Cookies,
  })
  @Get()
  search(
    @ValidParams() params: z.output<typeof Params>,
    @ValidQuery() query: z.output<typeof Query>,
    @ValidHeaders() headers: z.output<typeof Headers>,
    @ValidCookies() cookies: z.output<typeof Cookies>,
  ) {
    return {
      shop: params.shop,
      q: query.q,
      page: query.page,
      version: headers["x-api-version"],
      currency: cookies.currency,
    };
  }
}
