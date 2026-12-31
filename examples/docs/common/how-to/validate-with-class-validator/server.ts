// First, before any class with decorators is loaded.
import "reflect-metadata";
import { BunHttpAdapter, useClassDtos, validate } from "@bunnery/common";
import { plainToInstance } from "class-transformer";
import { validate as check } from "class-validator";
import { CreateOrderDto, ListQuery } from "./dto";

// Once, before any validator that takes a class is built.
useClassDtos({ plainToInstance, validate: check });

const respond = { onFailure: "respond" } as const;
const checkBody = validate({ body: CreateOrderDto }, respond);
const checkQuery = validate({ query: ListQuery }, respond);

const orders: CreateOrderDto[] = [];
export const app = new BunHttpAdapter();

app.post("/orders", checkBody, (req, res) => {
  // req.body is a CreateOrderDto, made by class-transformer
  // Fields the class does not declare, such as coupon, are
  // already gone.
  orders.push(req.body);
  res.status(201).json(req.body);
});

app.get("/orders", checkQuery, (req, res) => {
  // req.query.page is a number
  res.json({ page: req.query.page, count: orders.length });
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
