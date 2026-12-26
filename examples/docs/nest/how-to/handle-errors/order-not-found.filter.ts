import type { BunResponse } from "@bunnery/nest";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { Catch } from "@nestjs/common";
import { OrderNotFoundError } from "./order-not-found.error";

@Catch(OrderNotFoundError)
export class OrderNotFoundFilter implements ExceptionFilter {
  catch(error: OrderNotFoundError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<BunResponse>();
    res.status(404).json({
      error: "order-not-found",
      orderId: error.orderId,
    });
  }
}
